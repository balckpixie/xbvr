package api

import (
	"encoding/json"
	"html"
	"io"
	"math"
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
	"github.com/xbapps/xbvr/pkg/scrape"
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

type RequestUpdateActorBody struct {
	CupSize   string `json:"cup_size"`
	BandSize  int    `json:"band_size"`
	WaistSize int    `json:"waist_size"`
	HipSize   int    `json:"hip_size"`
	Height    int    `json:"height"`
}

func (i ActorResource) updateActorBodySizes(req *restful.Request, resp *restful.Response) {
	actorID, err := strconv.Atoi(req.PathParameter("actor-id"))
	if err != nil || actorID <= 0 {
		resp.WriteErrorString(http.StatusBadRequest, "invalid actor id")
		return
	}

	var r RequestUpdateActorBody
	if err := req.ReadEntity(&r); err != nil {
		resp.WriteErrorString(http.StatusBadRequest, err.Error())
		return
	}

	var actor models.Actor
	if err := actor.GetIfExistByPKWithSceneAvg(uint(actorID)); err != nil || actor.ID == 0 {
		resp.WriteErrorString(http.StatusNotFound, "actor not found")
		return
	}

	clipNonNeg := func(v int) int {
		if v < 0 {
			return 0
		}
		return v
	}

	rawCup := strings.TrimSpace(r.CupSize)
	if rawCup == "" {
		actor.CupSize = ""
	} else if normalized := models.NormalizeCupSize(rawCup); normalized != "" {
		actor.CupSize = normalized
	} else {
		resp.WriteErrorString(http.StatusBadRequest, "invalid cup size")
		return
	}

	actor.BandSize = clipNonNeg(r.BandSize)
	actor.WaistSize = clipNonNeg(r.WaistSize)
	actor.HipSize = clipNonNeg(r.HipSize)
	actor.Height = clipNonNeg(r.Height)

	if err := actor.Save(); err != nil {
		log.Errorf("updateActorBodySizes save error: id=%d err=%v", actor.ID, err)
		resp.WriteErrorString(http.StatusInternalServerError, err.Error())
		return
	}

	log.Infof("updateActorBodySizes: id=%d name=%q cup=%q bust=%d waist=%d hip=%d height=%d",
		actor.ID, actor.Name, actor.CupSize, actor.BandSize, actor.WaistSize, actor.HipSize, actor.Height)

	resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
		"actor": actor,
	})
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

func isASCIIActorName(name string) bool {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return false
	}
	for _, r := range trimmed {
		if r > 127 {
			return false
		}
	}
	return true
}

func inchToCm(inch float64) int {
	if inch <= 0 {
		return 0
	}
	return int(math.Round(inch * 2.54))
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

	// 2. 英字名(欧米人)は StashDB -> Babepedia -> IAFD -> JAVDatabase の順で補完
	if needsBodyEnrichment(actor) && isASCIIActorName(actor.Name) {
		if enrichFromStashDB(actor) {
			changed = true
		}
		if needsBodyEnrichment(actor) && enrichFromBabepedia(actor) {
			changed = true
		}
		if needsBodyEnrichment(actor) && enrichFromIAFD(actor) {
			changed = true
		}
	}

	// 3. Fallback: javdatabase.com
	if needsBodyEnrichment(actor) {
		if enrichFromJavDatabase(actor) {
			changed = true
		}
	}

	// 4. Fallback: ja.wikipedia.org
	if needsBodyEnrichment(actor) {
		if enrichFromWikipedia(actor) {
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

func normalizeRomajiLongVowels(s string) string {
	return strings.NewReplacer("ou", "o", "oo", "o", "uu", "u").Replace(s)
}

func expandRomajiLongVowelVariants(r string) []string {
	norm := normalizeRomajiLongVowels(r)
	if norm == r {
		return []string{r}
	}
	return []string{r, norm}
}

var kanjiVariantReplacer = strings.NewReplacer(
	"條", "条",
	"澤", "沢",
	"濱", "浜",
	"齊", "斉",
	"齋", "斎",
	"櫻", "桜",
	"眞", "真",
	"廣", "広",
	"髙", "高",
	"﨑", "崎",
	"邊", "辺",
	"邉", "辺",
	"惠", "恵",
	"亞", "亜",
	"穗", "穂",
	"凉", "涼",
	"實", "実",
	"榮", "栄",
	"彌", "弥",
	"遙", "遥",
	"國", "国",
	"學", "学",
	"體", "体",
	"萬", "万",
)

func normalizeKanjiVariants(s string) string {
	return kanjiVariantReplacer.Replace(s)
}

func matchSlugWithRomaji(slug string, romaji string) bool {
	if romaji == "" {
		return false
	}
	normRomaji := normalizeRomajiLongVowels(romaji)
	parts := strings.Split(strings.Trim(slug, "/"), "-")
	if len(parts) < 2 {
		flat := strings.ReplaceAll(slug, "-", "")
		return strings.Contains(romaji, flat) || strings.Contains(normRomaji, normalizeRomajiLongVowels(flat))
	}
	// 2語（例: miyu-aizawa）が両方 romaji（aizawamiyu）に含まれるか確認
	joined1 := parts[0] + parts[1]
	joined2 := parts[1] + parts[0]
	if romaji == joined1 || romaji == joined2 {
		return true
	}
	return normRomaji == normalizeRomajiLongVowels(joined1) || normRomaji == normalizeRomajiLongVowels(joined2)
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
	if isASCIIActorName(actor.Name) {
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
			bodyStr := normalizeKanjiVariants(string(bodyBytes))
			for _, nv := range nameVariants {
				normName := normalizeKanjiVariants(nv)
				if normName != "" && strings.Contains(bodyStr, normName) {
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
		v1s := expandRomajiLongVowelVariants(r1)
		v2s := expandRomajiLongVowelVariants(r2)
		for _, v2 := range v2s {
			for _, v1 := range v1s {
				for _, s := range []string{v2 + "-" + v1, v1 + "-" + v2} {
					if !seen[s] {
						seen[s] = true
						slugs = append(slugs, s)
					}
				}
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

func enrichFromStashDB(actor *models.Actor) bool {
	if strings.TrimSpace(config.Config.Advanced.StashApiKey) == "" {
		log.Infof("enrichFromStashDB skipped (StashApiKey not set): id=%d name=%q", actor.ID, actor.Name)
		return false
	}

	term := strings.ReplaceAll(strings.TrimSpace(actor.Name), `"`, "")
	if term == "" {
		return false
	}

	res := scrape.SearchStashPerformer(term)
	performers := res.Data.Performers
	if len(performers) == 0 {
		log.Infof("enrichFromStashDB no results: id=%d name=%q", actor.ID, actor.Name)
		return false
	}

	var matched *models.StashPerformer
	for idx := range performers {
		p := &performers[idx]
		if p.Deleted {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(p.Name), strings.TrimSpace(actor.Name)) {
			matched = p
			break
		}
		for _, alias := range p.Aliases {
			if strings.EqualFold(strings.TrimSpace(alias), strings.TrimSpace(actor.Name)) {
				matched = p
				break
			}
		}
		if matched != nil {
			break
		}
	}
	if matched == nil && len(performers) == 1 && !performers[0].Deleted {
		matched = &performers[0]
	}
	if matched == nil {
		log.Infof("enrichFromStashDB no exact match: id=%d name=%q count=%d", actor.ID, actor.Name, len(performers))
		return false
	}

	changed := false
	if actor.CupSize == "" {
		if cup := models.NormalizeCupSize(matched.CupSize); cup != "" {
			actor.CupSize = cup
			changed = true
		}
	}
	if actor.BandSize == 0 && matched.BandSize > 0 {
		actor.BandSize = inchToCm(float64(matched.BandSize))
		changed = true
	}
	if actor.WaistSize == 0 && matched.WaistSize > 0 {
		actor.WaistSize = inchToCm(float64(matched.WaistSize))
		changed = true
	}
	if actor.HipSize == 0 && matched.HipSize > 0 {
		actor.HipSize = inchToCm(float64(matched.HipSize))
		changed = true
	}
	if actor.Height == 0 && matched.Height > 0 {
		actor.Height = matched.Height
		changed = true
	}
	if actor.BirthDate.Year() <= 1 && strings.TrimSpace(matched.BirthDate) != "" {
		if t, err := time.Parse("2006-01-02", strings.TrimSpace(matched.BirthDate)); err == nil {
			actor.BirthDate = t
			changed = true
		}
	}
	if actor.ImageUrl == "" && len(matched.Images) > 0 && strings.TrimSpace(matched.Images[0].URL) != "" {
		actor.ImageUrl = strings.TrimSpace(matched.Images[0].URL)
		changed = true
	}

	if changed && matched.ID != "" {
		actor.AddToActorUrlArray(models.ActorLink{Url: "https://stashdb.org/performers/" + matched.ID, Type: "stashdb"})
	}
	log.Infof("enrichFromStashDB done: id=%d name=%q stashName=%q changed=%v cup=%q bust=%d waist=%d hip=%d height=%d",
		actor.ID, actor.Name, matched.Name, changed, actor.CupSize, actor.BandSize, actor.WaistSize, actor.HipSize, actor.Height)
	return changed
}

func fetchHTMLWithUA(client *http.Client, targetURL string) (string, int, error) {
	req, err := http.NewRequest("GET", targetURL, nil)
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("User-Agent", userAgent)
	res, err := client.Do(req)
	if err != nil {
		return "", 0, err
	}
	bodyBytes, err := io.ReadAll(res.Body)
	res.Body.Close()
	if err != nil {
		return "", res.StatusCode, err
	}
	return html.UnescapeString(string(bodyBytes)), res.StatusCode, nil
}

func enrichFromBabepedia(actor *models.Actor) bool {
	slug := strings.Join(strings.Fields(strings.TrimSpace(actor.Name)), "_")
	if slug == "" {
		return false
	}
	targetURL := "https://www.babepedia.com/babe/" + url.PathEscape(slug)
	client := &http.Client{Timeout: 12 * time.Second}
	bodyHTML, status, err := fetchHTMLWithUA(client, targetURL)
	if err != nil || status != http.StatusOK {
		log.Infof("enrichFromBabepedia not found: id=%d name=%q url=%s status=%d err=%v", actor.ID, actor.Name, targetURL, status, err)
		return false
	}

	changed := false

	// Bra/cup size: 32J
	braRe := regexp.MustCompile(`(?i)Bra/cup size:\s*</span>\s*<span[^>]*>\s*(\d{2})([A-Za-z]{1,4})`)
	if bm := braRe.FindStringSubmatch(bodyHTML); len(bm) == 3 {
		if actor.CupSize == "" {
			if cup := models.NormalizeCupSize(bm[2]); cup != "" {
				actor.CupSize = cup
				changed = true
			}
		}
	}

	// Measurements: 40–28–38 in (... or 101.6–71.1–96.5 cm)
	measCmRe := regexp.MustCompile(`(?i)Measurements:\s*</span>.*?or\s*([0-9.]+)\s*[–-]\s*([0-9.]+)\s*[–-]\s*([0-9.]+)\s*cm`)
	measInRe := regexp.MustCompile(`(?i)Measurements:\s*</span>\s*<span[^>]*>\s*(\d{2})\s*[–-]\s*(\d{2})\s*[–-]\s*(\d{2})\s*in`)
	var bustCm, waistCm, hipCm int
	if mm := measCmRe.FindStringSubmatch(bodyHTML); len(mm) == 4 {
		if v, err := strconv.ParseFloat(mm[1], 64); err == nil && v > 0 {
			bustCm = int(math.Round(v))
		}
		if v, err := strconv.ParseFloat(mm[2], 64); err == nil && v > 0 {
			waistCm = int(math.Round(v))
		}
		if v, err := strconv.ParseFloat(mm[3], 64); err == nil && v > 0 {
			hipCm = int(math.Round(v))
		}
	} else if mm := measInRe.FindStringSubmatch(bodyHTML); len(mm) == 4 {
		if v, err := strconv.ParseFloat(mm[1], 64); err == nil && v > 0 {
			bustCm = inchToCm(v)
		}
		if v, err := strconv.ParseFloat(mm[2], 64); err == nil && v > 0 {
			waistCm = inchToCm(v)
		}
		if v, err := strconv.ParseFloat(mm[3], 64); err == nil && v > 0 {
			hipCm = inchToCm(v)
		}
	}
	if actor.BandSize == 0 && bustCm > 0 {
		actor.BandSize = bustCm
		changed = true
	}
	if actor.WaistSize == 0 && waistCm > 0 {
		actor.WaistSize = waistCm
		changed = true
	}
	if actor.HipSize == 0 && hipCm > 0 {
		actor.HipSize = hipCm
		changed = true
	}

	// Height: 5'3" (or 160 cm)
	heightRe := regexp.MustCompile(`(?i)Height:\s*</span>\s*<span[^>]*>[^<]*?(\d{2,3})\s*cm`)
	if hm := heightRe.FindStringSubmatch(bodyHTML); len(hm) == 2 {
		if actor.Height == 0 {
			if v, err := strconv.Atoi(hm[1]); err == nil && v > 0 {
				actor.Height = v
				changed = true
			}
		}
	}

	if changed {
		actor.AddToActorUrlArray(models.ActorLink{Url: targetURL, Type: "babepedia"})
	}
	log.Infof("enrichFromBabepedia done: id=%d name=%q url=%s changed=%v cup=%q bust=%d waist=%d hip=%d height=%d",
		actor.ID, actor.Name, targetURL, changed, actor.CupSize, actor.BandSize, actor.WaistSize, actor.HipSize, actor.Height)
	return changed
}

func enrichFromIAFD(actor *models.Actor) bool {
	client := &http.Client{Timeout: 12 * time.Second}
	personURL := ""

	iafdURLRe := regexp.MustCompile(`https?://(?:www\.)?iafd\.com/person\.rme/[^\s"'<>]+`)
	if actor.URLs != "" {
		if m := iafdURLRe.FindString(actor.URLs); m != "" {
			personURL = m
		}
	}

	if personURL == "" {
		searchURL := "https://www.iafd.com/results.asp?searchtype=comprehensive&searchstring=" + url.QueryEscape(strings.TrimSpace(actor.Name))
		searchHTML, status, err := fetchHTMLWithUA(client, searchURL)
		if err != nil || status != http.StatusOK {
			log.Infof("enrichFromIAFD search failed: id=%d name=%q status=%d err=%v", actor.ID, actor.Name, status, err)
			return false
		}
		linkRe := regexp.MustCompile(`(?i)<a\s+href=["'](/person\.rme/id=[^"']+)["'][^>]*>([^<]*)</a>`)
		matches := linkRe.FindAllStringSubmatch(searchHTML, -1)
		var fallbackPath string
		for _, m := range matches {
			if len(m) != 3 {
				continue
			}
			if fallbackPath == "" {
				fallbackPath = m[1]
			}
			if strings.EqualFold(strings.TrimSpace(m[2]), strings.TrimSpace(actor.Name)) {
				personURL = "https://www.iafd.com" + m[1]
				break
			}
		}
		if personURL == "" && fallbackPath != "" && len(matches) == 1 {
			personURL = "https://www.iafd.com" + fallbackPath
		}
	}

	if personURL == "" {
		log.Infof("enrichFromIAFD person URL not found: id=%d name=%q", actor.ID, actor.Name)
		return false
	}

	bodyHTML, status, err := fetchHTMLWithUA(client, personURL)
	if err != nil || status != http.StatusOK {
		log.Infof("enrichFromIAFD fetch failed: id=%d name=%q url=%s status=%d err=%v", actor.ID, actor.Name, personURL, status, err)
		return false
	}

	changed := false

	// Measurements: 32GG-28-38
	measBlockRe := regexp.MustCompile(`(?i)Measurements</p>\s*<p[^>]*class=["']biodata["'][^>]*>\s*([^<]+)</p>`)
	if mb := measBlockRe.FindStringSubmatch(bodyHTML); len(mb) == 2 {
		measValRe := regexp.MustCompile(`(\d{2})([A-Za-z]{1,4})\s*-\s*(\d{2})\s*-\s*(\d{2})`)
		if mv := measValRe.FindStringSubmatch(strings.TrimSpace(mb[1])); len(mv) == 5 {
			if actor.CupSize == "" {
				if cup := models.NormalizeCupSize(mv[2]); cup != "" {
					actor.CupSize = cup
					changed = true
				}
			}
			if actor.BandSize == 0 {
				if v, err := strconv.ParseFloat(mv[1], 64); err == nil && v > 0 {
					actor.BandSize = inchToCm(v)
					changed = true
				}
			}
			if actor.WaistSize == 0 {
				if v, err := strconv.ParseFloat(mv[3], 64); err == nil && v > 0 {
					actor.WaistSize = inchToCm(v)
					changed = true
				}
			}
			if actor.HipSize == 0 {
				if v, err := strconv.ParseFloat(mv[4], 64); err == nil && v > 0 {
					actor.HipSize = inchToCm(v)
					changed = true
				}
			}
		}
	}

	// Height: 5'3" (160 cm) or 5 feet, 3 inches
	heightBlockRe := regexp.MustCompile(`(?i)Height</p>\s*<p[^>]*class=["']biodata["'][^>]*>\s*([^<]+)</p>`)
	if hb := heightBlockRe.FindStringSubmatch(bodyHTML); len(hb) == 2 && actor.Height == 0 {
		hText := strings.TrimSpace(hb[1])
		cmRe := regexp.MustCompile(`(\d{2,3})\s*cm`)
		ftInRe := regexp.MustCompile(`(\d)\s*(?:'|feet?,?)\s*(\d{1,2})`)
		if cm := cmRe.FindStringSubmatch(hText); len(cm) == 2 {
			if v, err := strconv.Atoi(cm[1]); err == nil && v > 0 {
				actor.Height = v
				changed = true
			}
		} else if fi := ftInRe.FindStringSubmatch(hText); len(fi) == 3 {
			ft, err1 := strconv.Atoi(fi[1])
			in, err2 := strconv.Atoi(fi[2])
			if err1 == nil && err2 == nil && ft > 0 {
				actor.Height = inchToCm(float64(ft*12 + in))
				changed = true
			}
		}
	}

	if changed {
		actor.AddToActorUrlArray(models.ActorLink{Url: personURL, Type: "iafd"})
	}
	log.Infof("enrichFromIAFD done: id=%d name=%q url=%s changed=%v cup=%q bust=%d waist=%d hip=%d height=%d",
		actor.ID, actor.Name, personURL, changed, actor.CupSize, actor.BandSize, actor.WaistSize, actor.HipSize, actor.Height)
	return changed
}

type wikipediaAPIResp struct {
	Query struct {
		Pages []struct {
			Title     string `json:"title"`
			Missing   bool   `json:"missing"`
			Revisions []struct {
				Slots struct {
					Main struct {
						Content string `json:"content"`
					} `json:"main"`
				} `json:"slots"`
			} `json:"revisions"`
		} `json:"pages"`
	} `json:"query"`
}

func isAdultActorWikipediaArticle(content string) bool {
	markers := []string{
		"{{AV女優",
		"{{グラビアアイドル",
		"AV女優",
		"アダルトビデオ",
		"セクシー女優",
	}
	for _, m := range markers {
		if strings.Contains(content, m) {
			return true
		}
	}
	return false
}

func cleanWikiFieldValue(raw string) string {
	refRe := regexp.MustCompile(`(?is)<ref[^>]*>.*?</ref>|<ref[^/]*/>|<!--.*?-->`)
	s := refRe.ReplaceAllString(raw, "")
	s = strings.TrimSpace(s)
	return s
}

func extractWikiInt(fields map[string]string, keys ...string) int {
	numRe := regexp.MustCompile(`(\d{2,3})`)
	for _, k := range keys {
		val, ok := fields[k]
		if !ok || val == "" {
			continue
		}
		if m := numRe.FindStringSubmatch(val); len(m) == 2 {
			if v, err := strconv.Atoi(m[1]); err == nil && v > 0 {
				return v
			}
		}
	}
	return 0
}

func enrichFromWikipedia(actor *models.Actor) bool {
	client := &http.Client{Timeout: 10 * time.Second}
	titleCandidates := extractActorNameVariants(actor.Name)
	if len(titleCandidates) == 0 {
		return false
	}

	var matchedTitle, content string
	for _, title := range titleCandidates {
		apiURL := "https://ja.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&redirects=1&format=json&formatversion=2&titles=" + url.QueryEscape(title)
		req, err := http.NewRequest("GET", apiURL, nil)
		if err != nil {
			continue
		}
		req.Header.Set("User-Agent", "XBVR/1.0 (https://github.com/xbapps/xbvr)")
		res, err := client.Do(req)
		if err != nil {
			log.Warnf("enrichFromWikipedia request error: id=%d name=%q title=%q err=%v", actor.ID, actor.Name, title, err)
			continue
		}
		body, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil || res.StatusCode != http.StatusOK {
			continue
		}

		var wikiResp wikipediaAPIResp
		if err := json.Unmarshal(body, &wikiResp); err != nil || len(wikiResp.Query.Pages) == 0 {
			continue
		}
		page := wikiResp.Query.Pages[0]
		if page.Missing || len(page.Revisions) == 0 {
			continue
		}
		c := page.Revisions[0].Slots.Main.Content
		if !isAdultActorWikipediaArticle(c) {
			log.Infof("enrichFromWikipedia skipped non-actor article: id=%d name=%q title=%q", actor.ID, actor.Name, page.Title)
			continue
		}
		matchedTitle = page.Title
		content = c
		break
	}

	if content == "" {
		log.Infof("enrichFromWikipedia not found: id=%d name=%q", actor.ID, actor.Name)
		return false
	}

	// Infobox の "|キー=値" を抽出
	fields := make(map[string]string)
	fieldRe := regexp.MustCompile(`^\|\s*([^=\r\n]+?)\s*=\s*(.*)$`)
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimSpace(line)
		if m := fieldRe.FindStringSubmatch(line); len(m) == 3 {
			k := strings.TrimSpace(m[1])
			v := cleanWikiFieldValue(m[2])
			if k != "" && v != "" {
				if _, exists := fields[k]; !exists {
					fields[k] = v
				}
			}
		}
	}

	changed := false

	if actor.Height == 0 {
		if h := extractWikiInt(fields, "身長"); h > 0 {
			actor.Height = h
			changed = true
		}
	}

	bust := extractWikiInt(fields, "バスト", "B")
	waist := extractWikiInt(fields, "ウエスト", "W")
	hip := extractWikiInt(fields, "ヒップ", "H")
	if (bust == 0 || waist == 0 || hip == 0) && fields["スリーサイズ"] != "" {
		threeRe := regexp.MustCompile(`(\d{2,3})\s*[-–−/]\s*(\d{2,3})\s*[-–−/]\s*(\d{2,3})`)
		if tm := threeRe.FindStringSubmatch(fields["スリーサイズ"]); len(tm) == 4 {
			if bust == 0 {
				bust, _ = strconv.Atoi(tm[1])
			}
			if waist == 0 {
				waist, _ = strconv.Atoi(tm[2])
			}
			if hip == 0 {
				hip, _ = strconv.Atoi(tm[3])
			}
		}
	}
	if actor.BandSize == 0 && bust > 0 {
		actor.BandSize = bust
		changed = true
	}
	if actor.WaistSize == 0 && waist > 0 {
		actor.WaistSize = waist
		changed = true
	}
	if actor.HipSize == 0 && hip > 0 {
		actor.HipSize = hip
		changed = true
	}

	if actor.CupSize == "" {
		for _, k := range []string{"カップ", "ブラサイズ"} {
			if rawCup, ok := fields[k]; ok && rawCup != "" {
				cupRe := regexp.MustCompile(`([A-Za-z]{1,4})`)
				if cm := cupRe.FindStringSubmatch(rawCup); len(cm) == 2 {
					if cup := models.NormalizeCupSize(cm[1]); cup != "" {
						actor.CupSize = cup
						changed = true
						break
					}
				}
			}
		}
	}

	if actor.BirthDate.Year() <= 1 {
		y := extractWikiInt(fields, "生年")
		m := extractWikiInt(fields, "生月")
		d := extractWikiInt(fields, "生日")
		if y >= 1950 && m >= 1 && m <= 12 && d >= 1 && d <= 31 {
			actor.BirthDate = time.Date(y, time.Month(m), d, 0, 0, 0, 0, time.UTC)
			changed = true
		} else if dobRaw, ok := fields["生年月日"]; ok {
			dobRe := regexp.MustCompile(`(\d{4})\|(\d{1,2})\|(\d{1,2})`)
			if dm := dobRe.FindStringSubmatch(dobRaw); len(dm) == 4 {
				yy, _ := strconv.Atoi(dm[1])
				mm, _ := strconv.Atoi(dm[2])
				dd, _ := strconv.Atoi(dm[3])
				if yy >= 1950 && mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 {
					actor.BirthDate = time.Date(yy, time.Month(mm), dd, 0, 0, 0, 0, time.UTC)
					changed = true
				}
			}
		}
	}

	wikiURL := "https://ja.wikipedia.org/wiki/" + url.PathEscape(strings.ReplaceAll(matchedTitle, " ", "_"))
	if changed {
		actor.AddToActorUrlArray(models.ActorLink{Url: wikiURL, Type: "wikipedia"})
	}
	log.Infof("enrichFromWikipedia done: id=%d name=%q title=%q changed=%v cup=%q bust=%d waist=%d hip=%d height=%d",
		actor.ID, actor.Name, matchedTitle, changed, actor.CupSize, actor.BandSize, actor.WaistSize, actor.HipSize, actor.Height)
	return changed
}
