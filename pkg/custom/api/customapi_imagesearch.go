package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"regexp"
	"strings"
	"time"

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
	SiteGoogle     SiteType = "Google"
	SiteDuckDuckGo SiteType = "DuckDuckGo"
	SiteBing       SiteType = "Bing"
)

type SiteConfig struct {
	BaseURL      string
	QueryPattern string // %s に検索キーワードを埋め込む
}

// 検索サイト設定マップ
var SiteConfigs = map[SiteType]SiteConfig{
	SiteDuckDuckGo: { // DuckDuckGo画像検索
		BaseURL:      "https://duckduckgo.com",
		QueryPattern: "q=%s",
	},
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
	case SiteDuckDuckGo, SiteGoogle:
		imageURLs, err = getImageURLsFromDuckDuckGo(query)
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

type duckDuckGoImageResponse struct {
	Results []struct {
		Image     string `json:"image"`
		Thumbnail string `json:"thumbnail"`
	} `json:"results"`
	Next string `json:"next"`
}

var duckDuckGoVQDRe = regexp.MustCompile(`vqd=["']?([0-9-]+)`)

func getImageURLsFromDuckDuckGo(query string) ([]string, error) {
	baseURL := SiteConfigs[SiteDuckDuckGo].BaseURL
	if baseURL == "" {
		baseURL = "https://duckduckgo.com"
	}
	return getImageURLsFromDuckDuckGoWithBaseURL(baseURL, query)
}

func getImageURLsFromDuckDuckGoWithBaseURL(baseURL, query string) ([]string, error) {
	baseURL = strings.TrimRight(baseURL, "/")
	jar, _ := cookiejar.New(nil)
	client := &http.Client{
		Timeout: 15 * time.Second,
		Jar:     jar,
	}

	vqd, err := fetchDuckDuckGoVQD(client, baseURL, query)
	if err != nil {
		return nil, err
	}

	params := url.Values{}
	params.Set("q", query)
	params.Set("o", "json")
	params.Set("p", "-1")
	params.Set("s", "0")
	params.Set("u", "bing")
	params.Set("f", ",,,")
	params.Set("l", "us-en")
	params.Set("vqd", vqd)

	apiURL := baseURL + "/i.js?" + params.Encode()
	req, err := http.NewRequest(http.MethodGet, apiURL, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to create DuckDuckGo image search request: %w", err)
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Referer", baseURL+"/")
	req.Header.Set("Accept", "application/json, text/javascript, */*; q=0.01")
	req.Header.Set("X-Requested-With", "XMLHttpRequest")

	res, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to request DuckDuckGo image search: %w", err)
	}
	body, readErr := io.ReadAll(res.Body)
	res.Body.Close()
	if readErr != nil {
		return nil, fmt.Errorf("failed to read DuckDuckGo image search response: %w", readErr)
	}

	if res.StatusCode == http.StatusAccepted {
		return nil, fmt.Errorf("duckduckgo image search returned status %d (bot challenge or rate limit)", res.StatusCode)
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("duckduckgo image search returned status %d", res.StatusCode)
	}

	var ddgResp duckDuckGoImageResponse
	if err := json.Unmarshal(body, &ddgResp); err != nil {
		return nil, fmt.Errorf("failed to parse DuckDuckGo image search JSON: %w", err)
	}

	var imageURLs []string
	seen := make(map[string]struct{})
	for _, item := range ddgResp.Results {
		imgURL := strings.TrimSpace(item.Image)
		if imgURL == "" {
			continue
		}
		if _, ok := seen[imgURL]; !ok {
			seen[imgURL] = struct{}{}
			imageURLs = append(imageURLs, imgURL)
		}
	}

	return imageURLs, nil
}

func fetchDuckDuckGoVQD(client *http.Client, baseURL, query string) (string, error) {
	form := url.Values{}
	form.Set("q", query)

	postReq, err := http.NewRequest(http.MethodPost, baseURL+"/", strings.NewReader(form.Encode()))
	if err != nil {
		return "", fmt.Errorf("failed to create DuckDuckGo vqd request: %w", err)
	}
	postReq.Header.Set("User-Agent", userAgent)
	postReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	postReq.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	postReq.Header.Set("Accept-Language", "en-US,en;q=0.9")

	if res, err := client.Do(postReq); err == nil {
		body, readErr := io.ReadAll(res.Body)
		res.Body.Close()
		if readErr == nil && res.StatusCode == http.StatusOK {
			if vqd, err := extractDuckDuckGoVQD(string(body)); err == nil {
				return vqd, nil
			}
		}
	}

	getParams := url.Values{}
	getParams.Set("q", query)
	getParams.Set("iax", "images")
	getParams.Set("ia", "images")
	getReq, err := http.NewRequest(http.MethodGet, baseURL+"/?"+getParams.Encode(), nil)
	if err != nil {
		return "", fmt.Errorf("failed to create DuckDuckGo fallback vqd request: %w", err)
	}
	getReq.Header.Set("User-Agent", userAgent)
	getReq.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	getReq.Header.Set("Accept-Language", "en-US,en;q=0.9")

	res, err := client.Do(getReq)
	if err != nil {
		return "", fmt.Errorf("failed to request DuckDuckGo vqd: %w", err)
	}
	body, readErr := io.ReadAll(res.Body)
	res.Body.Close()
	if readErr != nil {
		return "", fmt.Errorf("failed to read DuckDuckGo vqd response: %w", readErr)
	}
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("duckduckgo vqd request returned status %d", res.StatusCode)
	}

	return extractDuckDuckGoVQD(string(body))
}

func extractDuckDuckGoVQD(body string) (string, error) {
	matches := duckDuckGoVQDRe.FindStringSubmatch(body)
	if len(matches) < 2 || matches[1] == "" {
		return "", fmt.Errorf("failed to extract DuckDuckGo vqd token")
	}
	return matches[1], nil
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
