package tasks

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/draw"
	"image/jpeg"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/xbapps/xbvr/pkg/common"
	"github.com/xbapps/xbvr/pkg/config"
	"github.com/xbapps/xbvr/pkg/ffprobe"
	"github.com/xbapps/xbvr/pkg/models"

	"github.com/xbapps/xbvr/pkg/tasks"

	shared "github.com/xbapps/xbvr/pkg/custom/shared"
)

// ThumbnailJobResult はキュー経由で実行された単一ファイルサムネイル生成の結果を表します。
type ThumbnailJobResult struct {
	Scene models.Scene
	Err   error
}

type thumbnailJob struct {
	fileID  uint
	waiters []chan ThumbnailJobResult
}

var (
	ffmpegExecMu          sync.Mutex
	thumbnailQueueMu      sync.Mutex
	thumbnailQueueCond    = sync.NewCond(&thumbnailQueueMu)
	thumbnailQueue        []*thumbnailJob
	thumbnailInFlight     = make(map[uint]*thumbnailJob)
	thumbnailWorkerOnce   sync.Once
)

func startThumbnailWorker() {
	thumbnailWorkerOnce.Do(func() {
		go func() {
			for {
				thumbnailQueueMu.Lock()
				for len(thumbnailQueue) == 0 {
					thumbnailQueueCond.Wait()
				}
				job := thumbnailQueue[0]
				thumbnailQueue = thumbnailQueue[1:]
				thumbnailQueueMu.Unlock()

				res := executeThumbnailJob(job.fileID)

				thumbnailQueueMu.Lock()
				delete(thumbnailInFlight, job.fileID)
				waiters := job.waiters
				thumbnailQueueMu.Unlock()

				for _, ch := range waiters {
					ch <- res
					close(ch)
				}
			}
		}()
	})
}

func executeThumbnailJob(fileID uint) ThumbnailJobResult {
	var file models.File
	db, _ := models.GetDB()
	defer db.Close()

	if err := db.Preload("Volume").Where(&models.File{ID: fileID}).First(&file).Error; err != nil || file.ID == 0 {
		return ThumbnailJobResult{Err: fmt.Errorf("file %d not found", fileID)}
	}
	if err := GenerateThumbnailForFile(&file); err != nil {
		return ThumbnailJobResult{Err: err}
	}

	var scene models.Scene
	if file.SceneID != 0 {
		scene.GetIfExistByPK(file.SceneID)
	}
	return ThumbnailJobResult{Scene: scene}
}

// EnqueueThumbnailFile は指定ファイルのサムネイル生成を単一ワーカーキューに登録し、完了通知チャネルを返します。
func EnqueueThumbnailFile(fileID uint) <-chan ThumbnailJobResult {
	startThumbnailWorker()
	ch := make(chan ThumbnailJobResult, 1)

	thumbnailQueueMu.Lock()
	if existing, ok := thumbnailInFlight[fileID]; ok {
		existing.waiters = append(existing.waiters, ch)
		thumbnailQueueMu.Unlock()
		return ch
	}
	job := &thumbnailJob{
		fileID:  fileID,
		waiters: []chan ThumbnailJobResult{ch},
	}
	thumbnailInFlight[fileID] = job
	thumbnailQueue = append(thumbnailQueue, job)
	thumbnailQueueCond.Signal()
	thumbnailQueueMu.Unlock()

	return ch
}

func GenerateThumnbnails(endTime *time.Time) {
	if !models.CheckLock("thumnbnails") {
		models.CreateLock("thumnbnails")
		defer models.RemoveLock("thumnbnails")
		log.Infof("Generating thumnbnails")
		db, _ := models.GetDB()
		defer db.Close()

		var files []models.File
		db.Model(&models.File{}).Where("type = ?", "video").Where("scene_id != ?", 0).Where("has_thumbnail = ?", false).Order("created_time desc").Find(&files)
		for _, file := range files {

			if endTime != nil && time.Now().After(*endTime) {
				return
			}
			if shouldSkipFailedThumbnail(&file) {
				continue
			}
			log.Infof("Thumbnail Checking %v", file.ID)
			if err := GenerateThumbnailForFile(&file); err != nil {
				log.Warn(err)
				markThumbnailFailed(&file, err)
			}
		}
	}
	log.Infof("Thumnbnails generate task finishd")
}

func shouldSkipFailedThumbnail(file *models.File) bool {
	if file == nil || strings.TrimSpace(file.ThumbnailParameters) == "" {
		return false
	}
	var meta struct {
		Failed     bool  `json:"failed"`
		FailedSize int64 `json:"failedSize"`
	}
	if err := json.Unmarshal([]byte(file.ThumbnailParameters), &meta); err != nil {
		return false
	}
	if !meta.Failed {
		return false
	}
	// ファイルサイズが変化していなければ（同一破損ファイル）自動バッチでは再試行しない
	if meta.FailedSize == 0 || meta.FailedSize == file.Size {
		return true
	}
	return false
}

func markThumbnailFailed(file *models.File, genErr error) {
	if file == nil || genErr == nil {
		return
	}
	payload := map[string]interface{}{
		"failed":     true,
		"failedSize": file.Size,
		"error":      genErr.Error(),
	}
	if b, err := json.Marshal(payload); err == nil {
		file.ThumbnailParameters = string(b)
		if saveErr := file.Save(); saveErr != nil {
			log.Warnf("failed to save thumbnail failure state for file %d: %v", file.ID, saveErr)
		}
	}
}

// GenerateThumbnailForFile は指定された単一動画ファイルのサムネイルを生成して DB を更新します。
func GenerateThumbnailForFile(file *models.File) error {
	if file == nil {
		return fmt.Errorf("file is nil")
	}
	if !file.Exists() || file.Type != "video" {
		return fmt.Errorf("file %d does not exist or is not a video", file.ID)
	}

	log.Infof("Thumbnail Rendering File_ID %v - Start", file.ID)
	destFile := filepath.Join(common.VideoThumbnailDir, strconv.FormatUint(uint64(file.ID), 10)+".jpg")

	// ファイル削除（存在しなければ無視）
	if rmerr := os.Remove(destFile); rmerr != nil && !os.IsNotExist(rmerr) {
		log.Error("削除エラー:", rmerr)
	}

	projection := strings.TrimSpace(file.VideoProjection)
	if projection == "" || strings.EqualFold(projection, "UNKNOWN") {
		if vrType, err := shared.DetectVRType(file.GetPath(), time.Second*15); err == nil && vrType != "" && vrType != "UNKNOWN" {
			projection = vrType
			file.VideoProjection = vrType
		} else {
			if err != nil {
				log.Warnf("DetectVRType failed for file %d (%s): %v", file.ID, file.Filename, err)
			}
			if file.VideoWidth > 0 && file.VideoHeight > 0 {
				projection = shared.DetectVRTypeFromDimensions(file.VideoWidth, file.VideoHeight)
				file.VideoProjection = projection
			}
		}
	}

	err := RenderThumnbnails(
		file.GetPath(),
		destFile,
		projection,
		config.Config.Custom.ThumbnailParams.Start,
		config.Config.Custom.ThumbnailParams.Interval,
		config.Config.Custom.ThumbnailParams.Resolution,
		config.Config.Custom.ThumbnailParams.UseCUDAEncode,
	)
	if err != nil {
		return err
	}

	log.Infof("Thumbnail Rendering File_ID %v - Finish", file.ID)
	paramPayload := map[string]interface{}{
		"start":         config.Config.Custom.ThumbnailParams.Start,
		"interval":      config.Config.Custom.ThumbnailParams.Interval,
		"resolution":    config.Config.Custom.ThumbnailParams.Resolution,
		"useCUDAEncode": config.Config.Custom.ThumbnailParams.UseCUDAEncode,
		"projection":    projection,
	}
	jsonBytes, err := json.Marshal(paramPayload)
	if err != nil {
		return err
	}
	file.ThumbnailParameters = string(jsonBytes)
	file.HasThumbnail = true

	if err := file.Save(); err != nil {
		log.Warnf("failed to save file %v: %v", file.ID, err)
		return err
	}
	log.Infof("Thumbnails generated File_ID %v - Saved", file.ID)
	return nil
}

func buildThumbnailFFmpegArgs(inputFile, destFile, vfArgs string, ss int, useCUDA bool, skipNonKey bool) []string {
	args := []string{"-y"}
	if useCUDA {
		args = append(args, "-hwaccel", "cuda")
	}
	args = append(args, "-ss", strconv.Itoa(ss))
	if skipNonKey {
		args = append(args, "-skip_frame", "nokey")
	}
	args = append(args,
		"-i", inputFile,
		"-vf", vfArgs,
		"-vframes", "1",
		"-q:v", "3",
		destFile,
	)
	return args
}

func runThumbnailFFmpeg(args []string) (string, error) {
	ffmpegExecMu.Lock()
	defer ffmpegExecMu.Unlock()

	log.Infof("Args: %s\n", args)
	cmd := tasks.BuildCmdEx(tasks.GetBinPath("ffmpeg"), args...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	err := cmd.Run()
	return stderr.String(), err
}

func RenderThumnbnails(inputFile string, destFile string, videoProjection string, startTime int, interval int, resolution int, useCUDA bool) error {

	os.MkdirAll(common.VideoThumbnailDir, os.ModePerm)
	// Get video duration
	ffdata, err := ffprobe.GetProbeData(inputFile, time.Second*10)
	if err != nil {
		return err
	}
	dur := ffdata.Format.DurationSeconds
	row := int((dur-float64(startTime))/(20*float64(interval))) + 1
	crop := GetCropFilter(videoProjection)
	vfArgs := fmt.Sprintf("crop=%v,scale=%v:-1:flags=lanczos,fps=1/%v:round=near,tile=20x%v", crop, resolution, interval, row)
	ss := int(math.Max(0, float64(startTime-1)))

	cudaEnabled := isCUDAEnabled() && useCUDA

	type attempt struct {
		cuda       bool
		skipNonKey bool
	}
	attempts := []attempt{}
	if cudaEnabled {
		attempts = append(attempts, attempt{cuda: true, skipNonKey: true})
	}
	attempts = append(attempts,
		attempt{cuda: false, skipNonKey: true},
		attempt{cuda: false, skipNonKey: false},
	)

	var lastErr error
	var lastStderr string
	for idx, att := range attempts {
		if idx > 0 {
			log.Warnf("Retrying thumbnail FFmpeg (cuda=%v, skipNonKey=%v) for %s", att.cuda, att.skipNonKey, inputFile)
		}
		args := buildThumbnailFFmpegArgs(inputFile, destFile, vfArgs, ss, att.cuda, att.skipNonKey)
		stderrStr, runErr := runThumbnailFFmpeg(args)
		if runErr == nil {
			return nil
		}
		lastErr = runErr
		lastStderr = stderrStr
		if isFatalStreamCorruption(stderrStr) {
			log.Warnf("Aborting thumbnail FFmpeg retries due to stream corruption for %s", inputFile)
			break
		}
	}

	log.Error("Error:", lastErr)
	fmt.Printf("Stderr: %s\n", lastStderr)
	return lastErr
}

func isFatalStreamCorruption(stderr string) bool {
	if stderr == "" {
		return false
	}
	markers := []string{
		"Invalid NAL unit size",
		"Error splitting the input into NAL units",
		"moov atom not found",
	}
	for _, m := range markers {
		if strings.Contains(stderr, m) {
			return true
		}
	}
	return false
}

func isCUDAEnabled() bool {
	args := []string{
		"-hide_banner",
		"-hwaccels",
	}
	cmd := tasks.BuildCmdEx(tasks.GetBinPath("ffmpeg"), args...)
	var out bytes.Buffer
	cmd.Stdout = &out
	err := cmd.Run()
	if err != nil {
		return false // エラーが発生した場合はCUDAが利用できないとみなす
	}

	// コマンドの出力を確認し、CUDAが利用可能かどうかを判定する
	output := out.String()
	return strings.Contains(output, "cuda")
}

func GetCropFilter(vrType string) string {
	switch vrType {
	case "flat":
		// 通常動画: そのまま
		return "iw:ih:0:0"
	case "180_sbs", "360_sbs", "fisheye", "fisheye190", "mkx200", "mkx220", "vrca220", "rf52":
		// 左右分割 (SBS / Fisheye 2眼) → 左目を利用
		return "iw/2:ih:0:0"
	case "180_tb", "360_tb":
		// 上下分割 (TB) → 上を利用
		return "iw:ih/2:0:0"
	case "180_mono", "360_mono":
		// 単眼 → 全体
		return "iw:ih:0:0"
	default:
		// 不明な場合はそのまま
		return "iw:ih:0:0"
	}
}


func RenderThumbnailTile(inputFile string, destFile string, videoProjection string, startTime int, interval int, resolution int, useCUDA bool) error {
	// 出力ディレクトリ作成
	os.MkdirAll(filepath.Dir(destFile), os.ModePerm)

	// 動画情報取得
	ffdata, err := ffprobe.GetProbeData(inputFile, time.Second*10)
	if err != nil {
		return err
	}
	dur := ffdata.Format.DurationSeconds

	// crop フィルタ
	crop := GetCropFilter(videoProjection)

	// CUDA 使用可否を事前に確認
	cudaEnabled := isCUDAEnabled() && useCUDA

	// キーフレーム取得
	keyframes, err := getKeyframes(inputFile)
	if err != nil {
		return err
	}

	// タイル列数・行数
	cols := 20
	totalFrames := int((dur - float64(startTime)) / float64(interval))
	if totalFrames < 1 {
		totalFrames = 1
	}
	rows := (totalFrames + cols - 1) / cols // 切り上げ

	// interval 秒ごとに最も近いキーフレームを選択
	var thumbs []image.Image
	for t := startTime; t < int(dur) && len(thumbs) < cols*rows; t += interval {
		closest := findClosestKeyframe(keyframes, float64(t))
		img, err := getThumbnailImageWithCrop(inputFile, closest, crop, resolution, cudaEnabled)
		if err != nil {
			fmt.Println("サムネイル生成失敗:", err)
			continue
		}
		thumbs = append(thumbs, img)
	}

	if len(thumbs) == 0 {
		return fmt.Errorf("サムネイルが1枚も生成されませんでした")
	}

	// タイル画像作成
	tw := thumbs[0].Bounds().Dx()
	th := thumbs[0].Bounds().Dy()
	tileImg := image.NewRGBA(image.Rect(0, 0, cols*tw, rows*th))
	for i, img := range thumbs {
		x := (i % cols) * tw
		y := (i / cols) * th
		draw.Draw(tileImg, image.Rect(x, y, x+tw, y+th), img, image.Point{0, 0}, draw.Over)
	}

	// JPEG 保存
	outFile, err := os.Create(destFile)
	if err != nil {
		return err
	}
	defer outFile.Close()
	return jpeg.Encode(outFile, tileImg, &jpeg.Options{Quality: 85})
}


func getThumbnailImageWithCrop(videoPath string, ss float64, crop string, resolution int, useCUDA bool) (image.Image, error) {
	ssStr := fmt.Sprintf("%.3f", ss)

	args := []string{"-y"}
	if useCUDA {
		args = append(args, "-hwaccel", "cuda")
	}
	args = append(args,
		"-ss", ssStr,
		"-i", videoPath,
		"-vframes", "1",
		"-vf", fmt.Sprintf("crop=%s,scale=%d:-1:flags=lanczos", crop, resolution),
		"-f", "image2pipe",
		"-vcodec", "mjpeg", "-",
	)

	// tasks.BuildCmdEx を使用してコマンド作成
	cmd := tasks.BuildCmdEx(tasks.GetBinPath("ffmpeg"), args...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	var stdout bytes.Buffer
	cmd.Stdout = &stdout

	// コマンド実行
	ffmpegExecMu.Lock()
	err := cmd.Run()
	ffmpegExecMu.Unlock()
	if err != nil {
		fmt.Printf("FFmpeg Error: %s\n", stderr.String())
		return nil, err
	}

	img, err := jpeg.Decode(&stdout)
	if err != nil {
		return nil, err
	}
	return img, nil
}

func getKeyframes(videoPath string) ([]float64, error) {
	cmd := exec.Command(tasks.GetBinPath("ffprobe"),
		"-v", "error",
		"-select_streams", "v:0",
		"-skip_frame", "nokey",
		"-show_frames",
		"-show_entries", "frame=pkt_pts_time",
		"-of", "csv=p=0",
		videoPath,
	)

	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = nil

	if err := cmd.Run(); err != nil {
		return nil, err
	}

	lines := bytes.Split(out.Bytes(), []byte{'\n'})
	keyframes := make([]float64, 0, len(lines))
	for _, line := range lines {
		if len(line) == 0 {
			continue
		}
		if t, err := strconv.ParseFloat(string(line), 64); err == nil {
			keyframes = append(keyframes, t)
		}
	}
	return keyframes, nil
}

func findClosestKeyframe(keyframes []float64, target float64) float64 {
	if len(keyframes) == 0 {
		return target
	}
	closest := keyframes[0]
	minDiff := absFloat(target - closest)
	for _, k := range keyframes[1:] {
		if diff := absFloat(target - k); diff < minDiff {
			minDiff = diff
			closest = k
		}
	}
	return closest
}

func absFloat(a float64) float64 {
	if a < 0 {
		return -a
	}
	return a
}
