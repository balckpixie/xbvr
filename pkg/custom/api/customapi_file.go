package api

import (
	"fmt"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"

	restfulspec "github.com/emicklei/go-restful-openapi/v2"
	"github.com/emicklei/go-restful/v3"
	"github.com/xbapps/xbvr/pkg/models"

	customcommon "github.com/xbapps/xbvr/pkg/custom/common"
)

type RequestRenameFile struct {
	FileID      uint   `json:"file_id"`
	NewFilename string `json:"filename"`
}

type RequestResetFilename struct {
	FileID  uint   `json:"file_id"`
	SceneID string `json:"scene_id"`
}

type RequestResetProjection struct {
	FileID      uint   `json:"file_id"`
	Projection string `json:"projection"`
}

type FilesResource struct{}

func (i FilesResource) WebService() *restful.WebService {
	tags := []string{"CustomFiles"}

	ws := new(restful.WebService)

	ws.Path("/api_custom/files").
		Consumes(restful.MIME_JSON).
		Produces(restful.MIME_JSON)

	ws.Route(ws.POST("/rename").To(i.renameFile).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.POST("/resetname").To(i.resetFilename).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.POST("/resetprojection").To(i.resetProjection).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.GET("/duplicates").To(i.detectDuplicateFiles).
		Metadata(restfulspec.KeyOpenAPITags, tags))
	return ws
}

func (i FilesResource) resetFilename(req *restful.Request, resp *restful.Response) {
	db, _ := models.GetDB()
	defer db.Close()

	var r RequestResetFilename
	err := req.ReadEntity(&r)
	if err != nil {
		log.Error(err)
		return
	}

	// Assign Scene to File
	var scene models.Scene
	err = scene.GetIfExist(r.SceneID)
	if err != nil {
		log.Error(err)
		return
	}

	var f models.File
	err = db.Preload("Volume").Where(&models.File{ID: r.FileID}).First(&f).Error
	if err == nil {
		f.SceneID = scene.ID
		f.Save()
	}

	//---------------
	scene = customcommon.RenameFileBySceneID(scene, f)
	resp.WriteHeaderAndEntity(http.StatusOK, scene)
}

func (i FilesResource) renameFile(req *restful.Request, resp *restful.Response) {
	var r RequestRenameFile
	err := req.ReadEntity(&r)
	if err != nil {
		log.Error(err)
		return
	}
	scene := customcommon.RenameFileByFileId(uint(r.FileID), "", r.NewFilename)
	resp.WriteHeaderAndEntity(http.StatusOK, scene)
}

func (i FilesResource) resetProjection(req *restful.Request, resp *restful.Response) {
	var r RequestResetProjection
	err := req.ReadEntity(&r)
	if err != nil {
		log.Error(err)
		return
	}
	scene := customcommon.ResetProjection(uint(r.FileID), r.Projection)
	resp.WriteHeaderAndEntity(http.StatusOK, scene)
}

type DuplicateFileItem struct {
	ID              uint      `json:"id"`
	Filename        string    `json:"filename"`
	Path            string    `json:"path"`
	Type            string    `json:"type"`
	Size            int64     `json:"size"`
	CreatedTime     time.Time `json:"created_time"`
	SceneID         uint      `json:"scene_id"`
	SceneCode       string    `json:"scene_code"`
	SceneTitle      string    `json:"scene_title"`
	VideoWidth      int       `json:"video_width"`
	VideoHeight     int       `json:"video_height"`
	VideoBitRate    int       `json:"video_bitrate"`
	Duration        float64   `json:"duration"`
	VideoAvgFPSVal  float64   `json:"video_avgfps_val"`
	SuggestedAction string    `json:"suggested_action"` // "keep" | "delete"
	SuggestReason   string    `json:"suggest_reason"`
}

type DuplicateFileGroup struct {
	GroupID          int                 `json:"group_id"`
	Reason           string              `json:"reason"`
	Confidence       string              `json:"confidence"` // "high" | "medium"
	ReclaimableBytes int64               `json:"reclaimable_bytes"`
	Files            []DuplicateFileItem `json:"files"`
}

type ResponseDuplicateFiles struct {
	TotalScanned     int                  `json:"total_scanned"`
	GroupCount       int                  `json:"group_count"`
	DuplicateCount   int                  `json:"duplicate_count"`
	ReclaimableBytes int64                `json:"reclaimable_bytes"`
	Groups           []DuplicateFileGroup `json:"groups"`
}

var (
	reDupDVDID   = regexp.MustCompile(`(?i)([a-z]{2,8})-?(\d{2,6})`)
	reDupCopySuf = regexp.MustCompile(`(?i)(\(\d+\)|_copy| - copy)\.[^.]+$`)
)

func extractNormalizedDVDKey(filename string) string {
	m := reDupDVDID.FindStringSubmatch(filename)
	if len(m) < 3 {
		return ""
	}
	prefix := strings.ToUpper(m[1])
	num := m[2]
	if len(num) >= 4 && strings.HasPrefix(num, "0") {
		num = strings.TrimLeft(num, "0")
	}
	for len(num) < 3 {
		num = "0" + num
	}
	part := customcommon.GetSceneNo(models.File{Filename: filename})
	if part != "" {
		return fmt.Sprintf("%s-%s#%s", prefix, num, strings.ToUpper(part))
	}
	return fmt.Sprintf("%s-%s", prefix, num)
}

func sizeDiffRatio(a, b int64) float64 {
	if a <= 0 || b <= 0 {
		return 1.0
	}
	maxVal := a
	if b > maxVal {
		maxVal = b
	}
	diff := a - b
	if diff < 0 {
		diff = -diff
	}
	return float64(diff) / float64(maxVal)
}

func durationsClose(a, b float64, maxSec float64, maxRatio float64) bool {
	if a <= 0 || b <= 0 {
		return false
	}
	diff := math.Abs(a - b)
	if diff <= maxSec {
		return true
	}
	maxVal := math.Max(a, b)
	return diff/maxVal <= maxRatio
}

type dupUF struct {
	parent []int
	reason []string
	conf   []string
}

func newDupUF(n int) *dupUF {
	p := make([]int, n)
	for i := range p {
		p[i] = i
	}
	return &dupUF{
		parent: p,
		reason: make([]string, n),
		conf:   make([]string, n),
	}
}

func (u *dupUF) find(x int) int {
	for u.parent[x] != x {
		u.parent[x] = u.parent[u.parent[x]]
		x = u.parent[x]
	}
	return x
}

func (u *dupUF) union(a, b int, reason, conf string) {
	ra, rb := u.find(a), u.find(b)
	if ra == rb {
		if conf == "high" && u.conf[ra] != "high" {
			u.conf[ra] = "high"
			u.reason[ra] = reason
		}
		return
	}
	u.parent[rb] = ra
	if u.conf[ra] == "high" {
		// keep existing high-confidence reason
	} else if conf == "high" || u.conf[rb] == "high" {
		u.conf[ra] = "high"
		if conf == "high" {
			u.reason[ra] = reason
		} else {
			u.reason[ra] = u.reason[rb]
		}
	} else {
		u.conf[ra] = conf
		if u.reason[ra] == "" {
			u.reason[ra] = reason
		}
	}
}

func isBetterKeepCandidate(a, b DuplicateFileItem) bool {
	// 1. Prefer matched file over unmatched
	aMatched := a.SceneID > 0
	bMatched := b.SceneID > 0
	if aMatched != bMatched {
		return aMatched
	}
	// 2. Prefer higher resolution
	aPixels := int64(a.VideoWidth) * int64(a.VideoHeight)
	bPixels := int64(b.VideoWidth) * int64(b.VideoHeight)
	if aPixels != bPixels {
		return aPixels > bPixels
	}
	// 3. Prefer higher bitrate
	if a.VideoBitRate != b.VideoBitRate {
		return a.VideoBitRate > b.VideoBitRate
	}
	// 4. Prefer larger file size
	if a.Size != b.Size {
		return a.Size > b.Size
	}
	// 5. Prefer filename without copy suffix like (2)
	aCopy := reDupCopySuf.MatchString(a.Filename)
	bCopy := reDupCopySuf.MatchString(b.Filename)
	if aCopy != bCopy {
		return !aCopy
	}
	// 6. Prefer older created_time (original), then lower ID
	if !a.CreatedTime.Equal(b.CreatedTime) {
		return a.CreatedTime.Before(b.CreatedTime)
	}
	return a.ID < b.ID
}

func buildDeleteReason(keep, del DuplicateFileItem) string {
	if keep.SceneID > 0 && del.SceneID == 0 {
		return "削除推奨（未マッチ）"
	}
	keepPixels := int64(keep.VideoWidth) * int64(keep.VideoHeight)
	delPixels := int64(del.VideoWidth) * int64(del.VideoHeight)
	if keepPixels > delPixels && delPixels > 0 {
		return fmt.Sprintf("削除推奨（低解像度 %dx%d）", del.VideoWidth, del.VideoHeight)
	}
	if keep.VideoBitRate > del.VideoBitRate && del.VideoBitRate > 0 {
		return "削除推奨（低ビットレート）"
	}
	if keep.Size > del.Size {
		return "削除推奨（小サイズ版）"
	}
	if reDupCopySuf.MatchString(del.Filename) {
		return "削除推奨（重複コピー名）"
	}
	return "削除推奨（重複ファイル）"
}

func isDifferentMatchedScene(a, b DuplicateFileItem) bool {
	return a.SceneID > 0 && b.SceneID > 0 && a.SceneID != b.SceneID
}

func hasDifferentExplicitPart(nameA, nameB string) bool {
	partA := strings.ToUpper(customcommon.GetSceneNo(models.File{Filename: nameA}))
	partB := strings.ToUpper(customcommon.GetSceneNo(models.File{Filename: nameB}))
	return partA != "" && partB != "" && partA != partB
}

func detectDuplicateFileGroups(items []DuplicateFileItem) ResponseDuplicateFiles {
	n := len(items)
	if n < 2 {
		return ResponseDuplicateFiles{
			TotalScanned: n,
			Groups:       []DuplicateFileGroup{},
		}
	}

	uf := newDupUF(n)

	// 1. Exact file size match (same scene or at least one unmatched, and duration compatible if both known)
	bySize := make(map[int64][]int, n)
	for i, it := range items {
		if it.Size > 0 {
			bySize[it.Size] = append(bySize[it.Size], i)
		}
	}
	for _, idxs := range bySize {
		if len(idxs) < 2 {
			continue
		}
		for i := 0; i < len(idxs); i++ {
			for j := i + 1; j < len(idxs); j++ {
				a, b := items[idxs[i]], items[idxs[j]]
				if isDifferentMatchedScene(a, b) {
					continue
				}
				if a.Duration > 0 && b.Duration > 0 && !durationsClose(a.Duration, b.Duration, 3.0, 0.02) {
					continue
				}
				uf.union(idxs[i], idxs[j], "ファイルサイズ完全一致", "high")
			}
		}
	}

	// 2. Identical filename (different directories) with similar size (<= 5%) or close duration
	byName := make(map[string][]int, n)
	for i, it := range items {
		key := strings.ToLower(strings.TrimSpace(it.Filename))
		if key != "" {
			byName[key] = append(byName[key], i)
		}
	}
	for _, idxs := range byName {
		if len(idxs) < 2 {
			continue
		}
		for i := 0; i < len(idxs); i++ {
			for j := i + 1; j < len(idxs); j++ {
				a, b := items[idxs[i]], items[idxs[j]]
				if isDifferentMatchedScene(a, b) {
					continue
				}
				if sizeDiffRatio(a.Size, b.Size) <= 0.05 || (a.Duration > 0 && b.Duration > 0 && durationsClose(a.Duration, b.Duration, 3.0, 0.02)) {
					uf.union(idxs[i], idxs[j], "同名ファイル重複", "high")
				}
			}
		}
	}

	// 3. Same matched scene_id with very close duration (avoids grouping Part A & Part B,
	//    and avoids bridging distinct same-resolution videos of different sizes like KAVR-527 part 1 & part 2)
	byScene := make(map[uint][]int)
	for i, it := range items {
		if it.SceneID > 0 {
			byScene[it.SceneID] = append(byScene[it.SceneID], i)
		}
	}
	for _, idxs := range byScene {
		if len(idxs) < 2 {
			continue
		}
		for i := 0; i < len(idxs); i++ {
			for j := i + 1; j < len(idxs); j++ {
				a, b := items[idxs[i]], items[idxs[j]]
				if hasDifferentExplicitPart(a.Filename, b.Filename) {
					continue
				}
				sameResolution := a.VideoWidth > 0 && a.VideoHeight > 0 && a.VideoWidth == b.VideoWidth && a.VideoHeight == b.VideoHeight
				if sameResolution && sizeDiffRatio(a.Size, b.Size) > 0.02 {
					continue
				}
				if durationsClose(a.Duration, b.Duration, 3.0, 0.005) {
					uf.union(idxs[i], idxs[j], "同一シーン・再生時間一致", "high")
				}
			}
		}
	}

	// 4. Same DVD-ID (+ part) with close duration (e.g. 4K vs 8K or unrenamed duplicate)
	byCode := make(map[string][]int)
	for i, it := range items {
		code := extractNormalizedDVDKey(it.Filename)
		if code != "" {
			byCode[code] = append(byCode[code], i)
		}
	}
	for _, idxs := range byCode {
		if len(idxs) < 2 {
			continue
		}
		for i := 0; i < len(idxs); i++ {
			for j := i + 1; j < len(idxs); j++ {
				a, b := items[idxs[i]], items[idxs[j]]
				if isDifferentMatchedScene(a, b) {
					continue
				}
				sameResolution := a.VideoWidth > 0 && a.VideoHeight > 0 && a.VideoWidth == b.VideoWidth && a.VideoHeight == b.VideoHeight
				if sameResolution && sizeDiffRatio(a.Size, b.Size) > 0.02 {
					continue
				}
				if a.Duration > 0 && b.Duration > 0 {
					if durationsClose(a.Duration, b.Duration, 5.0, 0.03) {
						uf.union(idxs[i], idxs[j], "同一品番・画質違い/重複", "medium")
					}
				} else if sizeDiffRatio(a.Size, b.Size) <= 0.05 {
					uf.union(idxs[i], idxs[j], "同一品番・サイズ近似", "medium")
				}
			}
		}
	}

	// Collect connected components with >= 2 files
	compMap := make(map[int][]int)
	for i := 0; i < n; i++ {
		r := uf.find(i)
		compMap[r] = append(compMap[r], i)
	}

	groups := make([]DuplicateFileGroup, 0)
	totalDupFiles := 0
	var totalReclaimable int64 = 0

	for root, idxs := range compMap {
		if len(idxs) < 2 {
			continue
		}
		groupFiles := make([]DuplicateFileItem, len(idxs))
		for k, idx := range idxs {
			groupFiles[k] = items[idx]
		}
		// Sort so the best file to keep comes first
		sort.Slice(groupFiles, func(i, j int) bool {
			return isBetterKeepCandidate(groupFiles[i], groupFiles[j])
		})

		keep := groupFiles[0]
		keepReason := "残す推奨"
		if keep.SceneID > 0 {
			keepReason = "残す推奨（マッチ済・優先）"
		} else if keep.VideoWidth > 0 && keep.VideoHeight > 0 {
			keepReason = fmt.Sprintf("残す推奨（最高画質 %dx%d）", keep.VideoWidth, keep.VideoHeight)
		}
		groupFiles[0].SuggestedAction = "keep"
		groupFiles[0].SuggestReason = keepReason

		var groupReclaim int64 = 0
		for k := 1; k < len(groupFiles); k++ {
			groupFiles[k].SuggestedAction = "delete"
			groupFiles[k].SuggestReason = buildDeleteReason(keep, groupFiles[k])
			groupReclaim += groupFiles[k].Size
		}

		reason := uf.reason[root]
		if reason == "" {
			reason = "類似ファイル重複"
		}
		// Ensure "ファイルサイズ完全一致" label is only shown when every file in the group truly has the exact same size
		if reason == "ファイルサイズ完全一致" {
			allSameSize := true
			baseSize := groupFiles[0].Size
			for k := 1; k < len(groupFiles); k++ {
				if groupFiles[k].Size != baseSize {
					allSameSize = false
					break
				}
			}
			if !allSameSize {
				reason = "同一シーン・重複候補"
			}
		}
		conf := uf.conf[root]
		if conf == "" {
			conf = "medium"
		}

		groups = append(groups, DuplicateFileGroup{
			Reason:           reason,
			Confidence:       conf,
			ReclaimableBytes: groupReclaim,
			Files:            groupFiles,
		})
		totalDupFiles += len(groupFiles)
		totalReclaimable += groupReclaim
	}

	// Sort groups: high confidence first, then larger reclaimable bytes
	sort.Slice(groups, func(i, j int) bool {
		if groups[i].Confidence != groups[j].Confidence {
			return groups[i].Confidence == "high"
		}
		return groups[i].ReclaimableBytes > groups[j].ReclaimableBytes
	})
	for i := range groups {
		groups[i].GroupID = i + 1
	}

	return ResponseDuplicateFiles{
		TotalScanned:     n,
		GroupCount:       len(groups),
		DuplicateCount:   totalDupFiles,
		ReclaimableBytes: totalReclaimable,
		Groups:           groups,
	}
}

func (i FilesResource) detectDuplicateFiles(req *restful.Request, resp *restful.Response) {
	db, _ := models.GetDB()
	defer db.Close()

	includeNonVideo := strings.EqualFold(strings.TrimSpace(req.QueryParameter("includeNonVideo")), "true")

	type fileRow struct {
		ID             uint      `gorm:"column:id"`
		Filename       string    `gorm:"column:filename"`
		Path           string    `gorm:"column:path"`
		Type           string    `gorm:"column:type"`
		Size           int64     `gorm:"column:size"`
		CreatedTime    time.Time `gorm:"column:created_time"`
		SceneID        uint      `gorm:"column:scene_id"`
		SceneCode      string    `gorm:"column:scene_code"`
		SceneTitle     string    `gorm:"column:scene_title"`
		VideoWidth     int       `gorm:"column:video_width"`
		VideoHeight    int       `gorm:"column:video_height"`
		VideoBitRate   int       `gorm:"column:video_bit_rate"`
		Duration       float64   `gorm:"column:video_duration"`
		VideoAvgFPSVal float64   `gorm:"column:video_avg_frame_rate_val"`
	}

	tx := db.Table("files").
		Select(`
			files.id,
			files.filename,
			files.path,
			files.type,
			files.size,
			files.created_time,
			files.scene_id,
			IFNULL(scenes.scene_id, '') AS scene_code,
			IFNULL(scenes.title, '') AS scene_title,
			files.video_width,
			files.video_height,
			files.video_bit_rate,
			files.video_duration,
			files.video_avg_frame_rate_val
		`).
		Joins("LEFT JOIN scenes ON scenes.id = files.scene_id")

	if !includeNonVideo {
		tx = tx.Where("files.type = ?", "video")
	}

	var rows []fileRow
	tx.Scan(&rows)

	items := make([]DuplicateFileItem, len(rows))
	for idx, r := range rows {
		items[idx] = DuplicateFileItem{
			ID:             r.ID,
			Filename:       r.Filename,
			Path:           r.Path,
			Type:           r.Type,
			Size:           r.Size,
			CreatedTime:    r.CreatedTime,
			SceneID:        r.SceneID,
			SceneCode:      r.SceneCode,
			SceneTitle:     r.SceneTitle,
			VideoWidth:     r.VideoWidth,
			VideoHeight:    r.VideoHeight,
			VideoBitRate:   r.VideoBitRate,
			Duration:       r.Duration,
			VideoAvgFPSVal: r.VideoAvgFPSVal,
		}
	}

	out := detectDuplicateFileGroups(items)
	resp.WriteHeaderAndEntity(http.StatusOK, out)
}
