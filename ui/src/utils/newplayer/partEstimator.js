import * as THREE from 'three'
import { detectFacesWithYuNet, detectFacesWithYuNetBitmap } from '@/utils/yunetDetector'
import { selectBestFaceDetection } from './targetManager'
import { detectBodyByPose } from '@/utils/faceTracker'
import { detectBestBust, detectBestVzone, detectBestBustAndVzone } from '@/utils/bustTracker'
import { leftEyeImageToDirection, directionToLeftEyeImage } from './projectionMapper'

const SPHERE_RADIUS = 1000

function projectLeftEyeToView (pt, camera, projectionMode) {
  if (!pt || !camera) return null
  const dir = leftEyeImageToDirection(pt.x, pt.y, projectionMode)
  const worldPt = dir.multiplyScalar(SPHERE_RADIUS)
  const ndc = worldPt.project(camera)
  if (!Number.isFinite(ndc.x) || !Number.isFinite(ndc.y) || ndc.z < -1 || ndc.z > 1) return null
  const cx = (ndc.x + 1) * 0.5
  const cy = (1 - ndc.y) * 0.5
  if (cx < -0.15 || cx > 1.15 || cy < -0.15 || cy > 1.15) return null
  return { cx: Math.max(0, Math.min(1, cx)), cy: Math.max(0, Math.min(1, cy)), rawX: cx, rawY: cy }
}

function unprojectViewPointToLeftEye (u, v, camera, projectionMode) {
  const ndcX = u * 2 - 1
  const ndcY = 1 - v * 2
  const orig = camera.position
  const rayDir = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(camera).sub(orig).normalize()
  // |orig + t * rayDir|^2 = R^2 の正の解 t を求める（距離ズーム時も厳密に球面交点を算出）
  const b = 2 * orig.dot(rayDir)
  const c = orig.lengthSq() - SPHERE_RADIUS * SPHERE_RADIUS
  const disc = b * b - 4 * c
  let hitDir
  if (disc >= 0) {
    const t = (-b + Math.sqrt(disc)) * 0.5
    hitDir = t > 0 ? orig.clone().addScaledVector(rayDir, t).normalize() : rayDir
  } else {
    hitDir = rayDir
  }
  return directionToLeftEyeImage(hitDir, projectionMode)
}

function unprojectViewBustToLeftEye (localBust, camera, projectionMode) {
  if (!localBust || !camera) return null
  const lx1 = Math.max(0, localBust.cx - localBust.width * 0.5)
  const ly1 = Math.max(0, localBust.cy - localBust.height * 0.5)
  const lx2 = Math.min(1, localBust.cx + localBust.width * 0.5)
  const ly2 = Math.min(1, localBust.cy + localBust.height * 0.5)
  const pts = [
    unprojectViewPointToLeftEye(lx1, ly1, camera, projectionMode),
    unprojectViewPointToLeftEye(lx2, ly1, camera, projectionMode),
    unprojectViewPointToLeftEye(lx1, ly2, camera, projectionMode),
    unprojectViewPointToLeftEye(lx2, ly2, camera, projectionMode)
  ]
  if (pts.some(p => !p || !p.inBounds)) return null
  return {
    x1: Math.min(...pts.map(p => p.x)),
    y1: Math.min(...pts.map(p => p.y)),
    x2: Math.max(...pts.map(p => p.x)),
    y2: Math.max(...pts.map(p => p.y)),
    score: localBust.score || 0.5
  }
}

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

function smoothPartBox (prevBox, nextBox, ageMs) {
  if (!prevBox || !Number.isFinite(ageMs) || ageMs > 1800) return nextBox
  const pcx = (prevBox.x1 + prevBox.x2) * 0.5
  const pcy = (prevBox.y1 + prevBox.y2) * 0.5
  const pw = Math.max(0.02, prevBox.x2 - prevBox.x1)
  const ph = Math.max(0.02, prevBox.y2 - prevBox.y1)
  const ncx = (nextBox.x1 + nextBox.x2) * 0.5
  const ncy = (nextBox.y1 + nextBox.y2) * 0.5
  const dist = Math.hypot(ncx - pcx, ncy - pcy)
  // 直前キャッシュが新しい状態で大きく飛んだ場合は外れ値ジャンプを強く抑制
  const isJump = ageMs < 900 && dist > Math.max(pw, ph) * 0.9
  const alpha = isJump ? 0.18 : 0.38
  return {
    x1: prevBox.x1 + (nextBox.x1 - prevBox.x1) * alpha,
    y1: prevBox.y1 + (nextBox.y1 - prevBox.y1) * alpha,
    x2: prevBox.x2 + (nextBox.x2 - prevBox.x2) * alpha,
    y2: prevBox.y2 + (nextBox.y2 - prevBox.y2) * alpha,
    score: nextBox.score
  }
}

function smoothPoseLandmarks (prevLm, nextLm, ageMs) {
  if (!Array.isArray(prevLm) || !Array.isArray(nextLm) || !Number.isFinite(ageMs) || ageMs > 1200) {
    return nextLm
  }
  const pLH = prevLm[23]
  const pRH = prevLm[24]
  const nLH = nextLm[23]
  const nRH = nextLm[24]
  let alpha = 0.28
  if (pLH && pRH && nLH && nRH && (pLH.visibility || 0) >= 0.2 && (pRH.visibility || 0) >= 0.2 && (nLH.visibility || 0) >= 0.2 && (nRH.visibility || 0) >= 0.2) {
    const pHx = (pLH.x + pRH.x) * 0.5
    const pHy = (pLH.y + pRH.y) * 0.5
    const nHx = (nLH.x + nRH.x) * 0.5
    const nHy = (nLH.y + nRH.y) * 0.5
    const hw = Math.max(0.06, Math.hypot(pRH.x - pLH.x, pRH.y - pLH.y))
    const hipJump = Math.hypot(nHx - pHx, nHy - pHy)
    if (ageMs < 900 && hipJump > hw * 0.65) {
      // 単発の大きな飛び（誤検出・揺れ）を強く抑制
      alpha = 0.14
    } else if (hipJump <= hw * 0.18) {
      // 微小なジッターを吸収して視点の細かい揺れを防止
      alpha = 0.18
    }
  }
  const len = Math.min(prevLm.length, nextLm.length)
  return nextLm.map((n, i) => {
    if (!n) return null
    const p = i < len ? prevLm[i] : null
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return n
    return {
      x: p.x + (n.x - p.x) * alpha,
      y: p.y + (n.y - p.y) * alpha,
      z: (p.z || 0) + ((n.z || 0) - (p.z || 0)) * alpha,
      visibility: n.visibility != null ? n.visibility : 1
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
    this.cachedPose = null
    this.cachedPoseAt = 0
    this.lastTargetTrackId = null
  }

  resetCache () {
    this.cachedBust = null
    this.cachedBustAt = 0
    this.cachedVzone = null
    this.cachedVzoneAt = 0
    this.cachedPose = null
    this.cachedPoseAt = 0
    this.lastOnnxAt = 0
  }

  /**
   * 非同期 ImageBitmap 経由で対象 ROI を再利用 canvas へ抽出し、8K動画の同期 drawImage によるカクつきを防ぐ。
   */
  async _extractRoiCanvasAsync (extractor, video, normBox, padRatio, maxSize, canvasProp, ctxProp) {
    if (typeof extractor.extractLeftEyeRoiBitmap === 'function') {
      const bmpRes = await extractor.extractLeftEyeRoiBitmap(video, normBox, padRatio, maxSize)
      if (bmpRes && bmpRes.bitmap) {
        if (!this[canvasProp]) {
          this[canvasProp] = document.createElement('canvas')
          this[ctxProp] = this[canvasProp].getContext('2d')
        }
        if (this[canvasProp].width !== bmpRes.outW || this[canvasProp].height !== bmpRes.outH) {
          this[canvasProp].width = bmpRes.outW
          this[canvasProp].height = bmpRes.outH
        }
        if (this[ctxProp]) {
          this[ctxProp].drawImage(bmpRes.bitmap, 0, 0, bmpRes.outW, bmpRes.outH)
          try { bmpRes.bitmap.close() } catch (e) {}
          return { canvas: this[canvasProp], rect: bmpRes.roiBox }
        }
        try { bmpRes.bitmap.close() } catch (e) {}
      }
    }
    return extractor.extractLeftEyeRoi(video, normBox, padRatio, maxSize)
  }

  /**
   * @param {HTMLVideoElement} video
   * @param {import('./frameExtractor').FrameExtractor} extractor
   * @param {object} track - 確定済み Track (box: {x1,y1,x2,y2})
   * @param {'face'|'mouth'|'bust'|'vzone'|'torso'|'busttop'|'upper'|'body'} mode
   * @param {number} now
   * @param {object | null} viewContext - ハイブリッドバスト追従用の歪みなし描画済みスナップショット { canvas, camera, projectionMode, capturedAt }
   * @returns {Promise<{ faceBox?: object, faceKeypoints?: Array, poseLandmarks?: Array, bustBox?: object, vzoneBox?: object }>}
   */
  async estimate (video, extractor, track, mode, now, viewContext = null) {
    if (!video || !extractor || !track || !track.box) return {}

    if (this.lastTargetTrackId !== track.id) {
      this.resetCache()
      this.lastTargetTrackId = track.id
    }

    const out = {}
    const needFace = mode === 'face' || mode === 'mouth'
    const needPose = mode === 'torso' || mode === 'busttop' || mode === 'upper' || mode === 'bust' || mode === 'vzone'
    const needBustOnnx = mode === 'bust' || mode === 'torso'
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
        y2: track.box.y1 + (track.box.y2 - track.box.y1) * 0.46
      }
      let dets = null
      let roiRect = null
      let rw = 0
      let rh = 0
      if (typeof extractor.extractLeftEyeRoiBitmap === 'function') {
        const roiBmp = await extractor.extractLeftEyeRoiBitmap(video, headSubBox, 0.12, 384)
        if (roiBmp && roiBmp.bitmap) {
          roiRect = roiBmp.roiBox
          rw = roiBmp.outW
          rh = roiBmp.outH
          dets = await detectFacesWithYuNetBitmap(roiBmp.bitmap, 0.46, 0.35)
        }
      } else {
        const headRoi = extractor.extractLeftEyeRoi(video, headSubBox, 0.12, 384)
        if (headRoi) {
          roiRect = headRoi.rect
          rw = headRoi.canvas.width
          rh = headRoi.canvas.height
          dets = await detectFacesWithYuNet(headRoi.canvas, 0.46, 0.35)
        }
      }
      if (Array.isArray(dets) && dets.length > 0 && roiRect && rw > 0 && rh > 0) {
        const best = selectBestFaceDetection(dets, rw, rh)
        if (!best) return out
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

    // 2. 身体・部位モード: 対象1人の ROI を非同期 ImageBitmap で切り出して Pose / ONNX を実行（8K同期リードバック回避）
    const bodyRoi = await this._extractRoiCanvasAsync(extractor, video, track.box, 0.12, 384, '_bodyCanvas', '_bodyCtx')
    if (!bodyRoi) return out

    if (needPose) {
      try {
        const poseRes = await detectBodyByPose(bodyRoi.canvas, null)
        if (poseRes && Array.isArray(poseRes.landmarks) && poseRes.landmarks.length >= 25) {
          const restoredLm = restoreLandmarksFromRoi(poseRes.landmarks, bodyRoi.rect)
          const smoothedLm = smoothPoseLandmarks(this.cachedPose, restoredLm, now - this.cachedPoseAt)
          this.cachedPose = smoothedLm
          this.cachedPoseAt = now
          out.poseLandmarks = smoothedLm
        }
      } catch (e) {
        // ignore pose errors
      }
    }

    // ONNX 部位検出 (320n.onnx) は 320ms 間隔・1ティック最大1回に制限してカクツキを防止
    const onnxInterval = 320
    const shouldRunOnnx = (needBustOnnx || needVzoneOnnx) && (now - this.lastOnnxAt >= onnxInterval)
    if (shouldRunOnnx) {
      this.lastOnnxAt = now
      const vzoneOpts = { allowBackView: true }
      const updateBustCache = (localBust, rect) => {
        let restored = restoreBoxFromRoi(localBust, rect)
        if (!restored) return
        // 片胸のみ検出されて中心が肩の中央からずれている場合、両肩の中線を基準に対称補完して両胸中央を捉える
        if (Array.isArray(out.poseLandmarks)) {
          const lSh = out.poseLandmarks[11]
          const rSh = out.poseLandmarks[12]
          if (lSh && rSh && (lSh.visibility || 0) >= 0.25 && (rSh.visibility || 0) >= 0.25) {
            const shSpanX = Math.abs(rSh.x - lSh.x)
            const shMidX = (lSh.x + rSh.x) * 0.5
            const bw = restored.x2 - restored.x1
            const bcx = (restored.x1 + restored.x2) * 0.5
            if (shSpanX >= 0.06 && bw < shSpanX * 0.95 && Math.abs(bcx - shMidX) > shSpanX * 0.16) {
              const halfSpan = Math.min(shSpanX * 0.75, Math.max(Math.abs(restored.x1 - shMidX), Math.abs(restored.x2 - shMidX)))
              if (halfSpan > bw * 0.55) {
                restored = {
                  ...restored,
                  x1: Math.max(0, shMidX - halfSpan),
                  x2: Math.min(1, shMidX + halfSpan)
                }
              }
            }
          }
        }
        this.cachedBust = smoothPartBox(this.cachedBust, restored, now - this.cachedBustAt)
        this.cachedBustAt = now
      }

      const toRoiPoint = (pt, rect) => {
        if (!pt || !rect) return null
        const rw = Math.max(1e-6, rect.x2 - rect.x1)
        const rh = Math.max(1e-6, rect.y2 - rect.y1)
        const x = (pt.x - rect.x1) / rw
        const y = (pt.y - rect.y1) / rh
        if (x < -0.2 || x > 1.2 || y < -0.2 || y > 1.2) return null
        const cx = Math.max(0, Math.min(1, x))
        const cy = Math.max(0, Math.min(1, y))
        return { cx, cy, x: cx, y: cy }
      }
      const tb0 = track.box
      const tw0 = Math.max(0.04, tb0.x2 - tb0.x1)
      const th0 = Math.max(0.05, tb0.y2 - tb0.y1)
      const cachedBustCenter = (this.cachedBust && (now - this.cachedBustAt) < 1800)
        ? { x: (this.cachedBust.x1 + this.cachedBust.x2) * 0.5, y: (this.cachedBust.y1 + this.cachedBust.y2) * 0.5 }
        : null
      // 対象人物自身の骨格（両肩）またはトラック中心をバスト探索のアンカーにして隣人の胸への飛び移りを防止
      let preferredBustCenter = { x: (tb0.x1 + tb0.x2) * 0.5, y: tb0.y1 + th0 * 0.36 }
      if (Array.isArray(out.poseLandmarks)) {
        const lSh = out.poseLandmarks[11]
        const rSh = out.poseLandmarks[12]
        if (lSh && rSh && (lSh.visibility || 0) >= 0.25 && (rSh.visibility || 0) >= 0.25) {
          const shW = Math.hypot(rSh.x - lSh.x, rSh.y - lSh.y)
          preferredBustCenter = {
            x: (lSh.x + rSh.x) * 0.5,
            y: (lSh.y + rSh.y) * 0.5 + Math.max(0.02, shW * 0.55)
          }
        }
      }
      const xTrim = track.isCrowded ? tw0 * 0.10 : 0
      const chestSubBox = {
        x1: Math.min(tb0.x2 - 0.04, tb0.x1 + xTrim),
        y1: Math.max(0.0, tb0.y1 + th0 * 0.14),
        x2: Math.max(tb0.x1 + 0.04, tb0.x2 - xTrim),
        y2: Math.min(1.0, tb0.y1 + th0 * 0.62)
      }

      const cachedVzoneCenter = (this.cachedVzone && (now - this.cachedVzoneAt) < 1800)
        ? { x: (this.cachedVzone.x1 + this.cachedVzone.x2) * 0.5, y: (this.cachedVzone.y1 + this.cachedVzone.y2) * 0.5 }
        : null
      // 対象人物自身の骨格（両腰）またはトラック下部をVゾーン探索アンカーにして隣人への飛び移りを防止
      let preferredVzoneCenter = { x: (tb0.x1 + tb0.x2) * 0.5, y: Math.min(0.98, tb0.y1 + th0 * 0.62) }
      if (Array.isArray(out.poseLandmarks)) {
        const lHip = out.poseLandmarks[23]
        const rHip = out.poseLandmarks[24]
        if (lHip && rHip && (lHip.visibility || 0) >= 0.22 && (rHip.visibility || 0) >= 0.22) {
          const hw = Math.hypot(rHip.x - lHip.x, rHip.y - lHip.y)
          preferredVzoneCenter = {
            x: (lHip.x + rHip.x) * 0.5,
            y: Math.min(0.98, (lHip.y + rHip.y) * 0.5 + Math.max(0.02, hw * 0.35))
          }
        }
      }
      const isPlausibleVzoneBox = (box) => {
        if (!box) return false
        if ((box.score != null ? box.score : 0.5) < 0.30) return false
        const vcx = (box.x1 + box.x2) * 0.5
        const vcy = (box.y1 + box.y2) * 0.5
        if (vcy < tb0.y1 + th0 * 0.32 || vcy > Math.min(1.0, tb0.y2 + th0 * 0.08)) return false
        if (vcx < tb0.x1 - tw0 * 0.12 || vcx > tb0.x2 + tw0 * 0.12) return false
        if (Array.isArray(out.poseLandmarks)) {
          const lHip = out.poseLandmarks[23]
          const rHip = out.poseLandmarks[24]
          if (lHip && rHip && (lHip.visibility || 0) >= 0.25 && (rHip.visibility || 0) >= 0.25) {
            const hx = (lHip.x + rHip.x) * 0.5
            const hy = (lHip.y + rHip.y) * 0.5
            const hw = Math.max(0.06, Math.hypot(rHip.x - lHip.x, rHip.y - lHip.y))
            if (Math.abs(vcx - hx) > hw * 0.90) return false
            if (vcy < hy - hw * 0.42 || vcy > hy + hw * 1.40) return false
          }
        }
        return true
      }
      const updateVzoneCache = (localVzone, rect) => {
        const restored = restoreBoxFromRoi(localVzone, rect)
        if (!restored || !isPlausibleVzoneBox(restored)) return
        this.cachedVzone = smoothPartBox(this.cachedVzone, restored, now - this.cachedVzoneAt)
        this.cachedVzoneAt = now
      }

      if (needBustOnnx && needVzoneOnnx) {
        try {
          const lastInBody = toRoiPoint(cachedBustCenter, bodyRoi.rect)
          const prefInBody = toRoiPoint(preferredBustCenter, bodyRoi.rect)
          const both = await detectBestBustAndVzone(bodyRoi.canvas, lastInBody, null, prefInBody, null, vzoneOpts)
          if (both && both.bust) {
            updateBustCache(both.bust, bodyRoi.rect)
          }
          if (both && both.vzone) {
            updateVzoneCache(both.vzone, bodyRoi.rect)
          }
        } catch (e) {
          // ignore transient ONNX errors
        }
      } else if (needBustOnnx) {
        // ハイブリッドバスト追従: 対象が現在の歪みなしVR描画ビュー内にいる場合は、旧Player同様に描画済み平面画像へ ONNX を適用
        let usedHybridView = false
        if (
          mode === 'bust' &&
          viewContext &&
          viewContext.canvas &&
          viewContext.camera &&
          (now - (viewContext.capturedAt || 0)) < 600
        ) {
          const pm = viewContext.projectionMode || '180_sbs'
          const prefInView = projectLeftEyeToView(preferredBustCenter, viewContext.camera, pm)
          if (prefInView && prefInView.rawX >= 0.06 && prefInView.rawX <= 0.94 && prefInView.rawY >= 0.06 && prefInView.rawY <= 0.94) {
            usedHybridView = true
            try {
              const lastInView = cachedBustCenter ? projectLeftEyeToView(cachedBustCenter, viewContext.camera, pm) : null
              const bView = await detectBestBust(viewContext.canvas, lastInView, null, prefInView)
              if (bView) {
                const unproj = unprojectViewBustToLeftEye(bView, viewContext.camera, pm)
                if (unproj) {
                  // 広角ビュー（特にbusttop）で下端や別人物の誤検出を拾わないよう、対象人物の上半身・胸領域との整合を検証
                  const ucx = (unproj.x1 + unproj.x2) * 0.5
                  const ucy = (unproj.y1 + unproj.y2) * 0.5
                  const prefDist = Math.hypot(ucx - preferredBustCenter.x, ucy - preferredBustCenter.y)
                  const inTargetChestY = ucy >= tb0.y1 + th0 * 0.08 && ucy <= Math.min(1.0, tb0.y1 + th0 * 0.72)
                  const inTargetX = ucx >= tb0.x1 - tw0 * 0.12 && ucx <= tb0.x2 + tw0 * 0.12
                  const maxPrefDist = Math.max(tw0, th0) * 0.65
                  if (inTargetChestY && inTargetX && prefDist <= maxPrefDist) {
                    let restored = unproj
                    if (Array.isArray(out.poseLandmarks)) {
                      const lSh = out.poseLandmarks[11]
                      const rSh = out.poseLandmarks[12]
                      if (lSh && rSh && (lSh.visibility || 0) >= 0.25 && (rSh.visibility || 0) >= 0.25) {
                        const shSpanX = Math.abs(rSh.x - lSh.x)
                        const shMidX = (lSh.x + rSh.x) * 0.5
                        const bw = restored.x2 - restored.x1
                        const bcx = (restored.x1 + restored.x2) * 0.5
                        if (shSpanX >= 0.06 && bw < shSpanX * 0.95 && Math.abs(bcx - shMidX) > shSpanX * 0.16) {
                          const halfSpan = Math.min(shSpanX * 0.75, Math.max(Math.abs(restored.x1 - shMidX), Math.abs(restored.x2 - shMidX)))
                          if (halfSpan > bw * 0.55) {
                            restored = {
                              ...restored,
                              x1: Math.max(0, shMidX - halfSpan),
                              x2: Math.min(1, shMidX + halfSpan)
                            }
                          }
                        }
                      }
                    }
                    this.cachedBust = smoothPartBox(this.cachedBust, restored, now - this.cachedBustAt)
                    this.cachedBustAt = now
                  }
                }
              }
            } catch (e) {
              // ignore transient ONNX errors
            }
          }
        }

        if (!usedHybridView) {
          // 対象がまだ視野外にある場合のみ、非同期 ImageBitmap の胸サブ ROI で 1 回だけ検出してカメラを誘導
          let chestCanvas = null
          let chestRect = null
          if (typeof extractor.extractLeftEyeRoiBitmap === 'function') {
            const bmpRes = await extractor.extractLeftEyeRoiBitmap(video, chestSubBox, 0.03, 384)
            if (bmpRes && bmpRes.bitmap) {
              if (!this._chestCanvas) {
                this._chestCanvas = document.createElement('canvas')
                this._chestCtx = this._chestCanvas.getContext('2d')
              }
              if (this._chestCanvas.width !== bmpRes.outW || this._chestCanvas.height !== bmpRes.outH) {
                this._chestCanvas.width = bmpRes.outW
                this._chestCanvas.height = bmpRes.outH
              }
              if (this._chestCtx) {
                this._chestCtx.drawImage(bmpRes.bitmap, 0, 0, bmpRes.outW, bmpRes.outH)
                chestCanvas = this._chestCanvas
                chestRect = bmpRes.roiBox
              }
              try { bmpRes.bitmap.close() } catch (e) {}
            }
          }
          if (!chestCanvas) {
            const chestRoi = extractor.extractLeftEyeRoi(video, chestSubBox, 0.03, 384)
            if (chestRoi) {
              chestCanvas = chestRoi.canvas
              chestRect = chestRoi.rect
            }
          }
          if (chestCanvas && chestRect) {
            try {
              const lastInChest = toRoiPoint(cachedBustCenter, chestRect)
              const prefInChest = toRoiPoint(preferredBustCenter, chestRect)
              const bSub = await detectBestBust(chestCanvas, lastInChest, null, prefInChest)
              if (bSub) {
                updateBustCache(bSub, chestRect)
              }
            } catch (e) {
              // ignore
            }
          }
        }
      } else if (needVzoneOnnx) {
        // ハイブリッドVゾーン追従: 対象が現在の歪みなしVR描画ビュー内にいる場合は、旧Player同様に描画済み平面画像へ ONNX を適用
        let usedHybridVzone = false
        if (
          mode === 'vzone' &&
          viewContext &&
          viewContext.canvas &&
          viewContext.camera &&
          (now - (viewContext.capturedAt || 0)) < 600
        ) {
          const pm = viewContext.projectionMode || '180_sbs'
          const prefInView = projectLeftEyeToView(preferredVzoneCenter, viewContext.camera, pm)
          if (prefInView && prefInView.rawX >= 0.05 && prefInView.rawX <= 0.95 && prefInView.rawY >= 0.05 && prefInView.rawY <= 0.95) {
            usedHybridVzone = true
            try {
              const lastInView = cachedVzoneCenter ? projectLeftEyeToView(cachedVzoneCenter, viewContext.camera, pm) : null
              const vView = await detectBestVzone(viewContext.canvas, lastInView, null, prefInView, null, vzoneOpts)
              if (vView) {
                const unproj = unprojectViewBustToLeftEye(vView, viewContext.camera, pm)
                if (unproj && isPlausibleVzoneBox(unproj)) {
                  const ucx = (unproj.x1 + unproj.x2) * 0.5
                  const ucy = (unproj.y1 + unproj.y2) * 0.5
                  const prefDist = Math.hypot(ucx - preferredVzoneCenter.x, ucy - preferredVzoneCenter.y)
                  if (prefDist <= Math.max(tw0, th0) * 0.55) {
                    this.cachedVzone = smoothPartBox(this.cachedVzone, unproj, now - this.cachedVzoneAt)
                    this.cachedVzoneAt = now
                  }
                }
              }
            } catch (e) {
              // ignore transient ONNX errors
            }
          }
        }

        if (!usedHybridVzone) {
          // 1ティック最大1回: 高解像度な腰〜下腹部サブROI（非同期 ImageBitmap）を優先して検出し、アンカーとEMA平滑化を適用
          const xTrim = track.isCrowded ? tw0 * 0.10 : 0
          const pelvisSubBox = {
            x1: Math.min(tb0.x2 - 0.04, tb0.x1 + xTrim),
            y1: Math.min(0.95, tb0.y1 + th0 * 0.28),
            x2: Math.max(tb0.x1 + 0.04, tb0.x2 - xTrim),
            y2: Math.min(1.0, tb0.y1 + th0 * 0.96)
          }
          const pelvisRoi = await this._extractRoiCanvasAsync(extractor, video, pelvisSubBox, 0.12, 384, '_pelvisCanvas', '_pelvisCtx')
          const targetRoi = pelvisRoi || bodyRoi
          if (targetRoi) {
            try {
              const lastInRoi = toRoiPoint(cachedVzoneCenter, targetRoi.rect)
              const prefInRoi = toRoiPoint(preferredVzoneCenter, targetRoi.rect)
              const vSub = await detectBestVzone(targetRoi.canvas, lastInRoi, null, prefInRoi, null, vzoneOpts)
              if (vSub) {
                updateVzoneCache(vSub, targetRoi.rect)
              }
            } catch (e) {
              // ignore
            }
          }
        }
      }
    }

    if (needBustOnnx && this.cachedBust && (now - this.cachedBustAt) < 2400) out.bustBox = this.cachedBust
    if (needVzoneOnnx && this.cachedVzone && (now - this.cachedVzoneAt) < 1800) out.vzoneBox = this.cachedVzone

    return out
  }
}
