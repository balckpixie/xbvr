package api

import (
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	restfulspec "github.com/emicklei/go-restful-openapi/v2"
	"github.com/emicklei/go-restful/v3"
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
	ActorID uint     `json:"actor_id"`
	Url     string   `json:"url"`
	Keyword string   `json:"keyword"`
	Site    SiteType `json:"site"`
}

type ImagesResource struct{}

type SiteType string

const (
	SiteBing SiteType = "Bing"
)

type SiteConfig struct {
	BaseURL      string
	QueryPattern string // %s に検索キーワードを埋め込む
}

// 検索サイト設定マップ
var SiteConfigs = map[SiteType]SiteConfig{
	SiteBing: { // Bing画像検索
		BaseURL:      "https://www.bing.com/images/search",
		QueryPattern: "q=%s",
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
	query := buildSearchQuery(actor.Name, r.Keyword)
	switch r.Site {
	case SiteBing:
		imageURLs, err = getImageURLsFromBing(query)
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

	if config, ok := SiteConfigs[SiteBing]; ok {
		if err := imageCollector.SetCookies(config.BaseURL, cookies); err != nil {
			log.Warnf("failed to set bing cookies: %v", err)
		}
	}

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

// buildSearchQuery builds a natural search query without wrapping the actor name in quotes/parentheses.
func buildSearchQuery(actorName, keyword string) string {
	name := strings.TrimSpace(actorName)
	kw := strings.TrimSpace(keyword)
	if name == "" {
		return kw
	}
	if kw == "" {
		return name
	}
	return name + " " + kw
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
