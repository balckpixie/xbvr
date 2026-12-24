import { FrameExtractor } from './frameExtractor'
import { PersonDetector } from './personDetector'
import { MultiObjectTracker } from './tracker'
import { TargetManager, TRACK_STATE } from './targetManager'
import { PartEstimator } from './partEstimator'
import { computeFrameRegion } from './framingController'
import { CameraController } from './cameraController'

/**
 * NewPlayerTrackingEngine:
 * doc/vrplayer.md の設計に基づき、
 * - 左眼元映像全体の人物検出 (Worker) + MOT (ByteTrack) を 1 パスで共有実行
 * - ペイン別 (left / right) の TargetManager + PartEstimator + CameraController を独立管理
 * - 8 追従対象 (face / mouth / bust / vzone / torso / busttop / upper / body) を統合
 */
export class NewPlayerTrackingEngine {
  constructor () {
    this.extractor = new FrameExtractor()
    this.personDetector = new PersonDetector({ preferWebGpu: false })
    this.mot = new MultiObjectTracker()

    this.panes = {
      left: {
        targetManager: new TargetManager(),
        partEstimator: new PartEstimator(),
        cameraController: new CameraController(),
        lastRegion: null,
        lastRegionTime: 0
      },
      right: {
        targetManager: new TargetManager(),
        partEstimator: new PartEstimator(),
        cameraController: new CameraController(),
        lastRegion: null,
        lastRegionTime: 0
      }
    }

    this.activeTracks = []
    this.liveTrackThumbs = []
    this.lastDetectAt = 0
    this.lastThumbAt = 0
    this.detectIntervalMs = 260
    this.isStepping = false

    // 診断メトリクス (FR-17)
    this.metrics = {
      detectMs: 0,
      partMs: 0,
      pipelineFps: 0,
      trackCount: 0,
      provider: 'wasm'
    }
    this._fpsWindow = []
  }

  async warmup () {
    await this.personDetector.warmup()
    this.metrics.provider = this.personDetector.provider
  }

  resetAll () {
    this.mot.reset()
    this.activeTracks = []
    this.liveTrackThumbs = []
    this.panes.left.targetManager.reset()
    this.panes.left.partEstimator.resetCache()
    this.panes.left.cameraController.reset()
    this.panes.right.targetManager.reset()
    this.panes.right.partEstimator.resetCache()
    this.panes.right.cameraController.reset()
  }

  resetPane (pane) {
    const p = this.panes[pane]
    if (!p) return
    p.partEstimator.resetCache()
    p.cameraController.reset()
    p.lastRegion = null
  }

  getPane (pane) {
    return this.panes[pane] || this.panes.left
  }

  /**
   * 非同期 AI 解析パイプラインを 1 ステップ実行する（描画ループをブロックしない）。
   *
   * @param {HTMLVideoElement} video
   * @param {{ projectionMode: string, paneConfigs: object, doubleAngle: boolean, activeThumbPane: string, cupSize: string }} ctx
   * @returns {Promise<boolean>}
   */
  async stepAnalysis (video, ctx) {
    if (this.isStepping || !video || video.readyState < 2) return false
    const now = performance.now()
    if (now - this.lastDetectAt < this.detectIntervalMs) return false

    const leftEnabled = Boolean(ctx.paneConfigs.left && ctx.paneConfigs.left.enabled)
    const rightEnabled = Boolean(ctx.doubleAngle && ctx.paneConfigs.right && ctx.paneConfigs.right.enabled)
    if (!leftEnabled && !rightEnabled) return false

    this.isStepping = true
    this.lastDetectAt = now

    try {
      // 1. 左眼元映像全体（表示クロップ非依存）を抽出
      const full = this.extractor.extractLeftEyeFull(video, 512, 512)
      if (!full) return false

      // 2. 複数人物検出 (Worker / ONNX)
      const tDet0 = performance.now()
      const detBoxes = await this.personDetector.detect(full.canvas, 0.30, 0.45)
      this.metrics.detectMs = Math.round(performance.now() - tDet0)
      this.metrics.provider = this.personDetector.provider

      if (Array.isArray(detBoxes)) {
        // 3. MOT (ByteTrack) で Track ID を継続更新
        this.activeTracks = this.mot.update(detBoxes, full.mediaTime, ctx.projectionMode)
        this.metrics.trackCount = this.activeTracks.length
      }

      // 4. ペイン別の状態遷移・顔照合・対象1人 ROI の部位推定
      const enabledPanes = []
      if (leftEnabled) enabledPanes.push('left')
      if (rightEnabled) enabledPanes.push('right')

      const tPart0 = performance.now()
      for (let i = 0; i < enabledPanes.length; i++) {
        const paneKey = enabledPanes[i]
        const pane = this.panes[paneKey]
        const cfg = ctx.paneConfigs[paneKey]
        const tm = pane.targetManager

        // 未選択でかつ人物がいる場合: 初期ターゲットを自動選択（左ペインは先頭、右ペインは末尾）
        if (tm.state === TRACK_STATE.UNSELECTED && this.activeTracks.length > 0 && tm.lockedCastActorId === null) {
          const autoTrack = paneKey === 'right' && this.activeTracks.length >= 2
            ? this.activeTracks[this.activeTracks.length - 1]
            : this.activeTracks[0]
          tm.selectByTrackId(autoTrack.id)
        }

        // 顔照合（登録出演者指定時・RECONFIRMING 時）
        if (tm.refEmbeddings.length > 0 && this.activeTracks.length > 0) {
          await tm.verifyFaces(video, this.extractor, this.activeTracks, now)
        }

        // 状態遷移評価
        const confirmedTrack = tm.step(this.activeTracks, now)
        if (!confirmedTrack) {
          pane.lastRegion = null
          continue
        }

        // 対象 1 人の ROI 内のみで部位・姿勢推定
        const parts = await pane.partEstimator.estimate(video, this.extractor, confirmedTrack, cfg.targetType, now)
        const region = computeFrameRegion(cfg.targetType, confirmedTrack, parts, { cupSize: ctx.cupSize })
        if (region) {
          pane.lastRegion = region
          pane.lastRegionTime = full.mediaTime
        }
      }
      this.metrics.partMs = Math.round(performance.now() - tPart0)

      // 5. 人物ロックバー用サムネイル更新（1400ms 周期で低頻度更新）
      if (this.activeTracks.length > 0 && (now - this.lastThumbAt >= 1400)) {
        this.lastThumbAt = now
        const thumbPaneKey = ctx.activeThumbPane || 'left'
        const tm = this.panes[thumbPaneKey].targetManager
        const thumbs = []
        for (let i = 0; i < this.activeTracks.length; i++) {
          const tr = this.activeTracks[i]
          const stat = tm.trackFaceStats.get(tr.id)
          const cropBox = (stat && stat.faceBox) ? stat.faceBox : {
            x1: tr.box.x1 + (tr.box.x2 - tr.box.x1) * 0.15,
            y1: tr.box.y1,
            x2: tr.box.x2 - (tr.box.x2 - tr.box.x1) * 0.15,
            y2: tr.box.y1 + (tr.box.y2 - tr.box.y1) * 0.36
          }
          const dataUrl = this.extractor.cropLeftEyeThumbnail(video, cropBox, 160)
          if (!dataUrl) continue
          const isTarget = tm.targetTrackId === tr.id
          thumbs.push({
            trackId: tr.id,
            dataUrl,
            box: tr.box,
            score: tr.score,
            isLocked: isTarget && tm.lockedCastActorId === null,
            isCastMatched: isTarget && tm.lockedCastActorId !== null && tm.state === TRACK_STATE.TRACKING,
            similarity: stat && stat.emaSim != null ? stat.emaSim : null,
            rawSimilarity: stat && stat.rawSim != null ? stat.rawSim : null,
            frontality: stat && stat.frontality != null ? stat.frontality : null
          })
        }
        this.liveTrackThumbs = thumbs
      } else if (this.activeTracks.length === 0) {
        this.liveTrackThumbs = []
      }

      // パイプライン FPS 計測
      this._fpsWindow.push(now)
      while (this._fpsWindow.length > 0 && now - this._fpsWindow[0] > 3000) {
        this._fpsWindow.shift()
      }
      if (this._fpsWindow.length >= 2) {
        const spanSec = (this._fpsWindow[this._fpsWindow.length - 1] - this._fpsWindow[0]) / 1000
        this.metrics.pipelineFps = spanSec > 0 ? Number(((this._fpsWindow.length - 1) / spanSec).toFixed(1)) : 0
      }

      return true
    } finally {
      this.isStepping = false
    }
  }

  dispose () {
    this.personDetector.dispose()
    this.resetAll()
  }
}
