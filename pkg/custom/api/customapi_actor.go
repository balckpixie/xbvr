package api

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"math/rand"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	restfulspec "github.com/emicklei/go-restful-openapi/v2"
	"github.com/emicklei/go-restful/v3"
	"github.com/jinzhu/gorm"
	"github.com/xbapps/xbvr/pkg/common"
	"github.com/xbapps/xbvr/pkg/config"
	customconfig "github.com/xbapps/xbvr/pkg/custom/config"
	"github.com/xbapps/xbvr/pkg/models"
)


type ResponseGetActors struct {
	Results int            `json:"results"`
	Scenes  []models.Actor `json:"actors"`
}

type ActorResource struct{}

func (i ActorResource) WebService() *restful.WebService {
	tags := []string{"CustomActor"}

	ws := new(restful.WebService)

	ws.Path("/api_custom/actor").
		Consumes(restful.MIME_JSON).
		Produces(restful.MIME_JSON)

	ws.Route(ws.POST("/addimages").To(i.addActorImages).
		Metadata(restfulspec.KeyOpenAPITags, tags).
		Writes(models.Actor{}))

	ws.Route(ws.POST("/setfaceimage").To(i.setActorFaceImage).
		Metadata(restfulspec.KeyOpenAPITags, tags).
		Writes(models.Actor{}))

	ws.Route(ws.POST("/setfacecrop").To(i.setActorFaceCrop).
		Metadata(restfulspec.KeyOpenAPITags, tags).
		Writes(models.Actor{}))

	ws.Route(ws.POST("/setmaincrop").To(i.setActorMainCrop).
		Metadata(restfulspec.KeyOpenAPITags, tags).
		Writes(models.Actor{}))

	ws.Route(ws.POST("/addbodycrops").To(i.addActorBodyCrops).
		Metadata(restfulspec.KeyOpenAPITags, tags).
		Writes(models.Actor{}))

	ws.Route(ws.POST("/ratings/{actor-id}").To(i.setActorDetailedRatings).
		Metadata(restfulspec.KeyOpenAPITags, tags).
		Writes(models.Actor{}))

	ws.Route(ws.POST("/genre_tags/{actor-id}").To(i.setActorGenreTags).
		Metadata(restfulspec.KeyOpenAPITags, tags).
		Writes(models.Actor{}))

	ws.Route(ws.POST("/enrich/{actor-id}").To(i.enrichActor).
		Consumes("*/*").
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.POST("/body/{actor-id}").To(i.updateActorBodySizes).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.POST("/enrich_all").To(i.enrichAllActors).
		Consumes("*/*").
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.POST("/recent/{actor-id}").To(i.recordRecentActor).
		Consumes("*/*").
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.POST("/distribution").To(i.getActorDistribution).
		Metadata(restfulspec.KeyOpenAPITags, tags).
		Writes(models.ResponseActorDistribution{}))

	ws.Route(ws.GET("/search").To(i.searchActorsForMerge).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.POST("/merge").To(i.mergeActors).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.GET("/unassigned_scenes").To(i.getUnassignedScenes).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.GET("/random_gallery").To(i.getRandomActorGallery).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	return ws
}

type RequestSetActorImage struct {
	ActorID uint   `json:"actor_id"`
	Url     string `json:"url"`
}

type RequestSetActorFaceCrop struct {
	ActorID   uint   `json:"actor_id"`
	ImageData string `json:"image_data"`
}

type RequestAddActorBodyCrops struct {
	ActorID    uint     `json:"actor_id"`
	ImageDatas []string `json:"image_datas"`
}

type RequestSetActorImages struct {
	ActorID uint   `json:"actor_id"`
	Urls     []string `json:"urls"`
}

type RequestSetActorDetailedRatings struct {
	RatingFace       *float64 `json:"rating_face"`
	RatingStyle      *float64 `json:"rating_style"`
	RatingBust       *float64 `json:"rating_bust"`
	RatingVibe       *float64 `json:"rating_vibe"`
	RatingPreference *float64 `json:"rating_preference"`
	RatingErotic     *float64 `json:"rating_erotic"`
	StarRating       *float64 `json:"star_rating"`
}

type RequestSetActorGenreTags struct {
	GenreTags []string `json:"genre_tags"`
}
// type RequestSearchActorImage struct {
// 	ActorID uint   `json:"actor_id"`
// 	Url     string `json:"url"`
// 	Keyword string `json:"keyword"`
// 	Site string    `json:"site"`
// }

func (i ActorResource) addActorImages(req *restful.Request, resp *restful.Response) {
	var r RequestSetActorImages
	err := req.ReadEntity(&r)
	if err != nil {
		log.Error(err)
		return
	}

	if r.ActorID == 0 || len(r.Urls) == 0 {
		return
	}

	db, _ := models.GetDB()
	defer db.Close()

	var actor models.Actor
	err = actor.GetIfExistByPKWithSceneAvg(r.ActorID)
	if err != nil {
		log.Error(err)
		return
	}

	for _, url := range r.Urls {
		actor.AddToImageArray(url)
	}

	err = actor.Save()
	if err != nil {
		log.Error(err)
		return
	}

	resp.WriteHeaderAndEntity(http.StatusOK, actor)
}

func (i ActorResource) setActorFaceImage(req *restful.Request, resp *restful.Response) {
	var r RequestSetActorImage
	err := req.ReadEntity(&r)
	if err != nil {
		log.Error(err)
		return
	}

	if r.ActorID == 0 || r.Url == "" {
		return
	}

	db, _ := models.GetDB()
	defer db.Close()

	var actor models.Actor
	err = actor.GetIfExistByPKWithSceneAvg(r.ActorID)
	if err != nil {
		log.Error(err)
		return
	}
	actor.FaceImageUrl = r.Url
	actor.AddToImageArray(r.Url)
	actor.Save()

	aa := models.ActionActor{ActorID: actor.ID, ActionType: "setimage", Source: "edit_actor", ChangedColumn: "face_image_url", NewValue: actor.FaceImageUrl}
	aa.Save()
	resp.WriteHeaderAndEntity(http.StatusOK, actor)
}

func decodeAndSaveActorCrop(subDir, filenamePrefix, imageData string) (string, error) {
	rawBase64 := strings.TrimSpace(imageData)
	ext := ".jpg"
	if idx := strings.Index(rawBase64, "base64,"); idx != -1 {
		header := strings.ToLower(rawBase64[:idx])
		if strings.Contains(header, "image/png") {
			ext = ".png"
		} else if strings.Contains(header, "image/webp") {
			ext = ".webp"
		}
		rawBase64 = rawBase64[idx+len("base64,"):]
	}

	imgBytes, err := base64.StdEncoding.DecodeString(rawBase64)
	if err != nil {
		return "", fmt.Errorf("invalid base64 image data: %w", err)
	}
	if len(imgBytes) == 0 || len(imgBytes) > 15*1024*1024 {
		return "", fmt.Errorf("image size must be between 1 byte and 15MB")
	}

	targetDir := filepath.Join(common.MyFilesDir, subDir)
	if err := os.MkdirAll(targetDir, os.ModePerm); err != nil {
		return "", err
	}

	filename := fmt.Sprintf("%s%s", filenamePrefix, ext)
	dstPath := filepath.Join(targetDir, filename)
	if err := os.WriteFile(dstPath, imgBytes, 0644); err != nil {
		return "", err
	}

	return "/myfiles/" + subDir + "/" + filename, nil
}

func (i ActorResource) setActorFaceCrop(req *restful.Request, resp *restful.Response) {
	var r RequestSetActorFaceCrop
	if err := req.ReadEntity(&r); err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusBadRequest, err.Error())
		return
	}

	if r.ActorID == 0 || strings.TrimSpace(r.ImageData) == "" {
		resp.WriteErrorString(http.StatusBadRequest, "actor_id and image_data are required")
		return
	}

	db, _ := models.GetDB()
	defer db.Close()

	var actor models.Actor
	if err := actor.GetIfExistByPKWithSceneAvg(r.ActorID); err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusNotFound, err.Error())
		return
	}

	// Remove previous cropped face files for this actor to avoid stale files piling up
	facesDir := filepath.Join(common.MyFilesDir, "actor_faces")
	oldPattern := filepath.Join(facesDir, fmt.Sprintf("actor_%d_*", actor.ID))
	if oldFiles, globErr := filepath.Glob(oldPattern); globErr == nil {
		for _, oldPath := range oldFiles {
			_ = os.Remove(oldPath)
		}
	}

	publicURL, err := decodeAndSaveActorCrop("actor_faces", fmt.Sprintf("actor_%d_%d", actor.ID, time.Now().UnixMilli()), r.ImageData)
	if err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusBadRequest, err.Error())
		return
	}

	actor.FaceImageUrl = publicURL
	if err := actor.Save(); err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusInternalServerError, err.Error())
		return
	}

	aa := models.ActionActor{ActorID: actor.ID, ActionType: "setimage", Source: "edit_actor", ChangedColumn: "face_image_url", NewValue: actor.FaceImageUrl}
	aa.Save()
	resp.WriteHeaderAndEntity(http.StatusOK, actor)
}

func (i ActorResource) setActorMainCrop(req *restful.Request, resp *restful.Response) {
	var r RequestSetActorFaceCrop
	if err := req.ReadEntity(&r); err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusBadRequest, err.Error())
		return
	}

	if r.ActorID == 0 || strings.TrimSpace(r.ImageData) == "" {
		resp.WriteErrorString(http.StatusBadRequest, "actor_id and image_data are required")
		return
	}

	db, _ := models.GetDB()
	defer db.Close()

	var actor models.Actor
	if err := actor.GetIfExistByPKWithSceneAvg(r.ActorID); err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusNotFound, err.Error())
		return
	}

	publicURL, err := decodeAndSaveActorCrop("actor_bodies", fmt.Sprintf("actor_%d_main_%d", actor.ID, time.Now().UnixMilli()), r.ImageData)
	if err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusBadRequest, err.Error())
		return
	}

	actor.ImageUrl = publicURL
	actor.AddToImageArray(publicURL)
	if err := actor.Save(); err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusInternalServerError, err.Error())
		return
	}

	aa := models.ActionActor{ActorID: actor.ID, ActionType: "setimage", Source: "edit_actor", ChangedColumn: "image_url", NewValue: actor.ImageUrl}
	aa.Save()
	resp.WriteHeaderAndEntity(http.StatusOK, actor)
}

func (i ActorResource) addActorBodyCrops(req *restful.Request, resp *restful.Response) {
	var r RequestAddActorBodyCrops
	if err := req.ReadEntity(&r); err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusBadRequest, err.Error())
		return
	}

	if r.ActorID == 0 || len(r.ImageDatas) == 0 {
		resp.WriteErrorString(http.StatusBadRequest, "actor_id and image_datas are required")
		return
	}

	db, _ := models.GetDB()
	defer db.Close()

	var actor models.Actor
	if err := actor.GetIfExistByPKWithSceneAvg(r.ActorID); err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusNotFound, err.Error())
		return
	}

	ts := time.Now().UnixMilli()
	for idx, imgData := range r.ImageDatas {
		if strings.TrimSpace(imgData) == "" {
			continue
		}
		publicURL, err := decodeAndSaveActorCrop("actor_bodies", fmt.Sprintf("actor_%d_%d_%d", actor.ID, ts, idx), imgData)
		if err != nil {
			log.Error(err)
			resp.WriteErrorString(http.StatusBadRequest, err.Error())
			return
		}
		actor.AddToImageArray(publicURL)
	}

	if err := actor.Save(); err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusInternalServerError, err.Error())
		return
	}

	resp.WriteHeaderAndEntity(http.StatusOK, actor)
}

func CalcActorStarRating(actor *models.Actor, weights customconfig.ActorRatingWeights, enabled customconfig.ActorRatingEnabled) float64 {
	items := []struct {
		val     float64
		weight  int
		enabled bool
	}{
		{actor.RatingFace, weights.Face, enabled.Face},
		{actor.RatingStyle, weights.Style, enabled.Style},
		{actor.RatingBust, weights.Bust, enabled.Bust},
		{actor.RatingVibe, weights.Vibe, enabled.Vibe},
		{actor.RatingPreference, weights.Preference, enabled.Preference},
		{actor.RatingErotic, weights.Erotic, enabled.Erotic},
	}

	weightedSum := 0.0
	weightSum := 0.0
	rawSum := 0.0
	rawCount := 0
	for _, it := range items {
		if !it.enabled {
			continue
		}
		if it.val > 0 {
			rawSum += it.val
			rawCount++
			if it.weight > 0 {
				weightedSum += it.val * float64(it.weight)
				weightSum += float64(it.weight)
			}
		}
	}

	if weightSum > 0 {
		return math.Round((weightedSum/weightSum)*10) / 10
	}
	if rawCount > 0 {
		return math.Round((rawSum/float64(rawCount))*10) / 10
	}
	return 0
}

func RecalculateAllActorStarRatings(weights customconfig.ActorRatingWeights, enabled customconfig.ActorRatingEnabled) (int, error) {
	db, _ := models.GetDB()
	defer db.Close()

	var actors []models.Actor
	if err := db.Where("rating_face > 0 OR rating_style > 0 OR rating_bust > 0 OR rating_vibe > 0 OR rating_preference > 0 OR rating_erotic > 0 OR star_rating > 0").Find(&actors).Error; err != nil {
		return 0, err
	}

	updated := 0
	for i := range actors {
		next := CalcActorStarRating(&actors[i], weights, enabled)
		if actors[i].StarRating != next {
			if err := db.Model(&models.Actor{}).Where("id = ?", actors[i].ID).Update("star_rating", next).Error; err != nil {
				return updated, err
			}
			updated++
		}
	}
	return updated, nil
}

func (i ActorResource) setActorDetailedRatings(req *restful.Request, resp *restful.Response) {
	actorID := req.PathParameter("actor-id")
	var r RequestSetActorDetailedRatings
	if err := req.ReadEntity(&r); err != nil {
		log.Error(err)
		resp.WriteError(http.StatusBadRequest, err)
		return
	}

	db, _ := models.GetDB()
	defer db.Close()

	var actor models.Actor
	if err := db.Where("id = ?", actorID).First(&actor).Error; err != nil {
		resp.WriteError(http.StatusNotFound, err)
		return
	}

	if r.RatingFace != nil {
		actor.RatingFace = math.Round(*r.RatingFace)
	}
	if r.RatingStyle != nil {
		actor.RatingStyle = math.Round(*r.RatingStyle)
	}
	if r.RatingBust != nil {
		actor.RatingBust = math.Round(*r.RatingBust)
	}
	if r.RatingVibe != nil {
		actor.RatingVibe = math.Round(*r.RatingVibe)
	}
	if r.RatingPreference != nil {
		actor.RatingPreference = math.Round(*r.RatingPreference)
	}
	if r.RatingErotic != nil {
		actor.RatingErotic = math.Round(*r.RatingErotic)
	}

	// 総合評価(StarRating)は設定された係数による加重平均（評価済み項目のみで重みを再配分）で自動算出
	actor.StarRating = CalcActorStarRating(&actor, config.Config.Custom.ActorRatingWeights, config.Config.Custom.ActorRatingEnabled)

	if err := actor.Save(); err != nil {
		log.Error(err)
		resp.WriteError(http.StatusInternalServerError, err)
		return
	}

	resp.WriteHeaderAndEntity(http.StatusOK, actor)
}

func (i ActorResource) setActorGenreTags(req *restful.Request, resp *restful.Response) {
	actorID := req.PathParameter("actor-id")
	var r RequestSetActorGenreTags
	if err := req.ReadEntity(&r); err != nil {
		log.Error(err)
		resp.WriteError(http.StatusBadRequest, err)
		return
	}

	db, _ := models.GetDB()
	defer db.Close()

	var actor models.Actor
	if err := db.Where("id = ?", actorID).First(&actor).Error; err != nil {
		resp.WriteError(http.StatusNotFound, err)
		return
	}

	tagsJSON, err := json.Marshal(r.GenreTags)
	if err != nil {
		log.Error(err)
		resp.WriteError(http.StatusInternalServerError, err)
		return
	}
	actor.GenreTags = string(tagsJSON)

	if err := actor.Save(); err != nil {
		log.Error(err)
		resp.WriteError(http.StatusInternalServerError, err)
		return
	}

	resp.WriteHeaderAndEntity(http.StatusOK, actor)
}

const recentCollectionActorsKVKey = "custom_recent_collection_actors"

var recentActorsMu sync.Mutex

func loadRecentActorIDsLocked(db *gorm.DB) []uint {
	var kv models.KV
	if err := db.Where(&models.KV{Key: recentCollectionActorsKVKey}).First(&kv).Error; err != nil || kv.Value == "" {
		return nil
	}
	var ids []uint
	if err := json.Unmarshal([]byte(kv.Value), &ids); err != nil {
		return nil
	}
	return ids
}

func GetRecentCollectionActorIDs() []uint {
	recentActorsMu.Lock()
	defer recentActorsMu.Unlock()

	db, _ := models.GetDB()
	defer db.Close()
	return loadRecentActorIDsLocked(db)
}

func RecordRecentCollectionActorID(actorID uint) {
	if actorID == 0 {
		return
	}
	recentActorsMu.Lock()
	defer recentActorsMu.Unlock()

	db, _ := models.GetDB()
	defer db.Close()

	existing := loadRecentActorIDsLocked(db)
	next := make([]uint, 0, len(existing)+1)
	next = append(next, actorID)
	for _, id := range existing {
		if id != actorID {
			next = append(next, id)
		}
		if len(next) >= 50 {
			break
		}
	}
	raw, err := json.Marshal(next)
	if err != nil {
		return
	}
	kv := models.KV{Key: recentCollectionActorsKVKey, Value: string(raw)}
	db.Save(&kv)
}

func RemoveRecentCollectionActorID(actorID uint) {
	if actorID == 0 {
		return
	}
	recentActorsMu.Lock()
	defer recentActorsMu.Unlock()

	db, _ := models.GetDB()
	defer db.Close()

	existing := loadRecentActorIDsLocked(db)
	next := make([]uint, 0, len(existing))
	changed := false
	for _, id := range existing {
		if id == actorID {
			changed = true
			continue
		}
		next = append(next, id)
	}
	if !changed {
		return
	}
	raw, err := json.Marshal(next)
	if err != nil {
		return
	}
	kv := models.KV{Key: recentCollectionActorsKVKey, Value: string(raw)}
	db.Save(&kv)
}

func (i ActorResource) recordRecentActor(req *restful.Request, resp *restful.Response) {
	actorID, err := strconv.Atoi(req.PathParameter("actor-id"))
	if err != nil || actorID <= 0 {
		resp.WriteErrorString(http.StatusBadRequest, "invalid actor id")
		return
	}
	RecordRecentCollectionActorID(uint(actorID))
	resp.WriteHeaderAndEntity(http.StatusOK, map[string]bool{"ok": true})
}

func (i ActorResource) getActorDistribution(req *restful.Request, resp *restful.Response) {
	var r models.RequestActorList
	if err := req.ReadEntity(&r); err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusBadRequest, "invalid request body")
		return
	}
	out := models.QueryActorDistribution(r)
	resp.WriteHeaderAndEntity(http.StatusOK, out)
}

type ActorSearchCandidate struct {
	ID           uint    `json:"id"`
	Name         string  `json:"name"`
	Furigana     string  `json:"furigana"`
	ImageUrl     string  `json:"image_url"`
	FaceImageUrl string  `json:"face_image_url"`
	Count        int     `json:"count"`
	AvailCount   int     `json:"avail_count"`
	CupSize      string  `json:"cup_size"`
	StarRating   float64 `json:"star_rating"`
	Aliases      string  `json:"aliases"`
	GenreTags    string  `json:"genre_tags"`
}

func (i ActorResource) searchActorsForMerge(req *restful.Request, resp *restful.Response) {
	q := strings.TrimSpace(req.QueryParameter("q"))
	limit := 30
	if lStr := req.QueryParameter("limit"); lStr != "" {
		if v, err := strconv.Atoi(lStr); err == nil && v > 0 && v <= 100 {
			limit = v
		}
	}

	db, _ := models.GetDB()
	defer db.Close()

	tx := db.Table("actors").
		Select("id, name, furigana, image_url, face_image_url, `count`, avail_count, cup_size, star_rating, aliases, genre_tags").
		Where("name NOT LIKE 'aka:%'")

	if q != "" {
		like := "%" + strings.ToLower(q) + "%"
		tx = tx.Where("LOWER(name) LIKE ? OR LOWER(IFNULL(furigana, '')) LIKE ? OR LOWER(IFNULL(aliases, '')) LIKE ?", like, like, like)
	}

	var candidates []ActorSearchCandidate
	tx.Order("avail_count DESC, `count` DESC, name ASC").Limit(limit).Scan(&candidates)
	if candidates == nil {
		candidates = []ActorSearchCandidate{}
	}

	resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
		"actors": candidates,
	})
}

type RequestMergeActors struct {
	TargetID      uint   `json:"target_id"`
	SourceIDs     []uint `json:"source_ids"`
	AddNameToAlias *bool `json:"add_name_to_alias"`
}

func parseJSONStringArray(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var out []string
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return nil
	}
	return out
}

func mergeJSONStringArrays(targetRaw string, sourceRaw string) string {
	targetList := parseJSONStringArray(targetRaw)
	sourceList := parseJSONStringArray(sourceRaw)
	seen := make(map[string]bool, len(targetList)+len(sourceList))
	merged := make([]string, 0, len(targetList)+len(sourceList))
	for _, s := range targetList {
		t := strings.TrimSpace(s)
		if t == "" {
			continue
		}
		key := strings.ToLower(t)
		if !seen[key] {
			seen[key] = true
			merged = append(merged, t)
		}
	}
	for _, s := range sourceList {
		t := strings.TrimSpace(s)
		if t == "" {
			continue
		}
		key := strings.ToLower(t)
		if !seen[key] {
			seen[key] = true
			merged = append(merged, t)
		}
	}
	if len(merged) == 0 {
		return ""
	}
	b, err := json.Marshal(merged)
	if err != nil {
		return targetRaw
	}
	return string(b)
}

func (i ActorResource) mergeActors(req *restful.Request, resp *restful.Response) {
	var r RequestMergeActors
	if err := req.ReadEntity(&r); err != nil {
		log.Error(err)
		resp.WriteErrorString(http.StatusBadRequest, "invalid request body")
		return
	}
	if r.TargetID == 0 || len(r.SourceIDs) == 0 {
		resp.WriteErrorString(http.StatusBadRequest, "target_id and source_ids are required")
		return
	}

	addAlias := true
	if r.AddNameToAlias != nil {
		addAlias = *r.AddNameToAlias
	}

	// Deduplicate source IDs and exclude target ID
	seenSrc := make(map[uint]bool)
	uniqueSources := make([]uint, 0, len(r.SourceIDs))
	for _, id := range r.SourceIDs {
		if id == 0 || id == r.TargetID || seenSrc[id] {
			continue
		}
		seenSrc[id] = true
		uniqueSources = append(uniqueSources, id)
	}
	if len(uniqueSources) == 0 {
		resp.WriteErrorString(http.StatusBadRequest, "at least one distinct source actor is required")
		return
	}

	db, _ := models.GetDB()
	defer db.Close()

	tx := db.Begin()
	if tx.Error != nil {
		resp.WriteErrorString(http.StatusInternalServerError, "failed to start transaction")
		return
	}

	var target models.Actor
	if err := tx.Where("id = ?", r.TargetID).First(&target).Error; err != nil || target.ID == 0 {
		tx.Rollback()
		resp.WriteErrorString(http.StatusNotFound, "target actor not found")
		return
	}
	if strings.HasPrefix(target.Name, "aka:") {
		tx.Rollback()
		resp.WriteErrorString(http.StatusBadRequest, "cannot merge into an aka group actor")
		return
	}

	var sources []models.Actor
	if err := tx.Where("id IN (?)", uniqueSources).Find(&sources).Error; err != nil || len(sources) == 0 {
		tx.Rollback()
		resp.WriteErrorString(http.StatusNotFound, "source actors not found")
		return
	}

	movedScenes := 0
	mergedNames := make([]string, 0, len(sources))

	for _, src := range sources {
		if src.ID == target.ID || strings.HasPrefix(src.Name, "aka:") {
			continue
		}
		mergedNames = append(mergedNames, src.Name)

		// 1. Move scene_cast links to target (avoiding duplicates)
		var sceneIDs []uint
		tx.Table("scene_cast").Where("actor_id = ?", src.ID).Pluck("scene_id", &sceneIDs)
		for _, sid := range sceneIDs {
			var exists int
			tx.Table("scene_cast").Where("scene_id = ? AND actor_id = ?", sid, target.ID).Count(&exists)
			if exists == 0 {
				if err := tx.Exec("INSERT INTO scene_cast (scene_id, actor_id) VALUES (?, ?)", sid, target.ID).Error; err != nil {
					tx.Rollback()
					resp.WriteErrorString(http.StatusInternalServerError, "failed to move scene links: "+err.Error())
					return
				}
				movedScenes++
			}
		}
		if err := tx.Exec("DELETE FROM scene_cast WHERE actor_id = ?", src.ID).Error; err != nil {
			tx.Rollback()
			resp.WriteErrorString(http.StatusInternalServerError, "failed to cleanup source scene links: "+err.Error())
			return
		}

		// 2. Move external_reference_links (avoiding duplicates by external_source + external_id)
		var srcLinks []models.ExternalReferenceLink
		tx.Where("internal_table = 'actors' AND internal_db_id = ?", src.ID).Find(&srcLinks)
		for _, link := range srcLinks {
			var dupCnt int
			tx.Model(&models.ExternalReferenceLink{}).
				Where("internal_table = 'actors' AND internal_db_id = ? AND external_source = ? AND external_id = ?",
					target.ID, link.ExternalSource, link.ExternalId).
				Count(&dupCnt)
			if dupCnt == 0 {
				tx.Model(&models.ExternalReferenceLink{}).
					Where("id = ?", link.ID).
					Update("internal_db_id", target.ID)
			} else {
				tx.Delete(&link)
			}
		}

		// 3. Merge metadata into target (prefer target values, fill blanks, union arrays)
		if addAlias && strings.TrimSpace(src.Name) != "" && !strings.EqualFold(src.Name, target.Name) {
			target.AddToAliases(src.Name)
		}
		for _, a := range parseJSONStringArray(src.Aliases) {
			if strings.TrimSpace(a) != "" && !strings.EqualFold(a, target.Name) {
				target.AddToAliases(a)
			}
		}
		if strings.TrimSpace(src.ImageUrl) != "" {
			if strings.TrimSpace(target.ImageUrl) == "" {
				target.ImageUrl = src.ImageUrl
			}
			target.AddToImageArray(src.ImageUrl)
		}
		for _, img := range parseJSONStringArray(src.ImageArr) {
			if strings.TrimSpace(img) != "" {
				target.AddToImageArray(img)
			}
		}
		if strings.TrimSpace(target.FaceImageUrl) == "" && strings.TrimSpace(src.FaceImageUrl) != "" {
			target.FaceImageUrl = src.FaceImageUrl
		}
		target.GenreTags = mergeJSONStringArrays(target.GenreTags, src.GenreTags)

		var srcURLs []models.ActorLink
		if strings.TrimSpace(src.URLs) != "" {
			if err := json.Unmarshal([]byte(src.URLs), &srcURLs); err == nil {
				for _, u := range srcURLs {
					target.AddToActorUrlArray(u)
				}
			}
		}
		for _, t := range parseJSONStringArray(src.Tattoos) {
			target.AddToTattoos(t)
		}
		for _, p := range parseJSONStringArray(src.Piercings) {
			target.AddToPiercings(p)
		}

		if src.Favourite {
			target.Favourite = true
		}
		if src.Watchlist {
			target.Watchlist = true
		}
		if strings.TrimSpace(target.Furigana) == "" && strings.TrimSpace(src.Furigana) != "" {
			target.Furigana = src.Furigana
		}
		if target.BirthDate.IsZero() && !src.BirthDate.IsZero() {
			target.BirthDate = src.BirthDate
		}
		if strings.TrimSpace(target.Nationality) == "" && strings.TrimSpace(src.Nationality) != "" {
			target.Nationality = src.Nationality
		}
		if strings.TrimSpace(target.Ethnicity) == "" && strings.TrimSpace(src.Ethnicity) != "" {
			target.Ethnicity = src.Ethnicity
		}
		if strings.TrimSpace(target.EyeColor) == "" && strings.TrimSpace(src.EyeColor) != "" {
			target.EyeColor = src.EyeColor
		}
		if strings.TrimSpace(target.HairColor) == "" && strings.TrimSpace(src.HairColor) != "" {
			target.HairColor = src.HairColor
		}
		if target.Height == 0 && src.Height > 0 {
			target.Height = src.Height
		}
		if target.Weight == 0 && src.Weight > 0 {
			target.Weight = src.Weight
		}
		if strings.TrimSpace(target.CupSize) == "" && strings.TrimSpace(src.CupSize) != "" {
			target.CupSize = src.CupSize
		}
		if target.BandSize == 0 && src.BandSize > 0 {
			target.BandSize = src.BandSize
		}
		if target.WaistSize == 0 && src.WaistSize > 0 {
			target.WaistSize = src.WaistSize
		}
		if target.HipSize == 0 && src.HipSize > 0 {
			target.HipSize = src.HipSize
		}
		if strings.TrimSpace(target.BreastType) == "" && strings.TrimSpace(src.BreastType) != "" {
			target.BreastType = src.BreastType
		}
		if target.StartYear == 0 && src.StartYear > 0 {
			target.StartYear = src.StartYear
		}
		if target.EndYear == 0 && src.EndYear > 0 {
			target.EndYear = src.EndYear
		}
		if strings.TrimSpace(target.Gender) == "" && strings.TrimSpace(src.Gender) != "" {
			target.Gender = src.Gender
		}
		if strings.TrimSpace(target.Biography) == "" && strings.TrimSpace(src.Biography) != "" {
			target.Biography = src.Biography
		}
		if target.StarRating <= 0 && src.StarRating > 0 {
			target.StarRating = src.StarRating
		}
		if target.RatingFace <= 0 && src.RatingFace > 0 {
			target.RatingFace = src.RatingFace
		}
		if target.RatingStyle <= 0 && src.RatingStyle > 0 {
			target.RatingStyle = src.RatingStyle
		}
		if target.RatingBust <= 0 && src.RatingBust > 0 {
			target.RatingBust = src.RatingBust
		}
		if target.RatingVibe <= 0 && src.RatingVibe > 0 {
			target.RatingVibe = src.RatingVibe
		}
		if target.RatingPreference <= 0 && src.RatingPreference > 0 {
			target.RatingPreference = src.RatingPreference
		}
		if target.RatingErotic <= 0 && src.RatingErotic > 0 {
			target.RatingErotic = src.RatingErotic
		}

		// 4. Clean up AKA relations, action logs, and delete source actor
		tx.Exec("DELETE FROM actor_akas WHERE actor_id = ?", src.ID)
		tx.Where("aka_actor_id = ?", src.ID).Delete(&models.Aka{})
		tx.Where("actor_id = ?", src.ID).Delete(&models.ActionActor{})
		if err := tx.Where("id = ?", src.ID).Delete(&models.Actor{}).Error; err != nil {
			tx.Rollback()
			resp.WriteErrorString(http.StatusInternalServerError, "failed to delete source actor: "+err.Error())
			return
		}
	}

	if err := tx.Save(&target).Error; err != nil {
		tx.Rollback()
		resp.WriteErrorString(http.StatusInternalServerError, "failed to save target actor: "+err.Error())
		return
	}

	if err := tx.Commit().Error; err != nil {
		resp.WriteErrorString(http.StatusInternalServerError, "failed to commit merge transaction: "+err.Error())
		return
	}

	for _, src := range sources {
		if src.ID != target.ID {
			RemoveRecentCollectionActorID(src.ID)
		}
	}

	target.CountActorTags()
	_ = target.GetIfExistByPKWithSceneAvg(target.ID)

	resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
		"actor":         target,
		"merged_count":  len(mergedNames),
		"merged_names":  mergedNames,
		"moved_scenes":  movedScenes,
	})
}

func (i ActorResource) getUnassignedScenes(req *restful.Request, resp *restful.Response) {
	db, _ := models.GetDB()
	defer db.Close()

	page := 1
	if p, err := strconv.Atoi(req.QueryParameter("page")); err == nil && p > 0 {
		page = p
	}
	limit := 20
	if l, err := strconv.Atoi(req.QueryParameter("limit")); err == nil && l > 0 && l <= 100 {
		limit = l
	}

	whereClause := "is_available = ? AND is_hidden = ? AND (title != '' OR scene_id != '') AND NOT EXISTS (SELECT 1 FROM scene_cast sc WHERE sc.scene_id = scenes.id) AND EXISTS (SELECT 1 FROM files f WHERE f.scene_id = scenes.id AND f.type = 'video')"

	var total int
	if err := db.Model(&models.Scene{}).Where(whereClause, true, false).Count(&total).Error; err != nil {
		resp.WriteErrorString(http.StatusInternalServerError, "failed to count unassigned scenes: "+err.Error())
		return
	}

	var scenes []models.Scene
	err := db.
		Preload("Tags").
		Preload("Cast").
		Preload("Files").
		Preload("History").
		Preload("Cuepoints").
		Where(whereClause, true, false).
		Order("added_date DESC, release_date DESC, id DESC").
		Offset((page - 1) * limit).
		Limit(limit).
		Find(&scenes).Error
	if err != nil {
		resp.WriteErrorString(http.StatusInternalServerError, "failed to load unassigned scenes: "+err.Error())
		return
	}

	resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
		"total":  total,
		"page":   page,
		"limit":  limit,
		"count":  len(scenes),
		"scenes": scenes,
	})
}

type RandomActorGalleryItem struct {
	Actor    models.Actor `json:"actor"`
	ImageURL string       `json:"image_url"`
}

func (i ActorResource) getRandomActorGallery(req *restful.Request, resp *restful.Response) {
	db, _ := models.GetDB()
	defer db.Close()

	limit := 60
	if raw := req.QueryParameter("limit"); raw != "" {
		if l, err := strconv.Atoi(raw); err == nil {
			if l <= 0 {
				limit = 0 // 0 means all eligible actors
			} else if l > 500 {
				limit = 500
			} else {
				limit = l
			}
		}
	}

	var actors []models.Actor
	err := db.
		Preload("Scenes").
		Where("(image_url != '' OR face_image_url != '' OR (image_arr != '' AND image_arr != '[]')) AND name NOT LIKE 'aka:%'").
		Find(&actors).Error
	if err != nil {
		resp.WriteErrorString(http.StatusInternalServerError, "failed to load actors for random gallery: "+err.Error())
		return
	}

	rng := rand.New(rand.NewSource(time.Now().UnixNano()))
	candidates := make([]RandomActorGalleryItem, 0, len(actors))

	for _, actor := range actors {
		seen := make(map[string]bool)
		pool := make([]string, 0, 8)
		push := func(u string) {
			u = strings.TrimSpace(u)
			if u == "" || seen[u] {
				return
			}
			seen[u] = true
			pool = append(pool, u)
		}

		if actor.ImageArr != "" {
			var arr []string
			if err := json.Unmarshal([]byte(actor.ImageArr), &arr); err == nil {
				for _, u := range arr {
					push(u)
				}
			}
		}
		push(actor.ImageUrl)
		push(actor.FaceImageUrl)

		if len(pool) == 0 {
			continue
		}
		chosen := pool[rng.Intn(len(pool))]
		candidates = append(candidates, RandomActorGalleryItem{
			Actor:    actor,
			ImageURL: chosen,
		})
	}

	total := len(candidates)
	rng.Shuffle(total, func(i, j int) {
		candidates[i], candidates[j] = candidates[j], candidates[i]
	})

	if limit > 0 && limit < len(candidates) {
		candidates = candidates[:limit]
	}

	resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
		"total": total,
		"count": len(candidates),
		"items": candidates,
	})
}
// func (i ActorResource) searchActorImage(req *restful.Request, resp *restful.Response) {
// 	var r RequestSearchActorImage
// 	err := req.ReadEntity(&r)
// 	if err != nil {
// 		log.Error(err)
// 		return
// 	}

// 	if r.ActorID == 0 {
// 		return
// 	}

// 	db, _ := models.GetDB()
// 	defer db.Close()

// 	var actor models.Actor
// 	err = actor.GetIfExistByPKWithSceneAvg(r.ActorID)
// 	if err != nil {
// 		log.Error(err)
// 		return
// 	}

// 	var imageURLs []string
	
// 	if r.Site == "g" {
// 		imageURLs, err = getImageURLsFromGoogleImage("(\"" + actor.Name + "\") " + r.Keyword)
// 	} else {
// 		imageURLs, err = getImageURLs("(\"" + actor.Name + "\") " + r.Keyword)
// 	}
	
// 	if err != nil {
// 		fmt.Println("Error:", err)
// 		return
// 	}
	
// 	if len(imageURLs) == 0 || r.ActorID == 0 {
// 		return
// 	}

// 	actor.ImageUrl = r.Url
// 	for _, imageURL := range imageURLs {
// 		actor.AddToImageArray(imageURL)
// 	}
// 	actor.Save()

// 	// aa := models.ActionActor{ActorID: actor.ID, ActionType: "setimage", Source: "edit_actor", ChangedColumn: "image_url", NewValue: actor.ImageUrl}
// 	aa := models.ActionActor{ActorID: actor.ID, ActionType: "setimage", Source: "edit_actor", ChangedColumn: "image_arr", NewValue: actor.ImageArr}
// 	aa.Save()
// 	resp.WriteHeaderAndEntity(http.StatusOK, actor)
// }

// // URLから指定されたクエリパラメータを削除する関数
// func removeQueryParams(u string, paramsToRemove ...string) (string, error) {
// 	parsedURL, err := url.Parse(u)
// 	if err != nil {
// 		return "", err
// 	}

// 	query := parsedURL.Query()
// 	for _, param := range paramsToRemove {
// 		query.Del(param)
// 	}

// 	// クエリパラメータを削除したURLを再構築
// 	parsedURL.RawQuery = query.Encode()
// 	return parsedURL.String(), nil
// }

// // 指定された文字列とURLの先頭部分が一致するかどうかを確認する関数
// func isURLStartingWith(s, prefix string) bool {
// 	// URLをパース
// 	u, err := url.Parse(s)
// 	if err != nil {
// 		return false // URLの解析に失敗した場合は一致しないとみなす
// 	}

// 	// スキーム部分を取得し、指定された文字列と一致するかどうかを確認
// 	scheme := strings.ToLower(u.Scheme)
// 	return strings.HasPrefix(scheme, strings.ToLower(prefix))
// }

// func getImageURLsFromGoogleImage(query string) ([]string, error) {
// 	var imageURLs []string
// 	searchURL := fmt.Sprintf("https://www.google.com/search?q=%s&as_epq=&as_oq=&as_eq=&imgar=t|xt&imgcolor=&imgtype=photo&cr=&as_sitesearch=&as_filetype=&tbs=&udm=2", url.QueryEscape(query))
// 	fmt.Println("searchURL:", searchURL)
// 	c := colly.NewCollector()
// 	c.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99 Safari/537.36"
// 	c.OnHTML("script", func(e *colly.HTMLElement) {
// 		// スクリプトコードを取得
// 		scriptContent := e.Text
// 		re := regexp.MustCompile(`var m=({[^;]*})`)
// 		matches := re.FindStringSubmatch(scriptContent)
	
// 		if len(matches) >= 2 {
// 			// 変数mの値を取得
// 			mValue := matches[1]
	
// 			// fmt.Println("mValue:", mValue)
// 			// JSON形式の文字列をパースしてオブジェクトに変換
// 			var mObj map[string]interface{}
// 			if err := json.Unmarshal([]byte(mValue), &mObj); err != nil {
// 				fmt.Println("JSONの解析中にエラーが発生しました:", err)
// 				return
// 			}
	
// 			// 変数mの値を出力
// 			// fmt.Println("変数mの値:")
// 			for _, value := range mObj {
// 				// fmt.Printf("%s: %v\n", key, value)
// 				if array, isArray := value.([]interface{}); isArray {
// 					if len(array) >= 2 {
// 						if secondArray, isSecondArray := array[1].([]interface{}); isSecondArray {
// 							if len(secondArray) >= 4 {
// 								if thirdArray, isThirdArray := secondArray[3].([]interface{}); isThirdArray {
// 									if len(thirdArray) >= 3 {
// 										imageURL := thirdArray[0].(string)
// 										if imageURL != "" {
// 											imageURLs = append(imageURLs, imageURL)
// 										}
// 									}
// 								}
// 							}
// 						}
// 					}
// 				}
// 			}
// 		}
// 	})

// 	c.OnError(func(r *colly.Response, err error) {
// 		fmt.Println("Request URL:", r.Request.URL, "failed with response:", r, "\nError:", err)
// 	})
// 	if err := c.Visit(searchURL); err != nil {
// 		return nil, err
// 	}
// 	return imageURLs, nil
// }


// func getImageURLs(query string) ([]string, error) {
// 	var imageURLs []string
// 	// var modifyImages []string
// 	var cookies []*http.Cookie

// 	c0 := colly.NewCollector()
// 	c0.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99 Safari/537.36"
// 	c0.OnResponse(func(r *colly.Response) {
// 		// Access the cookies
// 		cookies = c0.Cookies(r.Request.URL.String())
// 		for _, cookie := range cookies {
// 			// log.Println("Cookie:", cookie.Name, "Value:", cookie.Value)
// 			if cookie.Name == "SRCHHPGUSR" {
// 				cookie.Value = cookie.Value + "&ADLT=OFF"
// 			}
// 		}
// 	})

// 	if err := c0.Visit("https://www.bing.com/"); err != nil {
// 		return nil, err
// 	}

// 	// Bing画像検索のURL
// 	searchURL := fmt.Sprintf("https://www.bing.com/images/search?q=%s&qft=+filterui:aspect-tall", url.QueryEscape(query))

// 	fmt.Println("searchURL:", searchURL)
// 	// Collyのインスタンスを作成
// 	c := colly.NewCollector()
// 	// ユーザーエージェントを設定
// 	c.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99 Safari/537.36"

// 	c.OnRequest(func(r *colly.Request) {
// 		c.SetCookies("http://www.bing.com", cookies)
// 	})
// 	c.OnHTML("div.imgpt > a.iusc", func(e *colly.HTMLElement) {
// 		// ページから href を取得
// 		href := e.Attr("href")
// 		fmt.Println("Found href:", href)
// 		fmt.Println("Image src :", getCollectImageUrl(href))
// 		imageURL := getCollectImageUrl(href)
// 		if imageURL != "" {
// 			imageURLs = append(imageURLs, imageURL)
// 		}
// 	})
// 	c.OnError(func(r *colly.Response, err error) {
// 		fmt.Println("Request URL:", r.Request.URL, "failed with response:", r, "\nError:", err)
// 	})
// 	if err := c.Visit(searchURL); err != nil {
// 		return nil, err
// 	}
// 	return imageURLs, nil
// }

// func getCollectImageUrl(str string) string {
// 	re := regexp.MustCompile(`/images/search\?.*?mediaurl=(.*\.jpg)|/images/search\?.*?mediaurl=(.*\.png)|/images/search\?.*?mediaurl=([^&]+)`)
//     match := re.FindStringSubmatch(str)
// 	if len(match) > 1 {
// 		decodedURL, err := url.QueryUnescape(match[1])
// 		if err != nil {
// 			return ""
// 		}

// 		fmt.Println("decodedURL:", decodedURL)
// 		return decodedURL
// 	} else {
// 		return ""
// 	}
// }


