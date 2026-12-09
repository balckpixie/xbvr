package api

import (
	"net/http"

	restfulspec "github.com/emicklei/go-restful-openapi/v2"
	"github.com/emicklei/go-restful/v3"

	customtasks "github.com/xbapps/xbvr/pkg/custom/tasks"
	"github.com/xbapps/xbvr/pkg/models"
)

type TaskResource struct{}

func (i TaskResource) WebService() *restful.WebService {
	tags := []string{"CustomTask"}

	ws := new(restful.WebService)

	ws.Path("/api_custom/task").
		Consumes(restful.MIME_JSON).
		Produces(restful.MIME_JSON)

	ws.Route(ws.GET("/preview/generate").To(i.thumbnailGenerate).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	return ws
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
