package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	restfulspec "github.com/emicklei/go-restful-openapi/v2"
	"github.com/emicklei/go-restful/v3"
	"github.com/xbapps/xbvr/pkg/config"
	"github.com/xbapps/xbvr/pkg/models"

	"github.com/gocolly/colly/v2"
)

type ImageItem struct {
	ID  string `json:"id"`
	Src string `json:"src"`
	Alt string `json:"alt"`
}

type ResponseGetImages struct {
	Results int      `json:"results"`
	Images  []string `json:"images"`
}

type SearchImageResponse struct {
	Results int         `json:"results"`
	Images  []ImageItem `json:"images"`
}

type RequestSearchImages struct {
	ActorID       uint     `json:"actor_id"`
	Url           string   `json:"url"`
	Keyword       string   `json:"keyword"`
	Site          SiteType `json:"site"`
	SoloOnly      *bool    `json:"solo_only,omitempty"`
	ExcludeJacket *bool    `json:"exclude_jacket,omitempty"`
}

type ImagesResource struct{}

type SiteType string

const (
	SiteBing  SiteType = "Bing"
	SiteFanza SiteType = "FANZA"
)

type SiteConfig struct {
	BaseURL      string
	QueryPattern string // %s に検索キーワードを埋め込む
}

// 検索サイト設定マップ
var SiteConfigs = map[SiteType]SiteConfig{
	SiteBing: { // Bing画像検索
		BaseURL:      "https://www.bing.com/images/search",
		QueryPattern: "q=%s&qft=+filterui:aspect-tall",
	},
}

const userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36"
//const userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99 Safari/537.36"

func (i ImagesResource) WebService() *restful.WebService {
	tags := []string{"CustomImages"}

	ws := new(restful.WebService)

	ws.Path("/api_custom/images").
		Consumes(restful.MIME_JSON).
		Produces(restful.MIME_JSON)

	ws.Route(ws.POST("/searchImage").To(i.searchActorImage).
		Metadata(restfulspec.KeyOpenAPITags, tags).
		Writes(SearchImageResponse{}))

	return ws
}

func (i ImagesResource) searchActorImage(req *restful.Request, resp *restful.Response) {
	var r RequestSearchImages
	err := req.ReadEntity(&r)
	if err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusBadRequest, err.Error())
		return
	}

	if r.ActorID == 0 {
		return
	}

	db, _ := models.GetDB()
	defer db.Close()

	var actor models.Actor
	err = actor.GetIfExistByPKWithSceneAvg(r.ActorID)
	if err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusBadRequest, err.Error())
		return
	}

	var imageURLs []string
	query := "(\"" + actor.Name + "\") " + r.Keyword
	switch r.Site {
	case SiteBing:
		imageURLs, err = getImageURLsFromBing(query)
	case SiteFanza:
		soloOnly := true
		if r.SoloOnly != nil {
			soloOnly = *r.SoloOnly
		}
		excludeJacket := false
		if r.ExcludeJacket != nil {
			excludeJacket = *r.ExcludeJacket
		}
		imageURLs, err = getImageURLsFromFanza(actor, r.Keyword, soloOnly, excludeJacket)
	default:
		log.Errorf("invalid site value: %s", r.Site)
		resp.WriteErrorString(http.StatusBadRequest, "Invalid site parameter")
		return
	}

	if err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusBadRequest, err.Error())
		return
	}

	if len(imageURLs) == 0 {
		resp.WriteHeaderAndEntity(http.StatusOK, SearchImageResponse{
			Results: 0,
			Images:  []ImageItem{},
		})
		return
	}

	var images []ImageItem
	for idx, url := range imageURLs {
		images = append(images, ImageItem{
			ID:  fmt.Sprintf("%d", idx+1),
			Src: url,
			Alt: "",
		})
	}

	resp.WriteHeaderAndEntity(http.StatusOK, SearchImageResponse{
		Results: len(images),
		Images:  images,
	})
}

func getImageURLsFromFanza(actor models.Actor, keyword string, soloOnly bool, excludeJacket bool) ([]string, error) {
	apiID := strings.TrimSpace(config.Config.Custom.DmmAPIKey.DmmApiId)
	affID := strings.TrimSpace(config.Config.Custom.DmmAPIKey.DmmAffiliateId)
	if apiID == "" || affID == "" {
		return nil, fmt.Errorf("FANZA(DMM) API キーが設定されていません")
	}

	const maxImages = 100
	seen := make(map[string]bool)
	imageURLs := make([]string, 0, 32)
	addURL := func(u string) {
		if len(imageURLs) >= maxImages {
			return
		}
		u = strings.TrimSpace(u)
		if u == "" || seen[u] {
			return
		}
		seen[u] = true
		imageURLs = append(imageURLs, u)
	}

	client := &http.Client{Timeout: 12 * time.Second}

	// 1. actor.URLs から actress_id を抽出（あれば最優先で検索）
	var actressID string
	if actor.URLs != "" {
		reActressID := regexp.MustCompile(`actress_id=(\d+)`)
		if m := reActressID.FindStringSubmatch(actor.URLs); len(m) == 2 {
			actressID = m[1]
		}
	}

	// ActressSearch クエリ候補を組み立て
	queries := make([]string, 0, 4)
	if actressID != "" {
		queries = append(queries, "actress_id:"+actressID)
	}
	if strings.TrimSpace(actor.Name) != "" {
		queries = append(queries, strings.TrimSpace(actor.Name))
	}
	if actor.Furigana != "" {
		furi := strings.TrimSpace(actor.Furigana)
		if strings.HasPrefix(furi, "[") {
			var arr []string
			if err := json.Unmarshal([]byte(furi), &arr); err == nil && len(arr) > 0 && strings.TrimSpace(arr[0]) != "" {
				queries = append(queries, strings.TrimSpace(arr[0]))
			}
		} else {
			queries = append(queries, furi)
		}
	}
	if kw := strings.TrimSpace(keyword); kw != "" {
		queries = append(queries, kw)
	}

	type fanzaActressResp struct {
		Result struct {
			Actress []struct {
				ID       string `json:"id"`
				Name     string `json:"name"`
				ImageURL struct {
					Small string `json:"small"`
					Large string `json:"large"`
				} `json:"imageURL"`
			} `json:"actress"`
		} `json:"result"`
	}

	var matchedActressID string
	for _, kw := range queries {
		params := url.Values{}
		params.Set("api_id", apiID)
		params.Set("affiliate_id", affID)
		params.Set("output", "json")
		if strings.HasPrefix(kw, "actress_id:") {
			params.Set("actress_id", strings.TrimPrefix(kw, "actress_id:"))
		} else {
			params.Set("keyword", kw)
		}

		res, err := client.Get("https://api.dmm.com/affiliate/v3/ActressSearch?" + params.Encode())
		if err != nil {
			log.Warnf("getImageURLsFromFanza ActressSearch error: actor=%d query=%q err=%v", actor.ID, kw, err)
			continue
		}
		body, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil || res.StatusCode != http.StatusOK {
			log.Warnf("getImageURLsFromFanza ActressSearch bad status: actor=%d query=%q status=%d err=%v", actor.ID, kw, res.StatusCode, err)
			continue
		}

		var dmmResp fanzaActressResp
		if err := json.Unmarshal(body, &dmmResp); err != nil || len(dmmResp.Result.Actress) == 0 {
			continue
		}

		for _, item := range dmmResp.Result.Actress {
			if strings.EqualFold(strings.TrimSpace(item.Name), strings.TrimSpace(actor.Name)) || len(dmmResp.Result.Actress) == 1 || strings.HasPrefix(kw, "actress_id:") {
				if item.ImageURL.Large != "" {
					addURL(item.ImageURL.Large)
				} else if item.ImageURL.Small != "" {
					addURL(item.ImageURL.Small)
				}
				if matchedActressID == "" && item.ID != "" {
					matchedActressID = item.ID
				}
			}
		}
		if matchedActressID != "" {
			break
		}
	}

	// 2. ItemList から出演作のパッケージ画像・サンプル画像を追加取得
	type fanzaItemResp struct {
		Result struct {
			Items []struct {
				ImageURL struct {
					Large string `json:"large"`
					Small string `json:"small"`
				} `json:"imageURL"`
				SampleImageURL struct {
					SampleL struct {
						Image []string `json:"image"`
					} `json:"sample_l"`
					SampleS struct {
						Image []string `json:"image"`
					} `json:"sample_s"`
				} `json:"sampleImageURL"`
				ItemInfo struct {
					Actress []struct {
						ID   interface{} `json:"id"`
						Name string      `json:"name"`
					} `json:"actress"`
				} `json:"iteminfo"`
			} `json:"items"`
		} `json:"result"`
	}

	hits := "20"
	if soloOnly {
		hits = "40"
	}

	floors := []string{"videoa", "videovr"}
	for _, floor := range floors {
		if len(imageURLs) >= maxImages {
			break
		}
		params := url.Values{}
		params.Set("api_id", apiID)
		params.Set("affiliate_id", affID)
		params.Set("site", "FANZA")
		params.Set("service", "digital")
		params.Set("floor", floor)
		params.Set("hits", hits)
		params.Set("sort", "date")
		params.Set("output", "json")
		if matchedActressID != "" {
			params.Set("article", "actress")
			params.Set("article_id", matchedActressID)
		} else if strings.TrimSpace(actor.Name) != "" {
			params.Set("keyword", strings.TrimSpace(actor.Name))
		} else {
			break
		}

		res, err := client.Get("https://api.dmm.com/affiliate/v3/ItemList?" + params.Encode())
		if err != nil {
			log.Warnf("getImageURLsFromFanza ItemList error: actor=%d floor=%s err=%v", actor.ID, floor, err)
			continue
		}
		body, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil || res.StatusCode != http.StatusOK {
			log.Warnf("getImageURLsFromFanza ItemList bad status: actor=%d floor=%s status=%d err=%v", actor.ID, floor, res.StatusCode, err)
			continue
		}

		var itemResp fanzaItemResp
		if err := json.Unmarshal(body, &itemResp); err != nil {
			continue
		}

		filteredItems := itemResp.Result.Items
		if soloOnly {
			solo := make([]struct {
				ImageURL struct {
					Large string `json:"large"`
					Small string `json:"small"`
				} `json:"imageURL"`
				SampleImageURL struct {
					SampleL struct {
						Image []string `json:"image"`
					} `json:"sample_l"`
					SampleS struct {
						Image []string `json:"image"`
					} `json:"sample_s"`
				} `json:"sampleImageURL"`
				ItemInfo struct {
					Actress []struct {
						ID   interface{} `json:"id"`
						Name string      `json:"name"`
					} `json:"actress"`
				} `json:"iteminfo"`
			}, 0, len(itemResp.Result.Items))
			actorNameLower := strings.ToLower(strings.TrimSpace(actor.Name))
			idToString := func(v interface{}) string {
				switch val := v.(type) {
				case string:
					return strings.TrimSpace(val)
				case float64:
					return strconv.FormatFloat(val, 'f', 0, 64)
				case json.Number:
					return strings.TrimSpace(val.String())
				case int:
					return strconv.Itoa(val)
				case int64:
					return strconv.FormatInt(val, 10)
				default:
					return strings.TrimSpace(fmt.Sprint(val))
				}
			}
			for _, it := range itemResp.Result.Items {
				if len(it.ItemInfo.Actress) != 1 {
					continue
				}
				a := it.ItemInfo.Actress[0]
				idMatch := matchedActressID != "" && idToString(a.ID) == matchedActressID
				nameMatch := actorNameLower != "" && strings.EqualFold(strings.TrimSpace(a.Name), actorNameLower)
				if matchedActressID != "" {
					if !idMatch && !nameMatch {
						continue
					}
				} else if actorNameLower != "" && !nameMatch {
					continue
				}
				solo = append(solo, it)
			}
			log.Infof("getImageURLsFromFanza solo filter: actor=%d floor=%s actressID=%s total=%d solo=%d", actor.ID, floor, matchedActressID, len(itemResp.Result.Items), len(solo))
			filteredItems = solo
		}

		// 先にパッケージ画像（large）を追加（ジャケット除外時はスキップ）
		if !excludeJacket {
			for _, it := range filteredItems {
				if it.ImageURL.Large != "" {
					addURL(it.ImageURL.Large)
				}
			}
		}
		// 続けて高解像度サンプル画像を追加
		for _, it := range filteredItems {
			for _, u := range it.SampleImageURL.SampleL.Image {
				addURL(u)
			}
		}
	}

	return imageURLs, nil
}

func getImageURLsFromBing(query string) ([]string, error) {
	// Cookie取得
	cookies, err := fetchBingCookies()
	if err != nil {
		return nil, fmt.Errorf("failed to fetch cookies: %w", err)
	}

	searchURL, err := buildSearchURL(SiteBing, url.QueryEscape(query))
	if err != nil {
		return nil, err
	}

	var imageURLs []string
	var parseErr error

	imageCollector := colly.NewCollector(
		colly.UserAgent(userAgent),
	)

	imageCollector.OnRequest(func(r *colly.Request) {
		imageCollector.SetCookies("http://www.bing.com", cookies)
	})

	imageCollector.OnHTML("div.imgpt > a.iusc", func(e *colly.HTMLElement) {
		href := e.Attr("href")
		if imageURL := extractImageURLFromBing(href); imageURL != "" {
			imageURLs = append(imageURLs, imageURL)
		}
	})

	imageCollector.OnError(func(r *colly.Response, err error) {
		parseErr = fmt.Errorf("bing request failed: %w", err)
	})

	if err := imageCollector.Visit(searchURL); err != nil {
		return nil, fmt.Errorf("failed to visit search URL: %w", err)
	}

	if parseErr != nil {
		return nil, parseErr
	}

	return imageURLs, nil

}

func buildSearchURL(site SiteType, keyword string) (string, error) {
	config, ok := SiteConfigs[site]
	if !ok {
		return "", fmt.Errorf("unsupported site: %s", site)
	}
	return fmt.Sprintf("%s?%s", config.BaseURL, fmt.Sprintf(config.QueryPattern, keyword)), nil
}

// extractImageURLFromBing Bing画像検索結果のhrefから画像URLを抽出
func extractImageURLFromBing(href string) string {
	bingURLRe := regexp.MustCompile(`mediaurl=([^&]+)`)
	matches := bingURLRe.FindStringSubmatch(href)
	if len(matches) > 1 {
		if decodedURL, err := url.QueryUnescape(matches[1]); err == nil {
			return decodedURL
		}
	}
	return ""
}

// Bingのトップページを訪問してCookieを取得する
func fetchBingCookies() ([]*http.Cookie, error) {
	var cookies []*http.Cookie

	cookieCollector := colly.NewCollector(colly.UserAgent(userAgent))
	cookieCollector.OnResponse(func(r *colly.Response) {
		cookies = cookieCollector.Cookies(r.Request.URL.String())
		for _, cookie := range cookies {
			if cookie.Name == "SRCHHPGUSR" {
				cookie.Value += "&ADLT=OFF"
			}
		}
	})
	config, _ := SiteConfigs[SiteBing]
	if err := cookieCollector.Visit(config.BaseURL); err != nil {
		return nil, err
	}
	return cookies, nil
}
