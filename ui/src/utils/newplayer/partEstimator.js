import { detectFacesWithYuNet, detectFacesWithYuNetBitmap } from '@/utils/yunetDetector'
import { detectBodyByPose } from '@/utils/faceTracker'
import { detectBestBust, detectBestVzone, detectBestBustAndVzone } from '@/utils/bustTracker'

/**
 * ROI 内正規化矩形 (cx, cy, width, height) を左眼元映像座標 (x1, y1, x2, y2) へ復元する。
 */
function restoreBoxFromRoi (localBox, roiRect) {
  if (!localBox || !roiRect) return null
  const rw = roiRect.x2 - roiRect.x1
  const rh = roiRect.y2 - roiRect.y1
  const lx1 = Math.max(0, localBox.cx - localBox.width * 0.5)
  const ly1 = Math.max(0, localBox.cy - localBox.height * 0.5)
  const lx2 = Math.min(1, localBox.cx + localBox.width * 0.5)
  const ly2 = Math.min(1, localBox.cy + localBox.height * 0.5)
  return {
    x1: Math.max(0, Math.min(1, roiRect.x1 + lx1 * rw)),
    y1: Math.max(0, Math.min(1, roiRect.y1 + ly1 * rh)),
    x2: Math.max(0, Math.min(1, roiRect.x1 + lx2 * rw)),
    y2: Math.max(0, Math.min(1, roiRect.y1 + ly2 * rh)),
    score: localBox.score || 0.5
  }
}

/**
 * ROI 内ランドマーク配列 (0..1) を左眼元映像座標 (0..1) へ復元する。
 */
function restoreLandmarksFromRoi (landmarks, roiRect) {
  if (!Array.isArray(landmarks) || !roiRect) return null
  const rw = roiRect.x2 - roiRect.x1
  const rh = roiRect.y2 - roiRect.y1
  return landmarks.map(p => {
    if (!p) return null
    return {
      x: roiRect.x1 + p.x * rw,
      y: roiRect.y1 + p.y * rh,
      z: p.z || 0,
      visibility: p.visibility != null ? p.visibility : 1
    }
  })
}

/**
 * PartEstimator:
 * 確定した対象 1 人の ROI のみに対して、現在の追従モードに必要な推定器だけを実行する。
 * 対象人物以外の領域は ROI 外に除外されているため、隣人の骨格・部位の混入を構造的に防ぐ。
 */
export class PartEstimator {
  constructor () {
    this.lastOnnxAt = 0
    this.cachedBust = null
    this.cachedBustAt = 0
    this.cachedVzone = null
    this.cachedVzoneAt = 0
    this.lastTargetTrackId = null
  }

  resetCache () {
    this.cachedBust = null
    this.cachedBustAt = 0
    this.cachedVzone = null
    this.cachedVzoneAt = 0
    this.lastOnnxAt = 0
  }

  /**
   * @param {HTMLVideoElement} video
   * @param {import('./frameExtractor').FrameExtractor} extractor
   * @param {object} track - 確定済み Track (box: {x1,y1,x2,y2})
   * @param {'face'|'mouth'|'bust'|'vzone'|'torso'|'busttop'|'upper'|'body'} mode
   * @param {number} now
   * @returns {Promise<{ faceBox?: object, faceKeypoints?: Array, poseLandmarks?: Array, bustBox?: object, vzoneBox?: object }>}
   */
  async estimate (video, extractor, track, mode, now) {
    if (!video || !extractor || !track || !track.box) return {}

    if (this.lastTargetTrackId !== track.id) {
      this.resetCache()
      this.lastTargetTrackId = track.id
    }

    const out = {}
    const needFace = mode === 'face' || mode === 'mouth'
    const needPose = mode === 'torso' || mode === 'busttop' || mode === 'upper' || mode === 'bust' || mode === 'vzone'
    const needBustOnnx = mode === 'bust' || mode === 'busttop' || mode === 'torso'
    const needVzoneOnnx = mode === 'vzone' || mode === 'torso' || mode === 'upper'

    // 全身モードは人物Box＋顔Xアンカーで十分高速・安定なため追加推論をスキップ
    if (mode === 'body') {
      return out
    }

    // 1. 顔・口モード: 対象人物の上部サブ ROI のみで非同期 ImageBitmap → YuNet Worker 実行（カクツキなし）
    if (needFace) {
      const headSubBox = {
        x1: track.box.x1,
        y1: track.box.y1,
        x2: track.box.x2,
        y2: track.box.y1 + (track.box.y2 - track.box.y1) * 0.58
      }
      let dets = null
      let roiRect = null
      let rw = 0
      let rh = 0
      if (typeof extractor.extractLeftEyeRoiBitmap === 'function') {
        const roiBmp = await extractor.extractLeftEyeRoiBitmap(video, headSubBox, 0.14, 384)
        if (roiBmp && roiBmp.bitmap) {
          roiRect = roiBmp.roiBox
          rw = roiBmp.outW
          rh = roiBmp.outH
          dets = await detectFacesWithYuNetBitmap(roiBmp.bitmap, 0.32, 0.35)
        }
      } else {
        const headRoi = extractor.extractLeftEyeRoi(video, headSubBox, 0.14, 384)
        if (headRoi) {
          roiRect = headRoi.rect
          rw = headRoi.canvas.width
          rh = headRoi.canvas.height
          dets = await detectFacesWithYuNet(headRoi.canvas, 0.32, 0.35)
        }
      }
      if (Array.isArray(dets) && dets.length > 0 && roiRect && rw > 0 && rh > 0) {
        let best = dets[0]
        let bestScore = -1
        for (let i = 0; i < dets.length; i++) {
          const b = dets[i].boundingBox
          const area = b ? b.width * b.height : 0
          const sc = (dets[i].score || 0.5) * Math.sqrt(Math.max(1, area))
          if (sc > bestScore) {
            bestScore = sc
            best = dets[i]
          }
        }
        const b = best.boundingBox
        const roiW = roiRect.x2 - roiRect.x1
        const roiH = roiRect.y2 - roiRect.y1
        out.faceBox = {
          x1: roiRect.x1 + (b.originX / rw) * roiW,
          y1: roiRect.y1 + (b.originY / rh) * roiH,
          x2: roiRect.x1 + ((b.originX + b.width) / rw) * roiW,
          y2: roiRect.y1 + ((b.originY + b.height) / rh) * roiH,
          score: (best.categories && best.categories[0] && best.categories[0].score) || best.score || 0.7
        }
        if (Array.isArray(best.keypoints)) {
          out.faceKeypoints = restoreLandmarksFromRoi(best.keypoints, roiRect)
        }
      }
      return out
    }

    // 2. 身体・部位モード: 対象1人の ROI を切り出して Pose / ONNX を実行
    const bodyRoi = extractor.extractLeftEyeRoi(video, track.box, 0.12, 384)
    if (!bodyRoi) return out

    if (needPose) {
      try {
        const poseRes = await detectBodyByPose(bodyRoi.canvas, null)
        if (poseRes && Array.isArray(poseRes.landmarks) && poseRes.landmarks.length >= 25) {
          out.poseLandmarks = restoreLandmarksFromRoi(poseRes.landmarks, bodyRoi.rect)
        }
      } catch (e) {
        // ignore pose errors
      }
    }

    // ONNX 部位検出 (320n.onnx) は 280ms 間隔で実行（バスト＋Vゾーン同時時は 1 回の推論で両方取得）
    const shouldRunOnnx = (needBustOnnx || needVzoneOnnx) && (now - this.lastOnnxAt >= 280)
    if (shouldRunOnnx) {
      this.lastOnnxAt = now
      const vzoneOpts = { allowBackView: true }
      if (needBustOnnx && needVzoneOnnx) {
        try {
          const both = await detectBestBustAndVzone(bodyRoi.canvas, null, null, null, null, vzoneOpts)
          if (both && both.bust) {
            this.cachedBust = restoreBoxFromRoi(both.bust, bodyRoi.rect)
            this.cachedBustAt = now
          }
          if (both && both.vzone) {
            this.cachedVzone = restoreBoxFromRoi(both.vzone, bodyRoi.rect)
            this.cachedVzoneAt = now
          }
        } catch (e) {
          // ignore transient ONNX errors
        }
      } else if (needBustOnnx) {
        try {
          const bRes = await detectBestBust(bodyRoi.canvas, null)
          if (bRes) {
            this.cachedBust = restoreBoxFromRoi(bRes, bodyRoi.rect)
            this.cachedBustAt = now
          }
        } catch (e) {
          // ignore
        }
      } else if (needVzoneOnnx) {
        try {
          const vRes = await detectBestVzone(bodyRoi.canvas, null, null, null, null, vzoneOpts)
          if (vRes) {
            this.cachedVzone = restoreBoxFromRoi(vRes, bodyRoi.rect)
            this.cachedVzoneAt = now
          }
        } catch (e) {
          // ignore
        }
      }

      // Vゾーンが全身ROIで未検出だった場合、腰〜下腹部サブROI（約2倍解像度）で再検出して認識率を大幅に向上
      if (needVzoneOnnx && (now - this.cachedVzoneAt > 500 || !this.cachedVzone)) {
        const tb = track.box
        const th = Math.max(0.05, tb.y2 - tb.y1)
        const pelvisSubBox = {
          x1: tb.x1,
          y1: Math.min(0.95, tb.y1 + th * 0.28),
          x2: tb.x2,
          y2: Math.min(1.0, tb.y1 + th * 0.92)
        }
        const pelvisRoi = extractor.extractLeftEyeRoi(video, pelvisSubBox, 0.12, 384)
        if (pelvisRoi) {
          try {
            const vSub = await detectBestVzone(pelvisRoi.canvas, null, null, null, null, vzoneOpts)
            if (vSub) {
              this.cachedVzone = restoreBoxFromRoi(vSub, pelvisRoi.rect)
              this.cachedVzoneAt = now
            }
          } catch (e) {
            // ignore
          }
        }
      }
    }

    if (needBustOnnx && this.cachedBust && (now - this.cachedBustAt) < 1800) out.bustBox = this.cachedBust
    if (needVzoneOnnx && this.cachedVzone && (now - this.cachedVzoneAt) < 1800) out.vzoneBox = this.cachedVzone

    return out
  }
}
