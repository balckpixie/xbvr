package api

import (
	"net/http"
	"strings"
	"time"

	restfulspec "github.com/emicklei/go-restful-openapi/v2"
	"github.com/emicklei/go-restful/v3"

	customtasks "github.com/xbapps/xbvr/pkg/custom/tasks"
	"github.com/xbapps/xbvr/pkg/models"
	"github.com/xbapps/xbvr/pkg/tasks"
)

type RequestScrapeJAVRSync struct {
	Scraper string `json:"s"`
	Query   string `json:"q"`
}

type TaskResource struct{}

func (i TaskResource) WebService() *restful.WebService {
	tags := []string{"CustomTask"}

	ws := new(restful.WebService)

	ws.Path("/api_custom/task").
		Consumes(restful.MIME_JSON).
		Produces(restful.MIME_JSON)

	ws.Route(ws.GET("/preview/generate").To(i.thumbnailGenerate).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.POST("/scrape-javr-sync").To(i.scrapeJAVRSync).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	return ws
}

func (i TaskResource) scrapeJAVRSync(req *restful.Request, resp *restful.Response) {
	var r RequestScrapeJAVRSync
	if err := req.ReadEntity(&r); err != nil {
		resp.WriteHeaderAndEntity(http.StatusBadRequest, map[string]interface{}{
			"ok":    false,
			"error": "invalid request body",
		})
		return
	}
	q := strings.TrimSpace(r.Query)
	s := strings.TrimSpace(r.Scraper)
	if q == "" {
		resp.WriteHeaderAndEntity(http.StatusBadRequest, map[string]interface{}{
			"ok":    false,
			"error": "query is required",
		})
		return
	}
	if s == "" {
		s = "dmm"
	}

	// Wait up to 15s if another scrape task is currently finishing
	deadline := time.Now().Add(15 * time.Second)
	for models.CheckLock("scrape") {
		if time.Now().After(deadline) {
			resp.WriteHeaderAndEntity(http.StatusConflict, map[string]interface{}{
				"ok":     false,
				"locked": true,
				"error":  "他のスクレイプ処理が実行中です",
			})
			return
		}
		time.Sleep(300 * time.Millisecond)
	}

	tasks.ScrapeJAVR(q, s)
	resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
		"ok":      true,
		"query":   q,
		"scraper": s,
	})
}

func (i TaskResource) thumbnailGenerate(req *restful.Request, resp *restful.Response) {
	if models.CheckLock("thumnbnails") {
		resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
			"started": false,
			"message": "サムネイル作成処理は既に実行中です",
		})
		return
	}
	go customtasks.GenerateThumnbnails(nil)
	resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
		"started": true,
	})
}
