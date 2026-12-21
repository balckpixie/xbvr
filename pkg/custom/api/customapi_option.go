package api

import (
	"net/http"
	"strings"

	restfulspec "github.com/emicklei/go-restful-openapi/v2"
	"github.com/emicklei/go-restful/v3"

	"github.com/xbapps/xbvr/pkg/config"
	customconfig "github.com/xbapps/xbvr/pkg/custom/config"
	"github.com/xbapps/xbvr/pkg/models"
	"github.com/xbapps/xbvr/pkg/tasks"
)

type GetStateResponse struct {
	CurrentState config.ObjectState  `json:"currentState"`
	Config       config.ObjectConfig `json:"config"`
	Scrapers     []models.Scraper    `json:"scrapers"`
}

type RequestSaveOptions struct {
	SaveDMMSettings          bool                            `json:"saveDMMSettings"`
	SaveGoogleSettings       bool                            `json:"saveGoogleSettings"`
	SaveThumbnailSettings    bool                            `json:"saveThumbnailSettings"`
	SaveActorRatingSettings  bool                            `json:"saveActorRatingSettings"`
	SaveServerSettings       bool                            `json:"saveServerSettings"`
	DmmApiId                 string                          `json:"dmmApiId"`
	DmmAffiliateId           string                          `json:"dmmAffiliateId"`
	GoogleApiKey             string                          `json:"googleApiKey"`
	GoogleSearchEngineId     string                          `json:"googleSearchEngineId"`
	ThumbnailEnabled         bool                            `json:"thumbnailEnabled"`
	ThumbnailHourInterval    int                             `json:"thumbnailHourInterval"`
	ThumbnailUseRange        bool                            `json:"thumbnailUseRange"`
	ThumbnailMinuteStart     int                             `json:"thumbnailMinuteStart"`
	ThumbnailHourStart       int                             `json:"thumbnailHourStart"`
	ThumbnailHourEnd         int                             `json:"thumbnailHourEnd"`
	ThumbnailStartDelay      int                             `json:"thumbnailStartDelay"`
	ThumnailStartTime        int                             `json:"thumbnailStartTime"`
	ThumbnailInterval        int                             `json:"thumbnailInterval"`
	ThumbnailResolution      int                             `json:"thumbnailResolution"`
	ThumbnailUseCUDAEncode   bool                            `json:"thumbnailUseCUDAEncode"`
	ActorRatingWeights       customconfig.ActorRatingWeights `json:"actorRatingWeights"`
	ActorRatingEnabled       customconfig.ActorRatingEnabled `json:"actorRatingEnabled"`
	ServerControl            customconfig.ServerControl      `json:"serverControl"`
}

type ConfigResource struct{}

func (i ConfigResource) WebService() *restful.WebService {
	tags := []string{"CustomOptions"}

	ws := new(restful.WebService)

	ws.Path("/api_custom/options").
		Consumes(restful.MIME_JSON).
		Produces(restful.MIME_JSON)

	ws.Route(ws.GET("/state").To(i.getState).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.POST("/save").To(i.saveOptionsTaskSchedule).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	return ws
}

func (i ConfigResource) getState(req *restful.Request, resp *restful.Response) {
	var out GetStateResponse

	tasks.UpdateState()
	out.Config = config.Config
	// out.CurrentState = config.State
	// out.Scrapers = models.GetScrapers()

	resp.WriteHeaderAndEntity(http.StatusOK, out)
}

func (i ConfigResource) saveOptionsTaskSchedule(req *restful.Request, resp *restful.Response) {
	var r RequestSaveOptions
	err := req.ReadEntity(&r)
	if err != nil {
		log.Error(err)
		return
	}

	if r.SaveDMMSettings {
		if r.DmmApiId == "" || r.DmmAffiliateId == "" {
			log.Error("DMM API ID and Affiliate ID must be set")
			resp.WriteHeaderAndEntity(http.StatusBadRequest, "DMM API ID and Affiliate ID must be set")
			return
		} else {
			config.Config.Custom.DmmAPIKey.DmmAffiliateId = r.DmmAffiliateId
			config.Config.Custom.DmmAPIKey.DmmApiId = r.DmmApiId
		}
	}

	if r.SaveGoogleSettings {
		config.Config.Custom.GoogleAPIKey.GoogleApiKey = r.GoogleApiKey
		config.Config.Custom.GoogleAPIKey.GoogleSearchEngineId = r.GoogleSearchEngineId
	}

	if r.SaveServerSettings {
		sc := r.ServerControl
		sc.ServerName = strings.TrimSpace(sc.ServerName)
		sc.MacAddress = strings.TrimSpace(sc.MacAddress)
		sc.BroadcastAddress = strings.TrimSpace(sc.BroadcastAddress)
		sc.Host = strings.TrimSpace(sc.Host)
		if sc.MacAddress != "" {
			if _, err := ParseMACAddress(sc.MacAddress); err != nil {
				resp.WriteHeaderAndEntity(http.StatusBadRequest, map[string]string{
					"error": "MACアドレスの形式が不正です（例: AA:BB:CC:DD:EE:FF）",
				})
				return
			}
		}
		if sc.BroadcastAddress == "" {
			sc.BroadcastAddress = "255.255.255.255"
		}
		if sc.WolPort <= 0 || sc.WolPort > 65535 {
			sc.WolPort = 9
		}
		if sc.StatusPort < 0 || sc.StatusPort > 65535 {
			sc.StatusPort = 0
		}
		config.Config.Custom.ServerControl = sc
	}
	
	if r.SaveThumbnailSettings {
		if r.ThumbnailHourEnd > 23 {
			r.ThumbnailHourEnd -= 24
		}
		config.Config.Custom.ThumbnailSchedule.Enabled = r.ThumbnailEnabled
		config.Config.Custom.ThumbnailSchedule.HourInterval = r.ThumbnailHourInterval
		config.Config.Custom.ThumbnailSchedule.UseRange = r.ThumbnailUseRange
		config.Config.Custom.ThumbnailSchedule.MinuteStart = r.ThumbnailMinuteStart
		config.Config.Custom.ThumbnailSchedule.HourStart = r.ThumbnailHourStart
		config.Config.Custom.ThumbnailSchedule.HourEnd = r.ThumbnailHourEnd
		config.Config.Custom.ThumbnailSchedule.RunAtStartDelay = r.ThumbnailStartDelay

		config.Config.Custom.ThumbnailParams.Start = r.ThumnailStartTime
		config.Config.Custom.ThumbnailParams.Interval = r.ThumbnailInterval
		config.Config.Custom.ThumbnailParams.Resolution = r.ThumbnailResolution
		config.Config.Custom.ThumbnailParams.UseCUDAEncode = r.ThumbnailUseCUDAEncode
	}

	recalculatedActors := 0
	if r.SaveActorRatingSettings {
		e := r.ActorRatingEnabled
		w := r.ActorRatingWeights
		if !e.Face && !e.Style && !e.Bust && !e.Vibe && !e.Preference && !e.Erotic {
			resp.WriteHeaderAndEntity(http.StatusBadRequest, map[string]string{
				"error": "少なくとも1つの評価項目を有効にする必要があります",
			})
			return
		}
		if !e.Face {
			w.Face = 0
		}
		if !e.Style {
			w.Style = 0
		}
		if !e.Bust {
			w.Bust = 0
		}
		if !e.Vibe {
			w.Vibe = 0
		}
		if !e.Preference {
			w.Preference = 0
		}
		if !e.Erotic {
			w.Erotic = 0
		}
		if w.Face < 0 || w.Style < 0 || w.Bust < 0 || w.Vibe < 0 || w.Preference < 0 || w.Erotic < 0 || (w.Face+w.Style+w.Bust+w.Vibe+w.Preference+w.Erotic) != 100 {
			resp.WriteHeaderAndEntity(http.StatusBadRequest, map[string]string{
				"error": "有効なActor評価係数の合計は100%である必要があります",
			})
			return
		}
		config.Config.Custom.ActorRatingEnabled = e
		config.Config.Custom.ActorRatingWeights = w
		config.SaveConfig()
		count, err := RecalculateAllActorStarRatings(w, e)
		if err != nil {
			log.Errorf("Failed to recalculate actor star ratings: %v", err)
			resp.WriteError(http.StatusInternalServerError, err)
			return
		}
		recalculatedActors = count
	} else {
		config.SaveConfig()
	}

	resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
		"ok":                 true,
		"recalculatedActors": recalculatedActors,
		"actorRatingWeights": config.Config.Custom.ActorRatingWeights,
		"actorRatingEnabled": config.Config.Custom.ActorRatingEnabled,
	})
}
