import { FilesetResolver, FaceDetector, PoseLandmarker, ImageEmbedder } from '@mediapipe/tasks-vision'
import { detectFacesWithYuNet } from '@/utils/yunetDetector'

let visionPromise = null
let detectorPromise = null
let posePromise = null
let embedderPromise = null
let warmupPromise = null
let currentPoseConfidence = 0.50
let cropCanvas = null
let cropCtx = null
let poseCropCanvas = null
let poseCropCtx = null

function getVision () {
  if (!visionPromise) {
    visionPromise = FilesetResolver.forVisionTasks('/ui/mediapipe/wasm').catch(err => {
      visionPromise = null
      throw err
    })
  }
  return visionPromise
}

export async function getFaceDetector () {
  if (detectorPromise) return detectorPromise
  detectorPromise = (async () => {
    const vision = await getVision()
    try {
      return await FaceDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ui/mediapipe/blaze_face_short_range.tflite',
          delegate: 'GPU'
        },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.30,
        minSuppressionThreshold: 0.50
      })
    } catch (e) {
      return await FaceDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ui/mediapipe/blaze_face_short_range.tflite',
          delegate: 'CPU'
        },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.30,
        minSuppressionThreshold: 0.50
      })
    }
  })().catch(err => {
    detectorPromise = null
    throw err
  })
  return detectorPromise
}

export function setPoseConfidenceThreshold (value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return
  const clamped = Math.max(0.20, Math.min(0.90, Math.round(num * 20) / 20))
  currentPoseConfidence = clamped
  if (posePromise) {
    posePromise.then(landmarker => {
      if (landmarker && typeof landmarker.setOptions === 'function') {
        try {
          landmarker.setOptions({
            minPoseDetectionConfidence: clamped,
            minPosePresenceConfidence: clamped,
            minTrackingConfidence: clamped
          })
        } catch (err) {
          console.warn('[faceTracker] failed to update pose confidence options:', err)
        }
      }
    }).catch(() => {})
  }
}

export async function getPoseLandmarker () {
  if (posePromise) return posePromise
  posePromise = (async () => {
    const vision = await getVision()
    const conf = currentPoseConfidence
    try {
      return await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ui/mediapipe/pose_landmarker_full.task',
          delegate: 'GPU'
        },
        runningMode: 'IMAGE',
        numPoses: 4,
        minPoseDetectionConfidence: conf,
        minPosePresenceConfidence: conf,
        minTrackingConfidence: conf
      })
    } catch (e) {
      return await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ui/mediapipe/pose_landmarker_full.task',
          delegate: 'CPU'
        },
        runningMode: 'IMAGE',
        numPoses: 4,
        minPoseDetectionConfidence: conf,
        minPosePresenceConfidence: conf,
        minTrackingConfidence: conf
      })
    }
  })().catch(err => {
    posePromise = null
    throw err
  })
  return posePromise
}

export async function getImageEmbedder () {
  if (embedderPromise) return embedderPromise
  embedderPromise = (async () => {
    const vision = await getVision()
    try {
      return await ImageEmbedder.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ui/mediapipe/mobilenet_v3_large.tflite',
          delegate: 'GPU'
        },
        runningMode: 'IMAGE',
        l2Normalize: true
      })
    } catch (e) {
      return await ImageEmbedder.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ui/mediapipe/mobilenet_v3_large.tflite',
          delegate: 'CPU'
        },
        runningMode: 'IMAGE',
        l2Normalize: true
      })
    }
  })().catch(err => {
    embedderPromise = null
    throw err
  })
  return embedderPromise
}

/**
 * 候補オブジェクト（顔検出または骨格ランドマーク）から顔・頭部領域の正規化矩形を算出する
 */
export function getFaceCropRectForCandidate (candidate) {
  if (!candidate) return null
  if (candidate.source === 'face' || candidate.source === 'mouth' || (!candidate.source && candidate.width && candidate.height)) {
    const w = Math.max(0.05, candidate.width || 0.1)
    const h = Math.max(0.05, candidate.height || 0.1)
    const expandW = candidate.source === 'mouth' ? w * 1.9 : w * 1.35
    const expandH = candidate.source === 'mouth' ? h * 2.5 : h * 1.45
    const cy = candidate.source === 'mouth' ? candidate.cy - h * 0.45 : candidate.cy - h * 0.08
    const x1 = Math.max(0, candidate.cx - expandW * 0.5)
    const y1 = Math.max(0, cy - expandH * 0.5)
    const x2 = Math.min(1, candidate.cx + expandW * 0.5)
    const y2 = Math.min(1, cy + expandH * 0.5)
    if (x2 - x1 < 0.04 || y2 - y1 < 0.04) return null
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
  }

  if (Array.isArray(candidate.landmarks)) {
    const lm = candidate.landmarks
    const faceIndices = [0, 2, 5, 7, 8, 9, 10]
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    let visCount = 0
    for (let i = 0; i < faceIndices.length; i++) {
      const p = lm[faceIndices[i]]
      if (!p || (p.visibility ?? 0) < 0.30) continue
      if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) continue
      visCount++
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.y < minY) minY = p.y
      if (p.y > maxY) maxY = p.y
    }
    if (visCount < 2) return null
    const lSh = lm[11]
    const rSh = lm[12]
    const shW = (lSh && rSh) ? Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y) : 0
    const faceSpan = Math.max(maxX - minX, maxY - minY, shW * 0.42, 0.06)
    const x1 = Math.max(0, (minX + maxX) * 0.5 - faceSpan * 0.72)
    const x2 = Math.min(1, (minX + maxX) * 0.5 + faceSpan * 0.72)
    const y1 = Math.max(0, minY - faceSpan * 0.55)
    const y2 = Math.min(1, maxY + faceSpan * 0.35)
    if (x2 - x1 < 0.04 || y2 - y1 < 0.04) return null
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
  }
  return null
}

export async function extractFaceEmbedding (canvas, candidate) {
  if (!canvas || canvas.width === 0 || canvas.height === 0 || !candidate) return null
  const rect = getFaceCropRectForCandidate(candidate)
  if (!rect) return null

  const sx = Math.max(0, Math.floor(rect.x * canvas.width))
  const sy = Math.max(0, Math.floor(rect.y * canvas.height))
  const sw = Math.max(8, Math.min(canvas.width - sx, Math.round(rect.w * canvas.width)))
  const sh = Math.max(8, Math.min(canvas.height - sy, Math.round(rect.h * canvas.height)))
  if (sw < 8 || sh < 8) return null

  if (!cropCanvas) {
    cropCanvas = document.createElement('canvas')
    cropCanvas.width = 128
    cropCanvas.height = 128
    cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true })
  }
  cropCtx.clearRect(0, 0, 128, 128)
  cropCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, 128, 128)

  const embedder = await getImageEmbedder()
  const res = embedder.embed(cropCanvas)
  if (!res || !Array.isArray(res.embeddings) || res.embeddings.length === 0) return null
  return res.embeddings[0]
}

export async function extractFaceEmbeddingFromImage (imgEl) {
  if (!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) return null
  if (!cropCanvas) {
    cropCanvas = document.createElement('canvas')
    cropCanvas.width = 128
    cropCanvas.height = 128
    cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true })
  }
  const nw = imgEl.naturalWidth
  const nh = imgEl.naturalHeight
  const side = Math.min(nw, nh)
  const sx = Math.max(0, Math.floor((nw - side) * 0.5))
  const sy = Math.max(0, Math.floor((nh - side) * 0.15))
  cropCtx.clearRect(0, 0, 128, 128)
  cropCtx.drawImage(imgEl, sx, sy, side, side, 0, 0, 128, 128)

  const embedder = await getImageEmbedder()
  const res = embedder.embed(cropCanvas)
  if (!res || !Array.isArray(res.embeddings) || res.embeddings.length === 0) return null
  return res.embeddings[0]
}

let thumbCropCanvas = null
let thumbCropCtx = null

export function cropCandidateThumbnail (canvas, candidate, size = 160) {
  if (!canvas || canvas.width === 0 || canvas.height === 0 || !candidate) return ''
  const rect = getFaceCropRectForCandidate(candidate)
  if (!rect) return ''

  const sx = Math.max(0, Math.floor(rect.x * canvas.width))
  const sy = Math.max(0, Math.floor(rect.y * canvas.height))
  const sw = Math.max(8, Math.min(canvas.width - sx, Math.round(rect.w * canvas.width)))
  const sh = Math.max(8, Math.min(canvas.height - sy, Math.round(rect.h * canvas.height)))
  if (sw < 8 || sh < 8) return ''

  if (!thumbCropCanvas) {
    thumbCropCanvas = document.createElement('canvas')
    thumbCropCtx = thumbCropCanvas.getContext('2d')
  }
  if (thumbCropCanvas.width !== size || thumbCropCanvas.height !== size) {
    thumbCropCanvas.width = size
    thumbCropCanvas.height = size
  }
  // アスペクト比を維持して正方形に切り出す（縦横つぶれを防止）
  const cx = sx + sw * 0.5
  const cy = sy + sh * 0.5
  let sq = Math.max(sw, sh)
  sq = Math.min(sq, canvas.width, canvas.height)
  const sqX = Math.max(0, Math.min(canvas.width - sq, Math.round(cx - sq * 0.5)))
  const sqY = Math.max(0, Math.min(canvas.height - sq, Math.round(cy - sq * 0.5)))

  thumbCropCtx.clearRect(0, 0, size, size)
  thumbCropCtx.drawImage(canvas, sqX, sqY, sq, sq, 0, 0, size, size)
  try {
    return thumbCropCanvas.toDataURL('image/jpeg', 0.85)
  } catch (e) {
    return ''
  }
}

export function compareFaceEmbeddings (embedding, refEmbeddings) {
  if (!embedding || !Array.isArray(refEmbeddings) || refEmbeddings.length === 0) return null
  let maxSim = -1
  for (let i = 0; i < refEmbeddings.length; i++) {
    try {
      const sim = ImageEmbedder.cosineSimilarity(embedding, refEmbeddings[i])
      if (Number.isFinite(sim) && sim > maxSim) {
        maxSim = sim
      }
    } catch (e) {
      // ignore mismatched embeddings
    }
  }
  return maxSim >= 0 ? maxSim : null
}

function pickBestCandidate (entries, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  if (!entries || entries.length === 0) return null
  const useAvoid = Boolean(avoidCenter && entries.length >= 2)
  const useSide = Boolean(sideConstraint && typeof sideConstraint.boundaryX === 'number' && entries.length >= 2)
  let best = null
  let bestRank = -Infinity

  for (let i = 0; i < entries.length; i++) {
    const { rank, item } = entries[i]
    let effectiveRank = rank
    if (preferredCenter) {
      const prefDist = Math.hypot(item.cx - preferredCenter.cx, item.cy - preferredCenter.cy)
      if (prefDist <= 0.18) {
        effectiveRank += 100 - prefDist * 80
      }
    }
    if (useSide) {
      const bx = sideConstraint.boundaryX
      if (sideConstraint.side === 'left') {
        effectiveRank += item.cx <= bx + 0.03 ? 35 : -35
      } else if (sideConstraint.side === 'right') {
        effectiveRank += item.cx >= bx - 0.03 ? 35 : -35
      }
    }
    if (useAvoid) {
      const dist = Math.hypot(item.cx - avoidCenter.cx, item.cy - avoidCenter.cy)
      if (dist < 0.26) {
        effectiveRank -= (0.26 - dist) * 22
      }
    }
    if (effectiveRank > bestRank) {
      bestRank = effectiveRank
      best = item
    }
  }
  if (!best) return null

  const sortedCandidates = entries
    .map(e => ({
      cx: e.item.cx,
      cy: e.item.cy,
      width: e.item.width || e.item.nw || 0.1,
      height: e.item.height || e.item.nh || 0.1,
      score: e.item.score || 0.5,
      source: e.item.source || best.source || 'pose',
      landmarks: e.item.landmarks || null
    }))
    .sort((a, b) => a.cx - b.cx)

  return {
    ...best,
    candidates: sortedCandidates
  }
}

async function selectBestFaceDetection (canvas, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null

  // YuNet（遠距離・小顔・下向き・複数人に強い）を優先使用し、利用不可時のみ BlazeFace へフォールバック
  let detections = await detectFacesWithYuNet(canvas, 0.45, 0.35)
  if (!Array.isArray(detections) || detections.length === 0) {
    const detector = await getFaceDetector()
    const result = detector.detect(canvas)
    detections = result && Array.isArray(result.detections) ? result.detections : []
  }
  if (detections.length === 0) return null

  const w = canvas.width
  const h = canvas.height
  const entries = []

  for (let i = 0; i < detections.length; i++) {
    const det = detections[i]
    const box = det.boundingBox
    if (!box || box.width <= 0 || box.height <= 0) continue

    const nw = box.width / w
    const nh = box.height / h
    const cx = (box.originX + box.width * 0.5) / w
    const cy = (box.originY + box.height * 0.5) / h
    const score = (det.categories && det.categories[0] && det.categories[0].score) || 0.5

    // 面積と信頼度をベースに、前回の位置に近い候補を優先する
    let rank = score + Math.sqrt(nw * nh) * 1.2
    if (lastCenter) {
      const dist = Math.hypot(cx - lastCenter.cx, cy - lastCenter.cy)
      rank -= dist * 1.8
    }

    entries.push({
      rank,
      item: { det, box, nw, nh, cx, cy, score, source: 'face', landmarks: det.keypoints || null }
    })
  }

  return pickBestCandidate(entries, avoidCenter, preferredCenter, sideConstraint)
}

export async function detectBestFace (canvas, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  const best = await selectBestFaceDetection(canvas, lastCenter, avoidCenter, preferredCenter, sideConstraint)
  if (!best) return null
  return {
    cx: best.cx,
    cy: best.cy,
    width: best.nw,
    height: best.nh,
    score: best.score,
    landmarks: best.landmarks || null,
    candidates: best.candidates,
    source: 'face'
  }
}

export async function detectBestMouth (canvas, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  const best = await selectBestFaceDetection(canvas, lastCenter, avoidCenter, preferredCenter, sideConstraint)
  if (best) {
    const kps = Array.isArray(best.det.keypoints) ? best.det.keypoints : []
    // BlazeFace 6 keypoints: [rightEye, leftEye, noseTip, mouthCenter, rightEar, leftEar]
    const mouthKp = kps[3]
    const hasValidMouthKp = mouthKp &&
      Number.isFinite(mouthKp.x) && Number.isFinite(mouthKp.y) &&
      mouthKp.x >= 0 && mouthKp.x <= 1 && mouthKp.y >= 0 && mouthKp.y <= 1
    const cx = hasValidMouthKp ? mouthKp.x : best.cx
    const cy = hasValidMouthKp
      ? mouthKp.y
      : Math.max(0, Math.min(1, (best.box.originY + best.box.height * 0.72) / canvas.height))

    return {
      cx,
      cy,
      width: Math.max(0.04, best.nw * 0.58),
      height: Math.max(0.04, best.nh * 0.40),
      score: best.score,
      candidates: best.candidates,
      source: 'mouth'
    }
  }

  // FaceDetectorで拾えない超クローズアップ等は PoseLandmarker の口ランドマーク(9, 10)で補完
  const landmarker = await getPoseLandmarker()
  const poseRes = landmarker.detect(canvas)
  const poses = poseRes && Array.isArray(poseRes.landmarks) ? poseRes.landmarks : []
  const entries = []

  for (let i = 0; i < poses.length; i++) {
    const lm = poses[i]
    if (!lm || lm.length < 11) continue
    const mL = lm[9]
    const mR = lm[10]
    if (!mL || !mR) continue
    const vis = Math.min(mL.visibility ?? 0, mR.visibility ?? 0)
    if (vis < 0.40) continue
    const cx = (mL.x + mR.x) * 0.5
    const cy = (mL.y + mR.y) * 0.5
    if (cx < 0 || cx > 1 || cy < 0 || cy > 1) continue
    const mouthW = Math.hypot(mL.x - mR.x, mL.y - mR.y)
    let rank = vis + mouthW
    if (lastCenter) {
      rank -= Math.hypot(cx - lastCenter.cx, cy - lastCenter.cy) * 1.8
    }
    const w = Math.max(0.05, Math.min(0.85, mouthW * 1.8))
    entries.push({
      rank,
      item: { cx, cy, width: w, height: w * 0.75, score: vis, landmarks: lm, source: 'mouth' }
    })
  }

  return pickBestCandidate(entries, avoidCenter, preferredCenter, sideConstraint)
}

function isLandmarkInBounds (p) {
  return !!p && p.x >= -0.15 && p.x <= 1.15 && p.y >= -0.15 && p.y <= 1.15
}

/**
 * 左右ペアのランドマーク（肩・腰）から、横向きや片側遮蔽時にも対応した中心座標・幅・信頼度を算出する
 */
function resolvePairMetrics (lm, idxA, idxB, minBothVis = 0.22, minSingleVis = 0.40) {
  const pA = lm[idxA]
  const pB = lm[idxB]
  const inA = isLandmarkInBounds(pA)
  const inB = isLandmarkInBounds(pB)
  const visA = inA ? (pA.visibility ?? 1) : 0
  const visB = inB ? (pB.visibility ?? 1) : 0
  const minVis = Math.min(visA, visB)
  const maxVis = Math.max(visA, visB)
  const valid = minVis >= minBothVis || maxVis >= minSingleVis
  if (!valid) {
    return { valid: false, cx: 0, cy: 0, rawSpan: 0, score: 0, minVis, maxVis, pA, pB, inA, inB }
  }

  let cx = 0
  let cy = 0
  if (inA && inB && minVis >= minBothVis) {
    cx = (pA.x + pB.x) * 0.5
    cy = (pA.y + pB.y) * 0.5
  } else if (inA && (!inB || visB < 0.12)) {
    cx = pA.x
    cy = pA.y
  } else if (inB && (!inA || visA < 0.12)) {
    cx = pB.x
    cy = pB.y
  } else {
    const wA = Math.max(0.05, visA)
    const wB = Math.max(0.05, visB)
    const wSum = wA + wB
    cx = (pA.x * wA + pB.x * wB) / wSum
    cy = (pA.y * wA + pB.y * wB) / wSum
  }

  const rawSpan = (inA && inB) ? Math.hypot(pA.x - pB.x, pA.y - pB.y) : 0
  const score = minVis >= minBothVis ? minVis : maxVis * 0.85
  return { valid: true, cx, cy, rawSpan, score, minVis, maxVis, pA, pB, inA, inB }
}

/**
 * 横向き等で肩幅が狭く見える場合、体幹高や頭肩距離から実効的な肩幅を補完する
 */
function resolveEffectiveShoulderWidth (lm, shMetrics, hipMetrics) {
  let fallbackW = 0
  if (hipMetrics && hipMetrics.valid) {
    const torsoH = Math.hypot(hipMetrics.cx - shMetrics.cx, hipMetrics.cy - shMetrics.cy)
    fallbackW = Math.max(fallbackW, torsoH * 0.62)
  }
  const nose = lm[0]
  if (nose && (nose.visibility ?? 0) >= 0.25 && isLandmarkInBounds(nose)) {
    const headDist = Math.hypot(nose.x - shMetrics.cx, nose.y - shMetrics.cy)
    fallbackW = Math.max(fallbackW, headDist * 1.45)
  }
  return Math.max(shMetrics.rawSpan, fallbackW)
}

function evaluatePosePriority (lm, cx, cy, areaWidth, areaHeight, shVis, hipVis, shoulderW, lastCenter, hipW = 0) {
  // 第一優先: 顔ランドマーク（鼻・両目・口）が画面内に映っている人物
  const faceIndices = [0, 2, 5, 9, 10]
  let visibleFacePts = 0
  let faceVisSum = 0
  for (let f = 0; f < faceIndices.length; f++) {
    const fp = lm[faceIndices[f]]
    if (!fp) continue
    const fVis = fp.visibility ?? 0
    if (fVis >= 0.40 && fp.x >= 0 && fp.x <= 1 && fp.y >= 0 && fp.y <= 1) {
      visibleFacePts++
      faceVisSum += fVis
    }
  }
  const facePriority = visibleFacePts >= 2
    ? 2.8 + (faceVisSum / faceIndices.length) * 1.2
    : (visibleFacePts === 1 ? 0.6 : 0)

  // 第二優先: カメラに向かって体が正面を向いている人物（肩があれば肩基準、肩が画面外なら腰基準で判定）
  const lSh = lm[11]
  const rSh = lm[12]
  const lHip = lm[23]
  const rHip = lm[24]
  let isFacingCamera = false
  let frontPriority = 0

  if (shVis >= 0.30 && lSh && rSh && shoulderW >= 0.025) {
    isFacingCamera = lSh.x > rSh.x
    const horizRatio = Math.abs(lSh.x - rSh.x) / shoulderW
    const zDiff = Math.abs((lSh.z ?? 0) - (rSh.z ?? 0))
    const zFront = Math.max(0, 1 - zDiff * 2.5)
    frontPriority = (isFacingCamera ? 1.4 : -1.2) + horizRatio * 0.8 + zFront * 0.5 + (hipVis >= 0.35 ? 0.6 : 0)
  } else if (hipVis >= 0.30 && lHip && rHip && hipW >= 0.025) {
    isFacingCamera = lHip.x > rHip.x
    const horizRatio = Math.abs(lHip.x - rHip.x) / hipW
    const zDiff = Math.abs((lHip.z ?? 0) - (rHip.z ?? 0))
    const zFront = Math.max(0, 1 - zDiff * 2.5)
    frontPriority = (isFacingCamera ? 1.2 : -1.0) + horizRatio * 0.7 + zFront * 0.4
  }

  const baseVis = Math.max(shVis, hipVis)
  let rank = facePriority + frontPriority + baseVis + Math.sqrt(areaWidth * areaHeight) * 0.85
  if (lastCenter) {
    const dist = Math.hypot(cx - lastCenter.cx, cy - lastCenter.cy)
    rank -= dist * 1.6
  }

  return {
    rank,
    hasFace: visibleFacePts >= 2,
    isFacingCamera
  }
}

function getFaceCloseupInfo (lm, shVis, hipVis, sx, sy, hy) {
  if (hipVis >= 0.30 && hy <= 1.02) return null

  const faceIndices = [0, 2, 5, 9, 10]
  let fxSum = 0
  let fySum = 0
  let fVisSum = 0
  let fCount = 0
  for (let f = 0; f < faceIndices.length; f++) {
    const fp = lm[faceIndices[f]]
    if (!fp) continue
    const fVis = fp.visibility ?? 0
    if (fVis >= 0.45 && fp.x >= 0.02 && fp.x <= 0.98 && fp.y >= 0.02 && fp.y <= 0.98) {
      fxSum += fp.x
      fySum += fp.y
      fVisSum += fVis
      fCount++
    }
  }
  if (fCount < 2) return null

  const lEye = lm[2]
  const rEye = lm[5]
  const eyeDist = (lEye && rEye && (lEye.visibility ?? 0) >= 0.40 && (rEye.visibility ?? 0) >= 0.40)
    ? Math.hypot(lEye.x - rEye.x, lEye.y - rEye.y)
    : 0
  const lSh = lm[11]
  const rSh = lm[12]
  const shOut = !lSh || !rSh || shVis < 0.35 || lSh.y > 0.88 || rSh.y > 0.88 || sy > 0.75

  if (eyeDist < 0.065 && !shOut) return null

  const estFaceSize = Math.max(0.12, Math.min(0.85, eyeDist > 0 ? eyeDist * 3.2 : 0.28))
  return {
    cx: Math.max(0, Math.min(1, fxSum / fCount)),
    cy: Math.max(0, Math.min(1, fySum / fCount)),
    width: estFaceSize,
    height: estFaceSize,
    score: fVisSum / fCount
  }
}

export function getForwardLeanCupMultiplier (cupSize) {
  if (!cupSize) return 1
  const raw = String(cupSize).trim().toUpperCase().replace(/カップ|CUP/g, '').trim()
  if (!raw) return 1

  let rank = null
  if (raw === 'AA') {
    rank = 0.5
  } else if (raw === 'DD') {
    rank = 5
  } else if (raw === 'DDD' || raw === 'EE') {
    rank = 6
  } else {
    const match = raw.match(/[A-Z]/)
    if (match) {
      rank = match[0].charCodeAt(0) - 64 // A=1, B=2, C=3, D=4, ...
    }
  }
  if (!Number.isFinite(rank) || rank <= 0) return 1

  // C〜Dカップ相当 (3.5) を基準 1.0x とし、小さいほど控えめ、大きいほど下方向補正を強める
  const cupFactor = Math.max(-0.45, Math.min(0.90, (rank - 3.5) / 6.5))
  return 1 + cupFactor * 0.85
}

function resolveVerticalOffset (verticalOffsetRatio, isInverted, poseMeta, fallback = 0.30) {
  const raw = typeof verticalOffsetRatio === 'function'
    ? verticalOffsetRatio(isInverted, poseMeta)
    : verticalOffsetRatio
  return Math.max(0.10, Math.min(0.55, Number(raw) || fallback))
}

function analyzeTorsoPoseMeta (lm, lSh, rSh, lHip, rHip, shoulderW, sx, sy, hx, hy, hipVis, canvas, cupSize) {
  const nose = lm[0]
  const noseVis = nose ? (nose.visibility ?? 0) : 0
  let isInverted = false
  if (hipVis >= 0.30) {
    isInverted = hy < sy - shoulderW * 0.15
  } else if (nose && noseVis >= 0.35) {
    isInverted = nose.y > sy + shoulderW * 0.12
  }

  const isHorizontalLying = hipVis >= 0.30 && Math.abs(hx - sx) > Math.abs(hy - sy) * 1.15
  const torsoToShoulderRatio = hipVis >= 0.30
    ? Math.hypot(hx - sx, hy - sy) / shoulderW
    : 1.5

  let forwardLean = 0
  if (!isInverted && !isHorizontalLying) {
    const shZ = ((lSh.z ?? 0) + (rSh.z ?? 0)) * 0.5
    const aspectRatio = canvas.height / Math.max(1, canvas.width)
    if (hipVis >= 0.30) {
      const hipZ = ((lHip.z ?? 0) + (rHip.z ?? 0)) * 0.5
      const dz = hipZ - shZ
      const torso2dWidthUnit = Math.hypot(hx - sx, (hy - sy) * aspectRatio)
      const leanAngleDeg = dz > 0
        ? (Math.atan2(dz, Math.max(1e-4, torso2dWidthUnit)) * 180) / Math.PI
        : 0
      if (leanAngleDeg >= 50 && torsoToShoulderRatio < 1.38) {
        forwardLean = Math.max(0, Math.min(1, (leanAngleDeg - 50) / 28))
      }
    } else if (nose && noseVis >= 0.35) {
      const headHeightNorm = (sy - nose.y) / shoulderW
      const headForwardZ = (shZ - (nose.z ?? shZ)) / Math.max(0.08, shoulderW)
      if (headHeightNorm <= 0.14 && headForwardZ >= 0.32) {
        const dropPart = Math.max(0, Math.min(1, (0.14 - headHeightNorm) / 0.30))
        const zPart = Math.max(0, Math.min(1, (headForwardZ - 0.32) / 0.45))
        forwardLean = Math.min(1, dropPart * 0.5 + zPart * 0.5)
      }
    }
  }

  const cupMultiplier = getForwardLeanCupMultiplier(cupSize)
  return {
    isInverted,
    isHorizontalLying,
    torsoToShoulderRatio,
    forwardLean,
    cupMultiplier
  }
}

function getPoseHeadAnchorX (lm) {
  if (!Array.isArray(lm)) return null
  const idxs = [0, 2, 5, 11, 12]
  let sumX = 0
  let count = 0
  for (let i = 0; i < idxs.length; i++) {
    const p = lm[idxs[i]]
    if (p && (p.visibility ?? 0) >= 0.25 && isLandmarkInBounds(p)) {
      sumX += p.x
      count++
    }
  }
  return count > 0 ? sumX / count : null
}

function getPoseShoulderBoundsX (lm) {
  if (!Array.isArray(lm)) return null
  const lSh = lm[11]
  const rSh = lm[12]
  const xs = []
  if (lSh && (lSh.visibility ?? 0) >= 0.20 && isLandmarkInBounds(lSh)) xs.push(lSh.x)
  if (rSh && (rSh.visibility ?? 0) >= 0.20 && isLandmarkInBounds(rSh)) xs.push(rSh.x)
  if (xs.length === 0) return null
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    span: Math.max(...xs) - Math.min(...xs)
  }
}

function runPoseOnHorizontalCrop (landmarker, canvas, cropX1, cropX2) {
  const w = canvas.width
  const h = canvas.height
  const sx = Math.max(0, Math.floor(cropX1 * w))
  const ex = Math.min(w, Math.ceil(cropX2 * w))
  const sw = ex - sx
  if (sw < 32) return []

  if (!poseCropCanvas) {
    poseCropCanvas = document.createElement('canvas')
    poseCropCtx = poseCropCanvas.getContext('2d', { willReadFrequently: true })
  }
  if (poseCropCanvas.width !== sw || poseCropCanvas.height !== h) {
    poseCropCanvas.width = sw
    poseCropCanvas.height = h
  }
  poseCropCtx.clearRect(0, 0, sw, h)
  poseCropCtx.drawImage(canvas, sx, 0, sw, h, 0, 0, sw, h)

  const cropRes = landmarker.detect(poseCropCanvas)
  const cropPoses = cropRes && Array.isArray(cropRes.landmarks) ? cropRes.landmarks : []
  const mappedList = []
  for (let i = 0; i < cropPoses.length; i++) {
    const clm = cropPoses[i]
    if (!Array.isArray(clm) || clm.length < 25) continue
    mappedList.push(clm.map(p => (p ? { ...p, x: (sx + p.x * sw) / w } : p)))
  }
  return mappedList
}

/**
 * 2人が密着して PoseLandmarker が 1 人分の骨格しか返さない場合や、
 * 1人の顔と別人の肩を誤結合した巨大骨格を返した場合に、
 * FaceDetector で 2 人の顔の中間線を求めて左右別々に再検出し、骨格を分離する
 */
function getPoseTorsoBoundsX (lm) {
  if (!lm || lm.length < 25) return null
  const pts = [lm[11], lm[12], lm[23], lm[24]].filter(p => p && (p.visibility ?? 0) >= 0.20)
  if (pts.length < 2) return getPoseShoulderBoundsX(lm)
  let minX = Infinity
  let maxX = -Infinity
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].x < minX) minX = pts[i].x
    if (pts[i].x > maxX) maxX = pts[i].x
  }
  return { minX, maxX, cx: (minX + maxX) * 0.5, span: Math.max(0, maxX - minX) }
}

function hasTangledMultiPose (poses) {
  if (!poses || poses.length < 2) return false
  const boundsList = poses.map(getPoseTorsoBoundsX).filter(Boolean)
  for (let i = 0; i < boundsList.length; i++) {
    for (let j = i + 1; j < boundsList.length; j++) {
      const a = boundsList[i]
      const b = boundsList[j]
      const maxSpan = Math.max(a.span, b.span, 0.12)
      if (Math.abs(a.cx - b.cx) < maxSpan * 0.45) {
        return true
      }
    }
  }
  return false
}

async function detectPosesWithTouchingFallback (canvas, hintMidX = null) {
  const landmarker = await getPoseLandmarker()
  const result = landmarker.detect(canvas)
  const poses = result && Array.isArray(result.landmarks) ? result.landmarks.slice() : []
  if (poses.length === 0) return poses

  const tangled = hasTangledMultiPose(poses)

  if (typeof hintMidX === 'number' && hintMidX > 0.15 && hintMidX < 0.85) {
    const hasCleanLeft = !tangled && poses.some(lm => {
      const tb = getPoseTorsoBoundsX(lm)
      const ax = getPoseHeadAnchorX(lm)
      const cx = tb ? tb.cx : ax
      return cx != null && cx < hintMidX && (!tb || tb.maxX <= hintMidX + 0.04)
    })
    const hasCleanRight = !tangled && poses.some(lm => {
      const tb = getPoseTorsoBoundsX(lm)
      const ax = getPoseHeadAnchorX(lm)
      const cx = tb ? tb.cx : ax
      return cx != null && cx >= hintMidX && (!tb || tb.minX >= hintMidX - 0.04)
    })
    if (!(hasCleanLeft && hasCleanRight)) {
      const leftCropPoses = runPoseOnHorizontalCrop(landmarker, canvas, 0, Math.min(1, hintMidX + 0.02))
      const rightCropPoses = runPoseOnHorizontalCrop(landmarker, canvas, Math.max(0, hintMidX - 0.02), 1)
      const separated = []
      if (leftCropPoses.length > 0) separated.push(leftCropPoses[0])
      if (rightCropPoses.length > 0) separated.push(rightCropPoses[0])
      if (separated.length >= 2) {
        return separated
      }
    }
  }

  let needsFaceCheck = poses.length === 1
  if (!needsFaceCheck && poses.length >= 2) {
    const anchors = poses.map(getPoseHeadAnchorX).filter(x => x != null)
    const wideShoulder = poses.some(lm => {
      const b = getPoseShoulderBoundsX(lm)
      return b && b.span > 0.28
    })
    let closeAnchors = false
    for (let i = 0; i < anchors.length && !closeAnchors; i++) {
      for (let j = i + 1; j < anchors.length; j++) {
        if (Math.abs(anchors[i] - anchors[j]) < 0.14) {
          closeAnchors = true
          break
        }
      }
    }
    needsFaceCheck = tangled || wideShoulder || closeAnchors
  }
  if (!needsFaceCheck) return poses

  const yieldFrame = () => new Promise(resolve => setTimeout(resolve, 0))
  const splitByX = async (midX) => {
    await yieldFrame()
    const leftCropPoses = runPoseOnHorizontalCrop(landmarker, canvas, 0, Math.min(1, midX + 0.02))
    await yieldFrame()
    const rightCropPoses = runPoseOnHorizontalCrop(landmarker, canvas, Math.max(0, midX - 0.02), 1)
    const separated = []
    if (leftCropPoses.length > 0) separated.push(leftCropPoses[0])
    if (rightCropPoses.length > 0) separated.push(rightCropPoses[0])
    return separated
  }

  try {
    const detector = await getFaceDetector()
    const faceResult = detector.detect(canvas)
    const detections = faceResult && Array.isArray(faceResult.detections) ? faceResult.detections : []
    if (detections.length >= 2) {
      const w = canvas.width
      const faces = []
      for (let i = 0; i < detections.length; i++) {
        const det = detections[i]
        const box = det.boundingBox
        if (!box || box.width <= 0 || box.height <= 0) continue
        const score = (det.categories && det.categories[0] && det.categories[0].score) || 0.5
        faces.push({
          cx: (box.originX + box.width * 0.5) / w,
          nw: box.width / w,
          score
        })
      }
      const strongFaces = faces.filter(f => f.score >= 0.48)
      if (strongFaces.length >= 2) {
        strongFaces.sort((a, b) => b.score - a.score)
        const topTwo = strongFaces.slice(0, 2).sort((a, b) => a.cx - b.cx)
        const faceL = topTwo[0]
        const faceR = topTwo[1]
        const minFaceSep = Math.max(0.10, Math.max(faceL.nw, faceR.nw) * 0.75)
        if (faceR.cx - faceL.cx >= minFaceSep) {
          const midX = (faceL.cx + faceR.cx) * 0.5
          const hasCleanLeft = !tangled && poses.some(lm => {
            const ax = getPoseHeadAnchorX(lm)
            const sb = getPoseShoulderBoundsX(lm)
            return ax != null && ax < midX && (!sb || sb.maxX <= midX + 0.08)
          })
          const hasCleanRight = !tangled && poses.some(lm => {
            const ax = getPoseHeadAnchorX(lm)
            const sb = getPoseShoulderBoundsX(lm)
            return ax != null && ax >= midX && (!sb || sb.minX >= midX - 0.08)
          })
          if (hasCleanLeft && hasCleanRight) return poses

          const separated = await splitByX(midX)
          if (separated.length >= 2 || (separated.length === 1 && poses.length === 1)) {
            return separated
          }
        }
      }
    }
  } catch (e) {
    // フォールバック失敗時は下の骨格交差分離へ進む
  }

  // 顔がフレーム外で見切れている場合でも、2人以上の骨格が中央で交差・重複していれば横分割で再分離する
  if (tangled && poses.length >= 2) {
    const boundsList = poses.map(getPoseTorsoBoundsX).filter(Boolean)
    if (boundsList.length >= 2) {
      let minAll = Infinity
      let maxAll = -Infinity
      for (let i = 0; i < boundsList.length; i++) {
        if (boundsList[i].minX < minAll) minAll = boundsList[i].minX
        if (boundsList[i].maxX > maxAll) maxAll = boundsList[i].maxX
      }
      const midX = Math.max(0.25, Math.min(0.75, (minAll + maxAll) * 0.5))
      const separated = await splitByX(midX)
      if (separated.length >= 2) {
        return separated
      }
    }
  }

  return poses
}

export async function detectBustByPose (canvas, lastCenter = null, verticalOffsetRatio = 0.30, cupSize = '', avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  const poses = await detectPosesWithTouchingFallback(canvas)
  if (poses.length === 0) return null

  const entries = []

  for (let i = 0; i < poses.length; i++) {
    const lm = poses[i]
    if (!lm || lm.length < 25) continue

    const shMetrics = resolvePairMetrics(lm, 11, 12, 0.22, 0.40)
    if (!shMetrics.valid) continue
    const lSh = shMetrics.pA
    const rSh = shMetrics.pB
    const shVis = shMetrics.score
    const sx = shMetrics.cx
    const sy = shMetrics.cy

    const hipMetrics = resolvePairMetrics(lm, 23, 24, 0.22, 0.40)
    const lHip = hipMetrics.pA
    const rHip = hipMetrics.pB
    const hipVis = hipMetrics.valid ? hipMetrics.score : 0
    const hx = hipMetrics.valid ? hipMetrics.cx : 0
    const hy = hipMetrics.valid ? hipMetrics.cy : 0

    const shoulderW = resolveEffectiveShoulderWidth(lm, shMetrics, hipMetrics)
    if (shoulderW < 0.025) continue

    // 顔のアップシーン（腰が見えず顔が大きく映っている、または肩が下端/枠外）は無理に胸を追わず顔位置を返す
    const faceCloseup = getFaceCloseupInfo(lm, shVis, hipVis, sx, sy, hy)
    if (faceCloseup) {
      const evalRes = evaluatePosePriority(lm, faceCloseup.cx, faceCloseup.cy, faceCloseup.width, faceCloseup.height, shVis, hipVis, shoulderW, lastCenter)
      entries.push({
        rank: evalRes.rank,
        item: {
          cx: faceCloseup.cx,
          cy: faceCloseup.cy,
          width: faceCloseup.width,
          height: faceCloseup.height,
          score: faceCloseup.score,
          hasFace: true,
          isFacingCamera: evalRes.isFacingCamera,
          isFaceCloseup: true,
          landmarks: lm,
          source: 'pose'
        }
      })
      continue
    }

    const poseMeta = analyzeTorsoPoseMeta(lm, lSh, rSh, lHip, rHip, shoulderW, sx, sy, hx, hy, hipVis, canvas, cupSize)
    const { isInverted, forwardLean, cupMultiplier } = poseMeta
    const vOffset = resolveVerticalOffset(verticalOffsetRatio, isInverted, poseMeta, 0.30)

    let cx, cy, bustHeight
    if (hipVis >= 0.30) {
      cx = sx + (hx - sx) * vOffset
      cy = sy + (hy - sy) * vOffset
      if (forwardLean > 0.01) {
        cy += shoulderW * (0.22 * cupMultiplier * forwardLean)
      }
      const torsoH = Math.hypot(hx - sx, hy - sy)
      bustHeight = Math.max(shoulderW * 0.55, torsoH * 0.38)
    } else {
      let downX = 0
      let downY = isInverted ? -1 : 1
      if (shMetrics.rawSpan >= 0.02 && lSh && rSh) {
        const dx = rSh.x - lSh.x
        const dy = rSh.y - lSh.y
        downX = -dy / shMetrics.rawSpan
        downY = dx / shMetrics.rawSpan
        // 通常姿勢では下方向(downY > 0)、逆立ち時は上方向(downY < 0)へ胸を外挿する
        if ((!isInverted && downY < 0) || (isInverted && downY > 0)) {
          downX = -downX
          downY = -downY
        }
      }
      const scale = vOffset / 0.30
      cx = sx + downX * shoulderW * (0.42 * scale)
      cy = sy + downY * shoulderW * (0.42 * scale)
      if (forwardLean > 0.01) {
        cy += shoulderW * (0.18 * cupMultiplier * forwardLean)
      }
      bustHeight = shoulderW * 0.55
    }

    cx = Math.max(0, Math.min(1, cx))
    cy = Math.max(0, Math.min(1, cy))
    const bustWidth = Math.min(1, shoulderW * 0.85)
    bustHeight = Math.min(1, bustHeight)

    const evalRes = evaluatePosePriority(lm, cx, cy, bustWidth, bustHeight, shVis, hipVis, shoulderW, lastCenter)

    entries.push({
      rank: evalRes.rank,
      item: {
        cx,
        cy,
        width: bustWidth,
        height: bustHeight,
        score: shVis,
        hasFace: evalRes.hasFace,
        isFacingCamera: evalRes.isFacingCamera,
        isInverted,
        landmarks: lm,
        source: 'pose'
      }
    })
  }

  return pickBestCandidate(entries, avoidCenter, preferredCenter, sideConstraint)
}

async function detectUpperRangeByPose (canvas, lastCenter = null, options = {}) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  const {
    includeElbows = true,
    includeHips = true,
    torsoHipRatio = 0.88,
    shoulderDownRatio = 1.15,
    verticalOffsetRatio = null,
    cupSize = '',
    avoidCenter = null,
    preferredCenter = null,
    sideConstraint = null
  } = options
  const poses = await detectPosesWithTouchingFallback(canvas)
  if (poses.length === 0) return null

  const entries = []

  const upperIndices = includeElbows
    ? [0, 2, 5, 7, 8, 9, 10, 11, 12, 13, 14]
    : [0, 2, 5, 7, 8, 9, 10, 11, 12]

  for (let i = 0; i < poses.length; i++) {
    const lm = poses[i]
    if (!lm || lm.length < 25) continue

    const shMetrics = resolvePairMetrics(lm, 11, 12, 0.22, 0.40)
    if (!shMetrics.valid) continue
    const lSh = shMetrics.pA
    const rSh = shMetrics.pB
    const shVis = shMetrics.score

    const hipMetrics = resolvePairMetrics(lm, 23, 24, 0.22, 0.40)
    const lHip = hipMetrics.pA
    const rHip = hipMetrics.pB
    const hipVis = hipMetrics.valid ? hipMetrics.score : 0

    const shoulderW = resolveEffectiveShoulderWidth(lm, shMetrics, hipMetrics)
    if (shoulderW < 0.025) continue

    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity

    for (let k = 0; k < upperIndices.length; k++) {
      const p = lm[upperIndices[k]]
      if (!p || (p.visibility ?? 0) < 0.25) continue
      if (p.x < -0.2 || p.x > 1.2 || p.y < -0.2 || p.y > 1.2) continue
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.y < minY) minY = p.y
      if (p.y > maxY) maxY = p.y
    }

    const sx = shMetrics.cx
    const sy = shMetrics.cy

    // 頭頂の余白を確保（鼻・目が見えている場合はその上側へ伸ばす）
    const nose = lm[0]
    if (nose && (nose.visibility ?? 0) >= 0.30) {
      minY = Math.min(minY, nose.y - shoulderW * 0.42)
    } else {
      minY = Math.min(minY, sy - shoulderW * 0.72)
    }

    // 顔・頭領域（バストアップ2のハイブリッド結合用）
    const shXs = []
    if (shMetrics.inA && (lSh.visibility ?? 0) >= 0.20) shXs.push(lSh.x)
    if (shMetrics.inB && (rSh.visibility ?? 0) >= 0.20) shXs.push(rSh.x)
    let headMinX = shXs.length > 0 ? Math.min(...shXs) : sx - shoulderW * 0.35
    let headMaxX = shXs.length > 0 ? Math.max(...shXs) : sx + shoulderW * 0.35
    let headMaxY = sy
    const headIndices = [0, 2, 5, 7, 8, 9, 10]
    for (let k = 0; k < headIndices.length; k++) {
      const p = lm[headIndices[k]]
      if (!p || (p.visibility ?? 0) < 0.25) continue
      if (p.x < -0.2 || p.x > 1.2 || p.y < -0.2 || p.y > 1.2) continue
      if (p.x < headMinX) headMinX = p.x
      if (p.x > headMaxX) headMaxX = p.x
      if (p.y > headMaxY) headMaxY = p.y
    }
    const headBox = {
      x1: Math.max(0, headMinX - shoulderW * 0.14),
      y1: Math.max(0, minY),
      x2: Math.min(1, headMaxX + shoulderW * 0.14),
      y2: Math.min(1, Math.max(sy, headMaxY + shoulderW * 0.12)),
      shoulderW
    }
    headBox.cx = (headBox.x1 + headBox.x2) * 0.5
    headBox.cy = (headBox.y1 + headBox.y2) * 0.5
    headBox.width = Math.max(0.05, headBox.x2 - headBox.x1)
    headBox.height = Math.max(0.05, headBox.y2 - headBox.y1)

    if (hipMetrics.valid) {
      const hy = hipMetrics.cy
      const hx = hipMetrics.cx
      if (includeHips) {
        if (hipMetrics.inA && (lHip.visibility ?? 0) >= 0.20) {
          minX = Math.min(minX, lHip.x)
          maxX = Math.max(maxX, lHip.x)
        }
        if (hipMetrics.inB && (rHip.visibility ?? 0) >= 0.20) {
          minX = Math.min(minX, rHip.x)
          maxX = Math.max(maxX, rHip.x)
        }
        minY = Math.min(minY, hy - shoulderW * 0.15)
        maxY = Math.max(maxY, sy + (hy - sy) * torsoHipRatio, hy)
      } else {
        // 胸下まで（胸位置オフセットと自動補正を反映）
        let effectiveHipRatio = torsoHipRatio
        let forwardLeanBoost = 0
        if (verticalOffsetRatio != null) {
          const poseMeta = analyzeTorsoPoseMeta(lm, lSh, rSh, lHip, rHip, shoulderW, sx, sy, hx, hy, hipVis, canvas, cupSize)
          const vOffset = resolveVerticalOffset(verticalOffsetRatio, poseMeta.isInverted, poseMeta, 0.45)
          effectiveHipRatio = Math.max(0.25, Math.min(0.82, vOffset + 0.16))
          if (poseMeta.forwardLean > 0.01) {
            forwardLeanBoost = shoulderW * (0.18 * poseMeta.cupMultiplier * poseMeta.forwardLean)
          }
        }
        const torsoDx = hx - sx
        const torsoDy = hy - sy
        const chestBotX = sx + torsoDx * effectiveHipRatio
        const chestBotY = sy + torsoDy * effectiveHipRatio + forwardLeanBoost
        minX = Math.min(minX, chestBotX - shoulderW * 0.45)
        maxX = Math.max(maxX, chestBotX + shoulderW * 0.45)
        minY = Math.min(minY, chestBotY - shoulderW * 0.15)
        maxY = Math.max(maxY, chestBotY)
      }
      if (!Number.isFinite(minX)) {
        minX = Math.min(sx, hx) - shoulderW * 0.6
        maxX = Math.max(sx, hx) + shoulderW * 0.6
      }
    } else {
      let downX = 0
      let downY = 1
      if (shMetrics.rawSpan >= 0.02 && lSh && rSh) {
        const dx = rSh.x - lSh.x
        const dy = rSh.y - lSh.y
        downX = -dy / shMetrics.rawSpan
        downY = dx / shMetrics.rawSpan
        if (downY < 0) {
          downX = -downX
          downY = -downY
        }
      }
      let effectiveDownRatio = shoulderDownRatio
      let forwardLeanBoost = 0
      if (!includeHips && verticalOffsetRatio != null) {
        const poseMeta = analyzeTorsoPoseMeta(lm, lSh, rSh, lHip, rHip, shoulderW, sx, sy, 0, 0, hipVis, canvas, cupSize)
        const vOffset = resolveVerticalOffset(verticalOffsetRatio, poseMeta.isInverted, poseMeta, 0.45)
        effectiveDownRatio = Math.max(0.32, (vOffset / 0.30) * 0.42 + 0.14)
        if (poseMeta.forwardLean > 0.01) {
          forwardLeanBoost = shoulderW * (0.15 * poseMeta.cupMultiplier * poseMeta.forwardLean)
        }
      }
      const estBotX = sx + downX * shoulderW * effectiveDownRatio
      const estBotY = sy + downY * shoulderW * effectiveDownRatio + forwardLeanBoost
      minX = Math.min(minX, estBotX - shoulderW * 0.5)
      maxX = Math.max(maxX, estBotX + shoulderW * 0.5)
      maxY = Math.max(maxY, estBotY)
    }

    minX = Math.max(0, minX - shoulderW * 0.14)
    maxX = Math.min(1, maxX + shoulderW * 0.14)
    minY = Math.max(0, minY)
    maxY = Math.min(1, maxY)

    const width = Math.max(0.08, maxX - minX)
    const height = Math.max(0.10, maxY - minY)
    const cx = Math.max(0, Math.min(1, (minX + maxX) * 0.5))
    const cy = Math.max(0, Math.min(1, (minY + maxY) * 0.5))

    const evalRes = evaluatePosePriority(lm, cx, cy, width, height, shVis, hipVis, shoulderW, lastCenter)

    entries.push({
      rank: evalRes.rank,
      item: {
        cx,
        cy,
        width,
        height,
        score: shVis,
        hasFace: evalRes.hasFace,
        isFacingCamera: evalRes.isFacingCamera,
        headBox,
        landmarks: lm,
        source: 'pose'
      }
    })
  }

  return pickBestCandidate(entries, avoidCenter, preferredCenter, sideConstraint)
}

function mergeHeadAndPartBoxes (poseResult, partBox, options = {}) {
  if (!poseResult || !poseResult.headBox || !partBox) return null
  const {
    maxHorizScale = 2.2,
    rejectAboveHead = true,
    bottomPad = 0,
    bottomTrimRatio = 0.05
  } = options
  const h = poseResult.headBox
  const bLeft = partBox.cx - partBox.width * 0.5
  const bRight = partBox.cx + partBox.width * 0.5
  const bTop = partBox.cy - partBox.height * 0.5
  const bBottom = partBox.cy + partBox.height * 0.5

  // 大きく離れた別人の部位と誤結合しないよう水平距離と上下関係をチェック
  const refSpan = Math.max(h.width, partBox.width, h.shoulderW || 0.18)
  if (Math.abs(partBox.cx - h.cx) > refSpan * maxHorizScale) return null
  if (rejectAboveHead && partBox.cy < h.y1 - 0.08) return null

  const x1 = Math.max(0, Math.min(h.x1, bLeft - 0.02))
  const x2 = Math.min(1, Math.max(h.x2, bRight + 0.02))
  const y1 = Math.max(0, Math.min(h.y1, bTop))
  const y2 = Math.min(1, Math.max(h.y2, bBottom - partBox.height * bottomTrimRatio + bottomPad))

  return {
    cx: (x1 + x2) * 0.5,
    cy: (y1 + y2) * 0.5,
    width: Math.max(0.08, x2 - x1),
    height: Math.max(0.10, y2 - y1),
    score: Math.max(poseResult.score || 0.5, partBox.score || 0.5),
    hasFace: poseResult.hasFace,
    isFacingCamera: poseResult.isFacingCamera,
    landmarks: poseResult.landmarks,
    candidates: poseResult.candidates,
    source: 'hybrid'
  }
}

/**
 * 骨格検出による頭・顔領域と ONNX による胸領域を統合し、頭から胸までを確実に収めるボックスを生成する
 */
export function mergeHeadAndBustBoxes (poseResult, bustBox) {
  return mergeHeadAndPartBoxes(poseResult, bustBox, {
    maxHorizScale: 2.2,
    rejectAboveHead: true,
    bottomPad: 0,
    bottomTrimRatio: 0.05
  })
}

/**
 * 骨格検出による頭・顔領域と ONNX によるVゾーン領域を統合し、頭から股までを確実に収めるボックスを生成する
 */
export function mergeHeadAndVzoneBoxes (poseResult, vzoneBox) {
  return mergeHeadAndPartBoxes(poseResult, vzoneBox, {
    maxHorizScale: 3.0,
    rejectAboveHead: false,
    bottomPad: 0.02,
    bottomTrimRatio: 0
  })
}

/**
 * 骨格検出によるトルソー領域（胸〜Vゾーン）を算出し、ONNXの胸・Vゾーン検出があれば統合して確実に収める
 */
export function mergeTorsoWithOnnxBoxes (poseResult, bustBox, vzoneBox) {
  if (!poseResult) return null
  let x1 = poseResult.cx - poseResult.width * 0.5
  let x2 = poseResult.cx + poseResult.width * 0.5
  let y1 = poseResult.cy - poseResult.height * 0.5
  let y2 = poseResult.cy + poseResult.height * 0.5
  let mergedAny = false
  let bestScore = poseResult.score || 0.5

  const refSpan = Math.max(poseResult.width || 0.18, 0.18)
  const includeBox = (box, maxHorizScale, padTop, padBottom) => {
    if (!box) return
    if (Math.abs(box.cx - poseResult.cx) > refSpan * maxHorizScale) return
    x1 = Math.max(0, Math.min(x1, box.cx - box.width * 0.5 - 0.02))
    x2 = Math.min(1, Math.max(x2, box.cx + box.width * 0.5 + 0.02))
    y1 = Math.max(0, Math.min(y1, box.cy - box.height * 0.5 - padTop))
    y2 = Math.min(1, Math.max(y2, box.cy + box.height * 0.5 + padBottom))
    bestScore = Math.max(bestScore, box.score || 0.5)
    mergedAny = true
  }

  includeBox(bustBox, 2.2, 0.02, 0)
  includeBox(vzoneBox, 2.8, 0, 0.02)
  if (!mergedAny) return null

  // 骨格が2人並走を1人に統合してしまった場合でも、ONNXの胸/Vゾーン候補が左右に分離していれば候補を補完する
  const baseCandidates = Array.isArray(poseResult.candidates) ? poseResult.candidates.slice() : []
  const onnxPool = []
  const pushOnnx = (box) => {
    if (!box || !Array.isArray(box.candidates)) return
    for (let i = 0; i < box.candidates.length; i++) {
      const c = box.candidates[i]
      if (c && (c.score || 0) >= 0.35) onnxPool.push(c)
    }
  }
  pushOnnx(bustBox)
  pushOnnx(vzoneBox)
  if (onnxPool.length > 0) {
    onnxPool.sort((a, b) => a.cx - b.cx)
    const clusters = []
    for (let i = 0; i < onnxPool.length; i++) {
      const c = onnxPool[i]
      const last = clusters.length > 0 ? clusters[clusters.length - 1] : null
      if (last && Math.abs(c.cx - last.cx) < 0.14) {
        last.items.push(c)
        last.cx = last.items.reduce((s, it) => s + it.cx, 0) / last.items.length
      } else {
        clusters.push({ cx: c.cx, items: [c] })
      }
    }
    for (let i = 0; i < clusters.length; i++) {
      const cl = clusters[i]
      const alreadyCovered = baseCandidates.some(p => Math.abs(p.cx - cl.cx) < 0.14)
      if (alreadyCovered) continue
      let cx1 = Infinity
      let cx2 = -Infinity
      let cy1 = Infinity
      let cy2 = -Infinity
      let maxScore = 0
      for (let j = 0; j < cl.items.length; j++) {
        const it = cl.items[j]
        const w = it.width || 0.12
        const h = it.height || 0.12
        cx1 = Math.min(cx1, it.cx - w * 0.5)
        cx2 = Math.max(cx2, it.cx + w * 0.5)
        cy1 = Math.min(cy1, it.cy - h * 0.5)
        cy2 = Math.max(cy2, it.cy + h * 0.5)
        if ((it.score || 0) > maxScore) maxScore = it.score || 0
      }
      baseCandidates.push({
        cx: (cx1 + cx2) * 0.5,
        cy: (cy1 + cy2) * 0.5,
        width: Math.max(0.12, cx2 - cx1),
        height: Math.max(0.18, cy2 - cy1),
        score: maxScore,
        source: 'hybrid',
        landmarks: null
      })
    }
    baseCandidates.sort((a, b) => a.cx - b.cx)
  }

  return {
    cx: (x1 + x2) * 0.5,
    cy: (y1 + y2) * 0.5,
    width: Math.max(0.08, x2 - x1),
    height: Math.max(0.10, y2 - y1),
    score: bestScore,
    hasFace: poseResult.hasFace,
    isFacingCamera: poseResult.isFacingCamera,
    landmarks: poseResult.landmarks,
    candidates: baseCandidates,
    source: 'hybrid'
  }
}

/**
 * 骨格検出によるトルソー領域（胸〜Vゾーン）を単独で算出する
 */
export async function detectTorsoByPose (canvas, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null, hintMidX = null) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  const poses = await detectPosesWithTouchingFallback(canvas, hintMidX)
  if (poses.length === 0) return null

  const entries = []

  for (let i = 0; i < poses.length; i++) {
    const lm = poses[i]
    if (!lm || lm.length < 25) continue

    const shMetrics = resolvePairMetrics(lm, 11, 12, 0.22, 0.40)
    const hipMetrics = resolvePairMetrics(lm, 23, 24, 0.22, 0.40)
    if (!shMetrics.valid && !hipMetrics.valid) continue

    const shVis = shMetrics.valid ? shMetrics.score : 0
    const hipVis = hipMetrics.valid ? hipMetrics.score : 0
    const shoulderW = shMetrics.valid
      ? resolveEffectiveShoulderWidth(lm, shMetrics, hipMetrics)
      : Math.max(hipMetrics.rawSpan * 1.25, 0.08)
    if (shoulderW < 0.025) continue

    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity

    if (shMetrics.valid && hipMetrics.valid) {
      const sx = shMetrics.cx
      const sy = shMetrics.cy
      const hx = hipMetrics.cx
      const hy = hipMetrics.cy
      const torsoDx = hx - sx
      const torsoDy = hy - sy
      const torsoH = Math.hypot(torsoDx, torsoDy)
      const hipW = Math.max(hipMetrics.rawSpan, torsoH * 0.42, shoulderW * 0.72)

      // 胸の上端（肩ラインより少し下）〜 Vゾーン下端（腰より下）を収める
      const chestTopX = sx + torsoDx * 0.14
      const chestTopY = sy + torsoDy * 0.14
      let vBottomX = hx
      let vBottomY = hy + hipW * 0.52
      if (torsoH > 0.02) {
        const downX = torsoDx / torsoH
        const downY = torsoDy / torsoH
        vBottomX = hx + downX * hipW * 0.52
        vBottomY = hy + downY * hipW * 0.52
      }
      const spanW = Math.max(shoulderW * 0.52, hipW * 0.65)
      minX = Math.min(chestTopX, vBottomX) - spanW
      maxX = Math.max(chestTopX, vBottomX) + spanW
      minY = Math.min(chestTopY, vBottomY)
      maxY = Math.max(chestTopY, vBottomY)
    } else if (shMetrics.valid) {
      const sx = shMetrics.cx
      const sy = shMetrics.cy
      let downX = 0
      let downY = 1
      if (shMetrics.rawSpan >= 0.02 && shMetrics.pA && shMetrics.pB) {
        const dx = shMetrics.pB.x - shMetrics.pA.x
        const dy = shMetrics.pB.y - shMetrics.pA.y
        downX = -dy / shMetrics.rawSpan
        downY = dx / shMetrics.rawSpan
        if (downY < 0) {
          downX = -downX
          downY = -downY
        }
      }
      const topX = sx + downX * shoulderW * 0.22
      const topY = sy + downY * shoulderW * 0.22
      const botX = sx + downX * shoulderW * 1.48
      const botY = sy + downY * shoulderW * 1.48
      minX = Math.min(topX, botX) - shoulderW * 0.52
      maxX = Math.max(topX, botX) + shoulderW * 0.52
      minY = Math.min(topY, botY)
      maxY = Math.max(topY, botY)
    } else {
      // 腰のみ見えている場合は上方向へ胸位置まで外挿
      const hx = hipMetrics.cx
      const hy = hipMetrics.cy
      const hipW = Math.max(hipMetrics.rawSpan, 0.08)
      minX = hx - hipW * 0.72
      maxX = hx + hipW * 0.72
      minY = hy - hipW * 1.35
      maxY = hy + hipW * 0.55
    }

    minX = Math.max(0, minX)
    maxX = Math.min(1, maxX)
    minY = Math.max(0, minY)
    maxY = Math.min(1, maxY)

    const width = Math.max(0.08, maxX - minX)
    const height = Math.max(0.10, maxY - minY)
    const cx = Math.max(0, Math.min(1, (minX + maxX) * 0.5))
    const cy = Math.max(0, Math.min(1, (minY + maxY) * 0.5))
    const baseScore = Math.max(shVis, hipVis)
    const evalRes = evaluatePosePriority(lm, cx, cy, width, height, shVis, hipVis, shoulderW, lastCenter)

    entries.push({
      rank: evalRes.rank,
      item: {
        cx,
        cy,
        width,
        height,
        score: baseScore,
        hasFace: evalRes.hasFace,
        isFacingCamera: evalRes.isFacingCamera,
        landmarks: lm,
        source: 'pose'
      }
    })
  }

  return pickBestCandidate(entries, avoidCenter, preferredCenter, sideConstraint)
}

export async function detectUpperBodyByPose (canvas, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  return detectUpperRangeByPose(canvas, lastCenter, {
    includeElbows: true,
    includeHips: true,
    torsoHipRatio: 0.88,
    shoulderDownRatio: 1.15,
    avoidCenter,
    preferredCenter,
    sideConstraint
  })
}

export async function detectBustTopByPose (canvas, lastCenter = null, verticalOffsetRatio = 0.45, cupSize = '', avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  return detectUpperRangeByPose(canvas, lastCenter, {
    includeElbows: false,
    includeHips: false,
    torsoHipRatio: 0.61,
    shoulderDownRatio: 0.77,
    verticalOffsetRatio,
    cupSize,
    avoidCenter,
    preferredCenter,
    sideConstraint
  })
}

export async function detectBodyByPose (canvas, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  const poses = await detectPosesWithTouchingFallback(canvas)
  if (poses.length === 0) return null

  const entries = []

  for (let i = 0; i < poses.length; i++) {
    const lm = poses[i]
    if (!lm || lm.length < 25) continue

    const shMetrics = resolvePairMetrics(lm, 11, 12, 0.22, 0.40)
    if (!shMetrics.valid) continue
    const lSh = shMetrics.pA
    const rSh = shMetrics.pB
    const shVis = shMetrics.score

    const hipMetrics = resolvePairMetrics(lm, 23, 24, 0.22, 0.40)
    const lHip = hipMetrics.pA
    const rHip = hipMetrics.pB
    const hipVis = hipMetrics.valid ? hipMetrics.score : 0

    const shoulderW = resolveEffectiveShoulderWidth(lm, shMetrics, hipMetrics)
    if (shoulderW < 0.025) continue

    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    let validPts = 0

    for (let k = 0; k < lm.length; k++) {
      const p = lm[k]
      if (!p) continue
      const vis = p.visibility ?? 0
      if (vis < 0.25) continue
      if (p.x < -0.2 || p.x > 1.2 || p.y < -0.2 || p.y > 1.2) continue
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.y < minY) minY = p.y
      if (p.y > maxY) maxY = p.y
      validPts++
    }

    if (validPts < 4) continue

    // 頭頂・足元・左右の余白を加えて全身が画面に収まるバウンディングボックスを作る
    const headMargin = shoulderW * 0.65
    const footMargin = shoulderW * 0.28
    const sideMargin = shoulderW * 0.25

    minX = Math.max(0, minX - sideMargin)
    maxX = Math.min(1, maxX + sideMargin)
    minY = Math.max(0, minY - headMargin)
    maxY = Math.min(1, maxY + footMargin)

    const bodyWidth = Math.max(0.08, maxX - minX)
    const bodyHeight = Math.max(0.15, maxY - minY)
    const cx = Math.max(0, Math.min(1, (minX + maxX) * 0.5))
    const cy = Math.max(0, Math.min(1, (minY + maxY) * 0.5))

    const evalRes = evaluatePosePriority(lm, cx, cy, bodyWidth, bodyHeight, shVis, hipVis, shoulderW, lastCenter)

    entries.push({
      rank: evalRes.rank,
      item: {
        cx,
        cy,
        width: bodyWidth,
        height: bodyHeight,
        score: shVis,
        hasFace: evalRes.hasFace,
        isFacingCamera: evalRes.isFacingCamera,
        landmarks: lm,
        source: 'pose'
      }
    })
  }

  return pickBestCandidate(entries, avoidCenter, preferredCenter, sideConstraint)
}

export async function detectVzoneByPose (canvas, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  const poses = await detectPosesWithTouchingFallback(canvas)
  if (poses.length === 0) return null

  const entries = []

  for (let i = 0; i < poses.length; i++) {
    const lm = poses[i]
    if (!lm || lm.length < 27) continue

    const hipMetrics = resolvePairMetrics(lm, 23, 24, 0.22, 0.40)
    const shMetrics = resolvePairMetrics(lm, 11, 12, 0.22, 0.40)
    const lHip = hipMetrics.pA
    const rHip = hipMetrics.pB
    const lSh = shMetrics.pA
    const rSh = shMetrics.pB
    const hipVis = hipMetrics.valid ? hipMetrics.score : 0
    const shVis = shMetrics.valid ? shMetrics.score : 0
    const inBounds = isLandmarkInBounds

    // A. 腰が検出できている場合は腰・膝ランドマークから算出
    if (hipMetrics.valid) {
      const hx = hipMetrics.cx
      const hy = hipMetrics.cy
      const kneeMetrics = resolvePairMetrics(lm, 25, 26, 0.22, 0.35)
      let fallbackHipW = 0
      if (kneeMetrics.valid) {
        fallbackHipW = Math.max(fallbackHipW, Math.hypot(kneeMetrics.cx - hx, kneeMetrics.cy - hy) * 0.45)
      }
      if (shMetrics.valid) {
        fallbackHipW = Math.max(fallbackHipW, Math.hypot(hx - shMetrics.cx, hy - shMetrics.cy) * 0.42)
      }
      const hipW = Math.max(hipMetrics.rawSpan, fallbackHipW)
      if (hipW < 0.025) continue

      const kneeVis = kneeMetrics.valid ? kneeMetrics.score : 0

      let cx = hx
      let cy = hy + hipW * 0.32
      let thighLen = hipW * 1.1

      if (kneeMetrics.valid) {
        const kx = kneeMetrics.cx
        const ky = kneeMetrics.cy
        const len = Math.hypot(kx - hx, ky - hy)
        if (len > 0.02) {
          const legDirX = (kx - hx) / len
          const legDirY = (ky - hy) / len
          thighLen = len
          if (legDirY < 0) {
            // 両足が付け根から上方向に向いているときは、お尻・Vゾーン側（下方向）へ補正する
            const upFactor = -legDirY
            cx = hx + legDirX * hipW * 0.06
            cy = hy + hipW * (0.32 + 0.22 * upFactor)
          } else {
            cx = hx + legDirX * hipW * 0.32
            cy = hy + legDirY * hipW * 0.32
          }
        }
      } else if (shMetrics.valid) {
        const sx = shMetrics.cx
        const sy = shMetrics.cy
        const len = Math.hypot(hx - sx, hy - sy)
        if (len > 0.02) {
          const downX = (hx - sx) / len
          const downY = (hy - sy) / len
          cx = hx + downX * hipW * 0.32
          cy = hy + downY * hipW * 0.32
        }
      }

      cx = Math.max(0, Math.min(1, cx))
      cy = Math.max(0, Math.min(1, cy))
      const vWidth = Math.max(0.06, Math.min(0.85, hipW * 1.55))
      const vHeight = Math.max(0.06, Math.min(0.85, Math.max(hipW * 1.15, thighLen * 0.45)))

      const shoulderW = shMetrics.valid ? resolveEffectiveShoulderWidth(lm, shMetrics, hipMetrics) : 0
      const evalRes = evaluatePosePriority(lm, cx, cy, vWidth, vHeight, shVis, hipVis, shoulderW, lastCenter, hipW)

      entries.push({
        rank: evalRes.rank,
        item: {
          cx,
          cy,
          width: vWidth,
          height: vHeight,
          score: hipVis,
          hasDirectHip: true,
          hasFace: evalRes.hasFace,
          isFacingCamera: evalRes.isFacingCamera,
          landmarks: lm,
          source: 'pose'
        }
      })
      continue
    }

    // B. 股(腰)が検出できなくても、顔と肩が検出されている場合は顔→肩の延長から股位置を推測する
    const sxTmp = shMetrics.valid ? shMetrics.cx : 0.5
    const syTmp = shMetrics.valid ? shMetrics.cy : 1.0
    const faceCloseup = getFaceCloseupInfo(lm, shVis, hipVis, sxTmp, syTmp, 1.1)
    if (faceCloseup) {
      const shoulderW = shMetrics.valid ? resolveEffectiveShoulderWidth(lm, shMetrics, hipMetrics) : 0
      const evalRes = evaluatePosePriority(lm, faceCloseup.cx, faceCloseup.cy, faceCloseup.width, faceCloseup.height, shVis, hipVis, shoulderW, lastCenter, 0)
      entries.push({
        rank: evalRes.rank,
        item: {
          cx: faceCloseup.cx,
          cy: faceCloseup.cy,
          width: faceCloseup.width,
          height: faceCloseup.height,
          score: faceCloseup.score,
          hasFace: true,
          isFacingCamera: evalRes.isFacingCamera,
          isFaceCloseup: true,
          landmarks: lm,
          source: 'pose'
        }
      })
      continue
    }

    if (!shMetrics.valid) continue
    const sx = shMetrics.cx
    const sy = shMetrics.cy
    const shoulderW = resolveEffectiveShoulderWidth(lm, shMetrics, hipMetrics)
    if (shoulderW < 0.025) continue

    const faceIndices = [0, 2, 5, 9, 10]
    let fxSum = 0
    let fySum = 0
    let fVisSum = 0
    let fCount = 0
    for (let f = 0; f < faceIndices.length; f++) {
      const fp = lm[faceIndices[f]]
      if (!fp) continue
      const fVis = fp.visibility ?? 0
      if (fVis >= 0.35 && inBounds(fp)) {
        fxSum += fp.x
        fySum += fp.y
        fVisSum += fVis
        fCount++
      }
    }
    if (fCount === 0) continue

    const fx = fxSum / fCount
    const fy = fySum / fCount
    const avgFaceVis = fVisSum / fCount

    let torsoX = sx - fx
    let torsoY = sy - fy
    const faceToShLen = Math.hypot(torsoX, torsoY)
    if (faceToShLen >= shoulderW * 0.12) {
      torsoX /= faceToShLen
      torsoY /= faceToShLen
    } else {
      // 顔と肩が近接している場合は肩ラインの法線のうち顔と反対側を使用
      if (shMetrics.rawSpan >= 0.02 && lSh && rSh) {
        const dx = rSh.x - lSh.x
        const dy = rSh.y - lSh.y
        torsoX = -dy / shMetrics.rawSpan
        torsoY = dx / shMetrics.rawSpan
        if ((fx - sx) * torsoX + (fy - sy) * torsoY > 0) {
          torsoX = -torsoX
          torsoY = -torsoY
        }
      } else {
        torsoX = 0
        torsoY = 1
      }
    }

    const cx = Math.max(0, Math.min(1, sx + torsoX * shoulderW * 1.85))
    const cy = Math.max(0, Math.min(1, sy + torsoY * shoulderW * 1.85))
    const vWidth = Math.max(0.06, Math.min(0.85, shoulderW * 1.15))
    const vHeight = Math.max(0.06, Math.min(0.85, shoulderW * 0.90))

    const evalRes = evaluatePosePriority(lm, cx, cy, vWidth, vHeight, shVis, 0, shoulderW, lastCenter)
    entries.push({
      rank: evalRes.rank,
      item: {
        cx,
        cy,
        width: vWidth,
        height: vHeight,
        score: Math.min(shVis, avgFaceVis),
        landmarks: lm,
        source: 'pose'
      }
    })
  }

  return pickBestCandidate(entries, avoidCenter, preferredCenter, sideConstraint)
}

/**
 * 画像内のすべての顔を FaceDetector で検出し、バストアップポートレート（234x300, 比率 0.78）で切り出した Data URL 一覧を返す
 * @param {HTMLImageElement|HTMLCanvasElement} imageSource
 * @param {Object} [options]
 * @param {number} [options.outputWidth=234] 出力幅(px)
 * @param {number} [options.outputHeight=300] 出力高さ(px)
 * @param {number} [options.widthScale=2.15] 顔サイズに対する切り出し幅倍率
 * @param {number} [options.topOffsetScale=0.52] 顔上端に対する上方向余白倍率
 * @param {number} [options.minScore=0.45] 最小信頼度
 * @param {number} [options.quality=0.92] JPEG品質
 * @returns {Promise<Array<{ dataUrl: string, score: number, box: { x: number, y: number, width: number, height: number } }>>}
 */
export async function extractFaceCropsFromImage (imageSource, options = {}) {
  if (!imageSource) return []
  const imgW = imageSource.naturalWidth || imageSource.width || 0
  const imgH = imageSource.naturalHeight || imageSource.height || 0
  if (imgW === 0 || imgH === 0) return []

  const outputWidth = options.outputWidth || 234
  const outputHeight = options.outputHeight || 300
  const aspectRatio = outputWidth / outputHeight // 0.78
  const widthScale = options.widthScale || 2.15
  const topOffsetScale = options.topOffsetScale != null ? options.topOffsetScale : 0.52
  const minScore = options.minScore != null ? options.minScore : 0.45
  const quality = options.quality || 0.92

  const detector = await getFaceDetector()
  const result = detector.detect(imageSource)
  const detections = result && Array.isArray(result.detections) ? result.detections : []
  if (detections.length === 0) return []

  const crops = []
  const outCanvas = document.createElement('canvas')
  outCanvas.width = outputWidth
  outCanvas.height = outputHeight
  const ctx = outCanvas.getContext('2d')
  if (!ctx) return []

  for (let i = 0; i < detections.length; i++) {
    const det = detections[i]
    const box = det.boundingBox
    if (!box || box.width <= 0 || box.height <= 0) continue

    const score = (det.categories && det.categories[0] && typeof det.categories[0].score === 'number')
      ? det.categories[0].score
      : 0
    if (score < minScore) continue

    const faceRef = Math.max(box.width, box.height)
    let cropW = faceRef * widthScale
    let cropH = cropW / aspectRatio

    // 元画像サイズを超えないようにアスペクト比を保ったまま縮小
    const fitScale = Math.min(1, imgW / cropW, imgH / cropH)
    cropW *= fitScale
    cropH *= fitScale
    if (cropW < 16 || cropH < 16) continue

    const cx = box.originX + box.width * 0.5
    const desiredTop = box.originY - box.height * topOffsetScale * fitScale
    const sx = Math.max(0, Math.min(imgW - cropW, cx - cropW * 0.5))
    const sy = Math.max(0, Math.min(imgH - cropH, desiredTop))

    ctx.clearRect(0, 0, outputWidth, outputHeight)
    ctx.drawImage(imageSource, sx, sy, cropW, cropH, 0, 0, outputWidth, outputHeight)
    const dataUrl = outCanvas.toDataURL('image/jpeg', quality)

    crops.push({
      dataUrl,
      score,
      box: {
        x: Math.round(sx),
        y: Math.round(sy),
        width: Math.round(cropW),
        height: Math.round(cropH)
      }
    })
  }

  return crops
}

function getVisibleLandmarks (lm, indices, minVis = 0.35) {
  const out = []
  for (let i = 0; i < indices.length; i++) {
    const p = lm[indices[i]]
    if (p && (p.visibility == null || p.visibility >= minVis)) {
      out.push(p)
    }
  }
  return out
}

function renderBodyCropCandidate (imageSource, imgW, imgH, centerXNorm, topNorm, bottomNorm, aspectRatio, minOutW, minOutH, quality) {
  const rawH = (bottomNorm - topNorm) * imgH
  if (rawH < 80) return null

  let cropH = rawH
  let cropW = cropH * aspectRatio
  const fitScale = Math.min(1, imgW / cropW, imgH / cropH)
  cropW *= fitScale
  cropH *= fitScale

  if (cropW < 60 || cropH < 80) return null

  const sx = Math.max(0, Math.min(imgW - cropW, centerXNorm * imgW - cropW * 0.5))
  const sy = Math.max(0, Math.min(imgH - cropH, topNorm * imgH))

  const outW = Math.max(minOutW, Math.round(cropW))
  const outH = Math.max(minOutH, Math.round(cropH))

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  ctx.drawImage(imageSource, sx, sy, cropW, cropH, 0, 0, outW, outH)
  const dataUrl = canvas.toDataURL('image/jpeg', quality)

  return {
    dataUrl,
    width: outW,
    height: outH,
    box: {
      x: Math.round(sx),
      y: Math.round(sy),
      width: Math.round(cropW),
      height: Math.round(cropH)
    }
  }
}

/**
 * 画像内のすべての人物を PoseLandmarker で検出し、「腰上」「膝上」の BODY 画像（比率 0.75, 最小 720x960）を切り出す
 * @param {HTMLImageElement|HTMLCanvasElement} imageSource
 * @param {Object} [options]
 * @returns {Promise<Array<{ type: 'waist'|'knee', label: string, dataUrl: string, width: number, height: number, score: number, box: Object }>>}
 */
export async function extractBodyCropsFromImage (imageSource, options = {}) {
  if (!imageSource) return []
  const imgW = imageSource.naturalWidth || imageSource.width || 0
  const imgH = imageSource.naturalHeight || imageSource.height || 0
  if (imgW === 0 || imgH === 0) return []

  const aspectRatio = options.aspectRatio || 0.75
  const minOutW = options.minWidth || 720
  const minOutH = options.minHeight || 960
  const quality = options.quality || 0.92

  const poseLandmarker = await getPoseLandmarker()
  const result = poseLandmarker.detect(imageSource)
  const poses = result && Array.isArray(result.landmarks) ? result.landmarks : []
  if (poses.length === 0) return []

  const candidates = []

  for (let i = 0; i < poses.length; i++) {
    const lm = poses[i]
    if (!Array.isArray(lm) || lm.length < 27) continue

    const shoulders = getVisibleLandmarks(lm, [11, 12], 0.35)
    const heads = getVisibleLandmarks(lm, [0, 2, 5, 7, 8], 0.35)
    if (shoulders.length === 0 || heads.length === 0) continue

    const shoulderY = shoulders.reduce((s, p) => s + p.y, 0) / shoulders.length
    const shoulderX = shoulders.reduce((s, p) => s + p.x, 0) / shoulders.length
    const headMinY = Math.min(...heads.map(p => p.y))
    const headX = heads.reduce((s, p) => s + p.x, 0) / heads.length

    if (headMinY >= shoulderY) continue
    const headToShoulder = Math.max(0.035, shoulderY - headMinY)
    const headTopY = Math.max(0, headMinY - headToShoulder * 0.7)

    const avgVis = [...shoulders, ...heads].reduce((s, p) => s + (p.visibility != null ? p.visibility : 0.7), 0) / (shoulders.length + heads.length)

    // 腰上 (waist-up): 肩(11,12)と腰(23,24)が画面内に収まっている場合
    const hips = getVisibleLandmarks(lm, [23, 24], 0.3)
    if (hips.length > 0) {
      const hipY = hips.reduce((s, p) => s + p.y, 0) / hips.length
      const hipX = hips.reduce((s, p) => s + p.x, 0) / hips.length
      if (hipY > shoulderY && hipY <= 1.02) {
        const torsoH = hipY - shoulderY
        const waistBottomY = Math.min(1, hipY + torsoH * 0.12)
        const centerX = (shoulderX * 0.5 + hipX * 0.3 + headX * 0.2)
        const rendered = renderBodyCropCandidate(
          imageSource, imgW, imgH, centerX, headTopY, waistBottomY, aspectRatio, minOutW, minOutH, quality
        )
        if (rendered) {
          candidates.push({
            type: 'waist',
            label: '腰上',
            score: avgVis,
            ...rendered
          })
        }
      }
    }

    // 膝上 (knee-up): 膝(25,26)が画面内に収まっている場合
    const knees = getVisibleLandmarks(lm, [25, 26], 0.3)
    if (knees.length > 0) {
      const kneeY = knees.reduce((s, p) => s + p.y, 0) / knees.length
      const kneeX = knees.reduce((s, p) => s + p.x, 0) / knees.length
      if (kneeY > shoulderY && kneeY <= 1.02) {
        const refLen = kneeY - shoulderY
        const kneeBottomY = Math.min(1, kneeY + refLen * 0.06)
        const centerX = (shoulderX * 0.45 + kneeX * 0.35 + headX * 0.2)
        const rendered = renderBodyCropCandidate(
          imageSource, imgW, imgH, centerX, headTopY, kneeBottomY, aspectRatio, minOutW, minOutH, quality
        )
        if (rendered) {
          candidates.push({
            type: 'knee',
            label: '膝上',
            score: avgVis,
            ...rendered
          })
        }
      }
    }
  }

  return candidates
}

function yieldToIdle (delayMs = 180) {
  return new Promise(resolve => {
    setTimeout(() => {
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => resolve(), { timeout: 600 })
      } else {
        resolve()
      }
    }, delayMs)
  })
}

function createWarmupCanvas () {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 64
  const ctx = c.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, 64, 64)
  }
  return c
}

/**
 * 追従モードの初回起動時カクツキを防ぐため、MediaPipe WASM・各モデルのロードおよび
 * 初回GPUシェーダーコンパイル用のダミー推論をアイドル時間に段階的に事前実行する。
 */
/**
 * 背面補正用: BlazeFace で顔が検出できない後頭部シーンにおいて、
 * MediaPipe Pose の両肩 (11,12)・両耳 (7,8)・鼻 (0) から頭部領域を推定する。
 */
export async function detectBackOfHeadByPose (canvas, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  const landmarker = await getPoseLandmarker()
  if (!landmarker) return null
  const result = landmarker.detect(canvas)
  const poses = result && Array.isArray(result.landmarks) ? result.landmarks : []
  if (poses.length === 0) return null

  const candidates = []
  for (let i = 0; i < poses.length; i++) {
    const lm = poses[i]
    if (!Array.isArray(lm) || lm.length < 13) continue
    const lSh = lm[11]
    const rSh = lm[12]
    const lShVis = lSh ? (lSh.visibility ?? 0) : 0
    const rShVis = rSh ? (rSh.visibility ?? 0) : 0
    if (lShVis < 0.25 && rShVis < 0.25) continue

    const shX = (lShVis >= 0.25 && rShVis >= 0.25) ? (lSh.x + rSh.x) * 0.5 : (lShVis >= 0.25 ? lSh.x : rSh.x)
    const shY = (lShVis >= 0.25 && rShVis >= 0.25) ? (lSh.y + rSh.y) * 0.5 : (lShVis >= 0.25 ? lSh.y : rSh.y)
    const shoulderW = (lShVis >= 0.25 && rShVis >= 0.25)
      ? Math.max(0.06, Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y))
      : 0.18

    const lEar = lm[7]
    const rEar = lm[8]
    const lEarVis = lEar ? (lEar.visibility ?? 0) : 0
    const rEarVis = rEar ? (rEar.visibility ?? 0) : 0

    let headCx = shX
    let headCy = shY - shoulderW * 0.48
    let headSize = Math.max(0.08, Math.min(0.45, shoulderW * 0.56))
    let score = Math.min(lShVis, rShVis) * 0.7

    if (lEarVis >= 0.25 || rEarVis >= 0.25) {
      headCx = (lEarVis >= 0.25 && rEarVis >= 0.25) ? (lEar.x + rEar.x) * 0.5 : (lEarVis >= 0.25 ? lEar.x : rEar.x)
      headCy = (lEarVis >= 0.25 && rEarVis >= 0.25) ? (lEar.y + rEar.y) * 0.5 : (lEarVis >= 0.25 ? lEar.y : rEar.y)
      if (lEarVis >= 0.25 && rEarVis >= 0.25) {
        const earSpan = Math.hypot(lEar.x - rEar.x, lEar.y - rEar.y)
        headSize = Math.max(0.08, Math.min(0.45, Math.max(earSpan * 1.45, shoulderW * 0.48)))
        score = Math.max(score, (lEarVis + rEarVis) * 0.5)
      }
    }

    if (headCx < -0.05 || headCx > 1.05 || headCy < -0.05 || headCy > 1.05) continue
    candidates.push({
      cx: Math.max(0, Math.min(1, headCx)),
      cy: Math.max(0, Math.min(1, headCy)),
      width: headSize,
      height: headSize,
      score,
      landmarks: lm,
      isBackView: true,
      source: 'pose-head-back'
    })
  }

  if (candidates.length === 0) return null
  if (sideConstraint === 'left') {
    const lefts = candidates.filter(c => c.cx <= 0.55)
    if (lefts.length > 0) candidates.splice(0, candidates.length, ...lefts)
  } else if (sideConstraint === 'right') {
    const rights = candidates.filter(c => c.cx >= 0.45)
    if (rights.length > 0) candidates.splice(0, candidates.length, ...rights)
  }

  let best = candidates[0]
  let bestMetric = -Infinity
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]
    let metric = c.score
    if (avoidCenter && Math.hypot(c.cx - avoidCenter.cx, c.cy - avoidCenter.cy) < 0.16) {
      metric -= 0.5
    }
    const anchor = preferredCenter || lastCenter
    if (anchor) {
      metric -= Math.hypot(c.cx - anchor.cx, c.cy - anchor.cy) * 0.8
    }
    if (metric > bestMetric) {
      bestMetric = metric
      best = c
    }
  }
  return best
}

export function warmupFaceTrackerModels () {
  if (warmupPromise) return warmupPromise
  warmupPromise = (async () => {
    const dummy = createWarmupCanvas()
    try {
      await getVision()
    } catch (_) {
      return
    }

    await yieldToIdle(180)
    try {
      const detector = await getFaceDetector()
      if (detector && dummy) {
        await yieldToIdle(80)
        detector.detect(dummy)
      }
    } catch (_) {
      // ignore warmup errors
    }

    await yieldToIdle(220)
    try {
      const landmarker = await getPoseLandmarker()
      if (landmarker && dummy) {
        await yieldToIdle(80)
        landmarker.detect(dummy)
      }
    } catch (_) {
      // ignore warmup errors
    }

    await yieldToIdle(220)
    try {
      const embedder = await getImageEmbedder()
      if (embedder && dummy) {
        await yieldToIdle(80)
        embedder.embed(dummy)
      }
    } catch (_) {
      // ignore warmup errors
    }
  })()
  return warmupPromise
}
