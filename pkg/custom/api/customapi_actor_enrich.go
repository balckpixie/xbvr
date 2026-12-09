package api

import (
	"encoding/json"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/emicklei/go-restful/v3"
	"github.com/xbapps/xbvr/pkg/config"
	shared "github.com/xbapps/xbvr/pkg/custom/shared"
	"github.com/xbapps/xbvr/pkg/models"
)

var enrichAllRunning int32

type dmmActressSearchResp struct {
	Result struct {
		Actress []struct {
			Name     string `json:"name"`
			Ruby     string `json:"ruby"`
			Bust     string `json:"bust"`
			Cup      string `json:"cup"`
			Waist    string `json:"waist"`
			Hip      string `json:"hip"`
			Height   string `json:"height"`
			Birthday string `json:"birthday"`
			ImageURL struct {
				Small string `json:"small"`
				Large string `json:"large"`
			} `json:"imageURL"`
		} `json:"actress"`
	} `json:"result"`
}

func (i ActorResource) enrichActor(req *restful.Request, resp *restful.Response) {
	actorID, err := strconv.Atoi(req.PathParameter("actor-id"))
	if err != nil {
		resp.WriteErrorString(http.StatusBadRequest, "invalid actor id")
		return
	}

	var actor models.Actor
	if err := actor.GetIfExistByPKWithSceneAvg(uint(actorID)); err != nil || actor.ID == 0 {
		resp.WriteErrorString(http.StatusNotFound, "actor not found")
		return
	}

	log.Infof("enrichActor start: id=%d name=%q furigana=%q scenes=%d", actor.ID, actor.Name, actor.Furigana, len(actor.Scenes))
	changed := enrichActorProfile(&actor)
	if changed {
		if err := actor.Save(); err != nil {
			log.Errorf("enrichActor save error: %v", err)
		}
	}
	log.Infof("enrichActor done: id=%d name=%q changed=%v cup=%q bust=%d waist=%d hip=%d height=%d",
		actor.ID, actor.Name, changed, actor.CupSize, actor.BandSize, actor.WaistSize, actor.HipSize, actor.Height)

	resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
		"actor":   actor,
		"changed": changed,
	})
}

func (i ActorResource) enrichAllActors(req *restful.Request, resp *restful.Response) {
	if !atomic.CompareAndSwapInt32(&enrichAllRunning, 0, 1) {
		resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
			"started": false,
			"message": "Actor enrichment is already running in background",
		})
		return
	}

	commonDb, _ := models.GetCommonDB()
	var actors []models.Actor
	commonDb.Preload("Scenes").Where(
		"(cup_size IS NULL OR cup_size = '' OR band_size = 0 OR waist_size = 0 OR hip_size = 0 OR height = 0)",
	).Find(&actors)

	total := len(actors)
	log.Infof("Batch actor enrichment started: total=%d", total)
	go func(list []models.Actor) {
		defer atomic.StoreInt32(&enrichAllRunning, 0)
		updated := 0
		for idx := range list {
			a := list[idx]
			changed := enrichActorProfile(&a)
			if changed {
				if err := a.Save(); err == nil {
					updated++
				} else {
					log.Errorf("Batch enrich save error: id=%d name=%q err=%v", a.ID, a.Name, err)
				}
			}
			log.Infof("Batch enrich [%d/%d] id=%d name=%q changed=%v cup=%q bust=%d waist=%d hip=%d height=%d",
				idx+1, len(list), a.ID, a.Name, changed, a.CupSize, a.BandSize, a.WaistSize, a.HipSize, a.Height)
			time.Sleep(350 * time.Millisecond)
		}
		log.Infof("Batch actor enrichment completed: checked=%d updated=%d", len(list), updated)
	}(actors)

	resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
		"started": true,
		"total":   total,
	})
}

func needsBodyEnrichment(a *models.Actor) bool {
	return a.CupSize == "" || a.BandSize == 0 || a.WaistSize == 0 || a.HipSize == 0 || a.Height == 0
}

func enrichActorProfile(actor *models.Actor) bool {
	if actor == nil || actor.Name == "" {
		return false
	}
	changed := false

	// 1. DMM Affiliate API ActressSearch
	if enrichFromDMM(actor) {
		changed = true
	}

	// 2. Fallback: javdatabase.com
	if needsBodyEnrichment(actor) {
		if enrichFromJavDatabase(actor) {
			changed = true
		}
	}

	return changed
}

func enrichFromDMM(actor *models.Actor) bool {
	apiID := strings.TrimSpace(config.Config.Custom.DmmAPIKey.DmmApiId)
	affID := strings.TrimSpace(config.Config.Custom.DmmAPIKey.DmmAffiliateId)
	if apiID == "" || affID == "" {
		log.Infof("enrichFromDMM skipped (API key not set): id=%d name=%q", actor.ID, actor.Name)
		return false
	}

	// 1. actor.URLs に actress_id が含まれていれば直接検索を優先
	var actressID string
	if actor.URLs != "" {
		reActressID := regexp.MustCompile(`actress_id=(\d+)`)
		if m := reActressID.FindStringSubmatch(actor.URLs); len(m) == 2 {
			actressID = m[1]
		}
	}

	queries := []string{}
	if actressID != "" {
		queries = append(queries, "actress_id:"+actressID)
	}
	queries = append(queries, actor.Name)
	if actor.Furigana != "" {
		if strings.HasPrefix(strings.TrimSpace(actor.Furigana), "[") {
			var arr []string
			if err := json.Unmarshal([]byte(actor.Furigana), &arr); err == nil && len(arr) > 0 && arr[0] != "" {
				queries = append(queries, arr[0])
			}
		} else {
			queries = append(queries, actor.Furigana)
		}
	}

	client := &http.Client{Timeout: 10 * time.Second}
	for _, kw := range queries {
		params := url.Values{}
		params.Set("api_id", apiID)
		params.Set("affiliate_id", affID)
		if strings.HasPrefix(kw, "actress_id:") {
			params.Set("actress_id", strings.TrimPrefix(kw, "actress_id:"))
		} else {
			params.Set("keyword", kw)
		}
		params.Set("output", "json")

		res, err := client.Get("https://api.dmm.com/affiliate/v3/ActressSearch?" + params.Encode())
		if err != nil {
			log.Warnf("enrichFromDMM request error: id=%d name=%q query=%q err=%v", actor.ID, actor.Name, kw, err)
			continue
		}
		body, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil || res.StatusCode != http.StatusOK {
			log.Warnf("enrichFromDMM bad response: id=%d name=%q query=%q status=%d err=%v", actor.ID, actor.Name, kw, res.StatusCode, err)
			continue
		}

		var dmmResp dmmActressSearchResp
		if err := json.Unmarshal(body, &dmmResp); err != nil || len(dmmResp.Result.Actress) == 0 {
			log.Infof("enrichFromDMM no results: id=%d name=%q query=%q err=%v", actor.ID, actor.Name, kw, err)
			continue
		}

		var matchedIdx = -1
		for idx, item := range dmmResp.Result.Actress {
			if strings.EqualFold(strings.TrimSpace(item.Name), strings.TrimSpace(actor.Name)) {
				matchedIdx = idx
				break
			}
		}
		if matchedIdx == -1 && len(dmmResp.Result.Actress) == 1 {
			matchedIdx = 0
		}
		if matchedIdx == -1 {
			log.Infof("enrichFromDMM no exact name match: id=%d name=%q query=%q count=%d", actor.ID, actor.Name, kw, len(dmmResp.Result.Actress))
			continue
		}

		item := dmmResp.Result.Actress[matchedIdx]
		changed := false

		if actor.CupSize == "" {
			if cup := models.NormalizeCupSize(item.Cup); cup != "" {
				actor.CupSize = cup
				changed = true
			}
		}
		if actor.BandSize == 0 {
			if v, err := strconv.Atoi(strings.TrimSpace(item.Bust)); err == nil && v > 0 {
				actor.BandSize = v
				changed = true
			}
		}
		if actor.WaistSize == 0 {
			if v, err := strconv.Atoi(strings.TrimSpace(item.Waist)); err == nil && v > 0 {
				actor.WaistSize = v
				changed = true
			}
		}
		if actor.HipSize == 0 {
			if v, err := strconv.Atoi(strings.TrimSpace(item.Hip)); err == nil && v > 0 {
				actor.HipSize = v
				changed = true
			}
		}
		if actor.Height == 0 {
			if v, err := strconv.Atoi(strings.TrimSpace(item.Height)); err == nil && v > 0 {
				actor.Height = v
				changed = true
			}
		}
		if actor.BirthDate.Year() <= 1 && strings.TrimSpace(item.Birthday) != "" {
			if t, err := time.Parse("2006-01-02", strings.TrimSpace(item.Birthday)); err == nil {
				actor.BirthDate = t
				changed = true
			}
		}
		if actor.ImageUrl == "" && strings.TrimSpace(item.ImageURL.Large) != "" {
			actor.ImageUrl = strings.TrimSpace(item.ImageURL.Large)
			changed = true
		}
		log.Infof("enrichFromDMM matched: id=%d name=%q dmmName=%q cup=%q bust=%q waist=%q hip=%q height=%q changed=%v",
			actor.ID, actor.Name, item.Name, item.Cup, item.Bust, item.Waist, item.Hip, item.Height, changed)
		return changed
	}

	return false
}

func extractActorFurigana(actor *models.Actor) string {
	f := strings.TrimSpace(actor.Furigana)
	if f == "" {
		return ""
	}
	if strings.HasPrefix(f, "[") {
		var arr []string
		if err := json.Unmarshal([]byte(f), &arr); err == nil && len(arr) > 0 {
			return strings.TrimSpace(arr[0])
		}
	}
	return f
}

func javdbMovieSlugs(sceneID string) []string {
	s := strings.ToLower(strings.TrimSpace(sceneID))
	if s == "" {
		return nil
	}
	slugs := []string{s}
	// SAVR-00697 -> savr-697 のようにハイフン直後のゼロ埋めを除去したスラッグも試す
	if parts := strings.SplitN(s, "-", 2); len(parts) == 2 {
		trimmedNum := strings.TrimLeft(parts[1], "0")
		if trimmedNum != "" && trimmedNum != parts[1] {
			slugs = append(slugs, parts[0]+"-"+trimmedNum)
		}
	}
	return slugs
}

func matchSlugWithRomaji(slug string, romaji string) bool {
	if romaji == "" {
		return false
	}
	parts := strings.Split(strings.Trim(slug, "/"), "-")
	if len(parts) < 2 {
		return strings.Contains(romaji, strings.ReplaceAll(slug, "-", ""))
	}
	// 2語（例: miyu-aizawa）が両方 romaji（aizawamiyu）に含まれるか確認
	joined1 := parts[0] + parts[1]
	joined2 := parts[1] + parts[0]
	return romaji == joined1 || romaji == joined2
}

func findJavDatabaseIdolURL(client *http.Client, actor *models.Actor) string {
	// 1. 既に保存済みの URL に javdatabase.com/idols/ があればそれを使う
	idolURLRe := regexp.MustCompile(`https://www\.javdatabase\.com/idols/([a-z0-9\-]+)/`)
	if actor.URLs != "" {
		if m := idolURLRe.FindStringSubmatch(actor.URLs); len(m) >= 2 && m[1] != "page" {
			return m[0]
		}
	}

	romaji := ""
	if hira := extractActorFurigana(actor); hira != "" {
		romaji = strings.ToLower(shared.HiraganaToRomaji(hira))
	}

	// 2. 出演シーンの javdatabase.com/movies/{scene_id}/ から女優ページリンクを取得
	checked := make(map[string]bool)
	movieChecks := 0
	for _, sc := range actor.Scenes {
		if movieChecks >= 5 {
			break
		}
		for _, slug := range javdbMovieSlugs(sc.SceneID) {
			if checked[slug] {
				continue
			}
			checked[slug] = true
			movieChecks++
			movieURL := "https://www.javdatabase.com/movies/" + slug + "/"
			req, err := http.NewRequest("GET", movieURL, nil)
			if err != nil {
				continue
			}
			req.Header.Set("User-Agent", userAgent)
			res, err := client.Do(req)
			if err != nil {
				continue
			}
			bodyBytes, err := io.ReadAll(res.Body)
			res.Body.Close()
			if err != nil || res.StatusCode != http.StatusOK {
				continue
			}

			bodyStr := string(bodyBytes)
			// サイドバーの Recent Comments 等を除外するため、メイン記事領域のみ対象にする
			if idx := strings.Index(bodyStr, `id="recentcomments"`); idx > 0 {
				bodyStr = bodyStr[:idx]
			}
			matches := idolURLRe.FindAllStringSubmatch(bodyStr, -1)
			unique := make(map[string]string)
			for _, m := range matches {
				if len(m) >= 2 && m[1] != "page" {
					unique[m[0]] = m[1]
				}
			}
			if len(unique) == 1 {
				for fullURL := range unique {
					return fullURL
				}
			}
			if len(unique) > 1 && romaji != "" {
				for fullURL, idolSlug := range unique {
					if matchSlugWithRomaji(idolSlug, romaji) {
						return fullURL
					}
				}
			}
			if movieChecks >= 5 {
				break
			}
		}
	}

	// 3. 英字名（例: Anna Bella -> anna-bella）を直接試す
	isASCII := true
	for _, r := range actor.Name {
		if r > 127 {
			isASCII = false
			break
		}
	}
	if isASCII {
		slug := strings.ToLower(strings.TrimSpace(actor.Name))
		slug = regexp.MustCompile(`[^a-z0-9]+`).ReplaceAllString(slug, "-")
		slug = strings.Trim(slug, "-")
		if slug != "" {
			return "https://www.javdatabase.com/idols/" + slug + "/"
		}
	}

	// 4. ふりがな（例: あらかわそら -> sora-arakawa）から直接スラッグ候補を試す
	if hira := extractActorFurigana(actor); hira != "" {
		nameVariants := extractActorNameVariants(actor.Name)
		for _, slug := range buildRomajiSlugCandidates(hira) {
			candidateURL := "https://www.javdatabase.com/idols/" + slug + "/"
			req, err := http.NewRequest("GET", candidateURL, nil)
			if err != nil {
				continue
			}
			req.Header.Set("User-Agent", userAgent)
			res, err := client.Do(req)
			if err != nil {
				continue
			}
			bodyBytes, err := io.ReadAll(res.Body)
			res.Body.Close()
			if err != nil || res.StatusCode != http.StatusOK {
				continue
			}
			bodyStr := string(bodyBytes)
			for _, nv := range nameVariants {
				if nv != "" && strings.Contains(bodyStr, nv) {
					log.Infof("findJavDatabaseIdolURL matched by furigana: id=%d name=%q url=%s", actor.ID, actor.Name, candidateURL)
					return candidateURL
				}
			}
		}
	}

	return ""
}

func extractActorNameVariants(name string) []string {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return nil
	}
	variants := []string{trimmed}
	// 全角・半角括弧の別名表記がある場合は括弧前の本名も候補に含める
	for _, sep := range []string{"（", "("} {
		if idx := strings.Index(trimmed, sep); idx > 0 {
			base := strings.TrimSpace(trimmed[:idx])
			if base != "" {
				variants = append(variants, base)
			}
		}
	}
	return variants
}

func buildRomajiSlugCandidates(hira string) []string {
	cleaned := strings.TrimSpace(hira)
	if cleaned == "" {
		return nil
	}
	seen := make(map[string]bool)
	var slugs []string
	addPair := func(part1, part2 string) {
		r1 := strings.ToLower(strings.TrimSpace(shared.HiraganaToRomaji(part1)))
		r2 := strings.ToLower(strings.TrimSpace(shared.HiraganaToRomaji(part2)))
		r1 = regexp.MustCompile(`[^a-z0-9]+`).ReplaceAllString(r1, "")
		r2 = regexp.MustCompile(`[^a-z0-9]+`).ReplaceAllString(r2, "")
		if r1 == "" || r2 == "" {
			return
		}
		for _, s := range []string{r2 + "-" + r1, r1 + "-" + r2} {
			if !seen[s] {
				seen[s] = true
				slugs = append(slugs, s)
			}
		}
	}

	// スペース・中黒で区切られている場合はそれを優先
	fields := strings.FieldsFunc(cleaned, func(r rune) bool {
		return r == ' ' || r == '　' || r == '・'
	})
	if len(fields) == 2 {
		addPair(fields[0], fields[1])
		return slugs
	}

	// 区切りがない場合はひらがなの分割位置候補（苗字2〜4文字を優先）を試す
	joined := strings.Join(fields, "")
	runes := []rune(joined)
	if len(runes) < 3 {
		return slugs
	}
	invalidStart := "んっゃゅょぁぃぅぇぉー"
	splitOrder := []int{3, 4, 2, 5, 1}
	for _, pos := range splitOrder {
		if pos <= 0 || pos >= len(runes) {
			continue
		}
		if strings.ContainsRune(invalidStart, runes[pos]) {
			continue
		}
		addPair(string(runes[:pos]), string(runes[pos:]))
	}
	return slugs
}

func enrichFromJavDatabase(actor *models.Actor) bool {
	client := &http.Client{Timeout: 12 * time.Second}
	targetURL := findJavDatabaseIdolURL(client, actor)
	if targetURL == "" {
		log.Infof("enrichFromJavDatabase idol URL not found: id=%d name=%q scenes=%d", actor.ID, actor.Name, len(actor.Scenes))
		return false
	}
	log.Infof("enrichFromJavDatabase fetching: id=%d name=%q url=%s", actor.ID, actor.Name, targetURL)

	detailReq, err := http.NewRequest("GET", targetURL, nil)
	if err != nil {
		return false
	}
	detailReq.Header.Set("User-Agent", userAgent)

	detailRes, err := client.Do(detailReq)
	if err != nil {
		log.Warnf("enrichFromJavDatabase request error: id=%d name=%q url=%s err=%v", actor.ID, actor.Name, targetURL, err)
		return false
	}
	detailBodyBytes, err := io.ReadAll(detailRes.Body)
	detailRes.Body.Close()
	if err != nil || detailRes.StatusCode != http.StatusOK {
		log.Warnf("enrichFromJavDatabase bad response: id=%d name=%q url=%s status=%d err=%v", actor.ID, actor.Name, targetURL, detailRes.StatusCode, err)
		return false
	}
	detailHTML := html.UnescapeString(string(detailBodyBytes))

	changed := false

	// Measurements: 89-58-84
	measRe := regexp.MustCompile(`(?i)<b>Measurements:</b>\s*(\d{2,3})\s*-\s*(\d{2,3})\s*-\s*(\d{2,3})`)
	if mm := measRe.FindStringSubmatch(detailHTML); len(mm) == 4 {
		if actor.BandSize == 0 {
			if v, err := strconv.Atoi(mm[1]); err == nil && v > 0 {
				actor.BandSize = v
				changed = true
			}
		}
		if actor.WaistSize == 0 {
			if v, err := strconv.Atoi(mm[2]); err == nil && v > 0 {
				actor.WaistSize = v
				changed = true
			}
		}
		if actor.HipSize == 0 {
			if v, err := strconv.Atoi(mm[3]); err == nil && v > 0 {
				actor.HipSize = v
				changed = true
			}
		}
	}

	// Cup: <a ...>F</a> or DD / DDD
	cupRe := regexp.MustCompile(`(?i)<b>Cup:</b>\s*(?:<[^>]+>)*\s*([A-Za-z]{1,4}(?:\s*(?:カップ|cups?))?)`)
	if cm := cupRe.FindStringSubmatch(detailHTML); len(cm) == 2 {
		if actor.CupSize == "" {
			if cup := models.NormalizeCupSize(cm[1]); cup != "" {
				actor.CupSize = cup
				changed = true
			}
		}
	}

	// Height: <a ...>163 cm</a>
	heightRe := regexp.MustCompile(`(?i)<b>Height:</b>\s*(?:<[^>]+>)*\s*(\d{2,3})\s*cm`)
	if hm := heightRe.FindStringSubmatch(detailHTML); len(hm) == 2 {
		if actor.Height == 0 {
			if v, err := strconv.Atoi(hm[1]); err == nil && v > 0 {
				actor.Height = v
				changed = true
			}
		}
	}

	// DOB: <a ...>1990-08-25</a>
	dobRe := regexp.MustCompile(`(?i)<b>DOB:</b>\s*(?:<[^>]+>)*\s*(\d{4}-\d{2}-\d{2})`)
	if dm := dobRe.FindStringSubmatch(detailHTML); len(dm) == 2 {
		if actor.BirthDate.Year() <= 1 {
			if t, err := time.Parse("2006-01-02", dm[1]); err == nil {
				actor.BirthDate = t
				changed = true
			}
		}
	}

	if changed {
		actor.AddToActorUrlArray(models.ActorLink{Url: targetURL, Type: "javdatabase"})
	}
	log.Infof("enrichFromJavDatabase done: id=%d name=%q changed=%v cup=%q bust=%d waist=%d hip=%d height=%d",
		actor.ID, actor.Name, changed, actor.CupSize, actor.BandSize, actor.WaistSize, actor.HipSize, actor.Height)

	return changed
}
