import { FilesetResolver, FaceDetector, PoseLandmarker } from '@mediapipe/tasks-vision'

let visionPromise = null
let detectorPromise = null
let posePromise = null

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
        minDetectionConfidence: 0.45
      })
    } catch (e) {
      return await FaceDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ui/mediapipe/blaze_face_short_range.tflite',
          delegate: 'CPU'
        },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.45
      })
    }
  })().catch(err => {
    detectorPromise = null
    throw err
  })
  return detectorPromise
}

export async function getPoseLandmarker () {
  if (posePromise) return posePromise
  posePromise = (async () => {
    const vision = await getVision()
    try {
      return await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ui/mediapipe/pose_landmarker_lite.task',
          delegate: 'GPU'
        },
        runningMode: 'IMAGE',
        numPoses: 3,
        minPoseDetectionConfidence: 0.35,
        minPosePresenceConfidence: 0.35
      })
    } catch (e) {
      return await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ui/mediapipe/pose_landmarker_lite.task',
          delegate: 'CPU'
        },
        runningMode: 'IMAGE',
        numPoses: 3,
        minPoseDetectionConfidence: 0.35,
        minPosePresenceConfidence: 0.35
      })
    }
  })().catch(err => {
    posePromise = null
    throw err
  })
  return posePromise
}

export async function detectBestFace (canvas, lastCenter = null) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  const detector = await getFaceDetector()
  const result = detector.detect(canvas)
  const detections = result && Array.isArray(result.detections) ? result.detections : []
  if (detections.length === 0) return null

  const w = canvas.width
  const h = canvas.height
  let best = null
  let bestRank = -Infinity

  for (let i = 0; i < detections.length; i++) {
    const det = detections[i]
    const box = det.boundingBox
    if (!box || box.width <= 0 || box.height <= 0) continue

    const nw = box.width / w
    const nh = box.height / h
    const cx = (box.originX + box.width * 0.5) / w
    const cy = (box.originY + box.height * 0.5) / h
    const score = (det.categories && det.categories[0] && det.categories[0].score) || 0.5

    // 面積と信頼度をベースに、前回の顔位置に近い候補を優先する
    let rank = score + Math.sqrt(nw * nh) * 1.2
    if (lastCenter) {
      const dist = Math.hypot(cx - lastCenter.cx, cy - lastCenter.cy)
      rank -= dist * 1.8
    }

    if (rank > bestRank) {
      bestRank = rank
      best = { cx, cy, width: nw, height: nh, score, source: 'face' }
    }
  }

  return best
}

export async function detectBustByPose (canvas, lastCenter = null, verticalOffsetRatio = 0.30) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  const landmarker = await getPoseLandmarker()
  const result = landmarker.detect(canvas)
  const poses = result && Array.isArray(result.landmarks) ? result.landmarks : []
  if (poses.length === 0) return null

  const vOffset = Math.max(0.10, Math.min(0.55, Number(verticalOffsetRatio) || 0.30))
  let best = null
  let bestRank = -Infinity

  for (let i = 0; i < poses.length; i++) {
    const lm = poses[i]
    if (!lm || lm.length < 25) continue

    const lSh = lm[11]
    const rSh = lm[12]
    if (!lSh || !rSh) continue

    const shVis = Math.min(lSh.visibility ?? 1, rSh.visibility ?? 1)
    if (shVis < 0.30) continue

    // 広角検出パスでは肩が少し端にかかっても高精度に外挿できるため余裕を持たせる
    const inBounds = (p) => p.x >= -0.15 && p.x <= 1.15 && p.y >= -0.15 && p.y <= 1.15
    if (!inBounds(lSh) || !inBounds(rSh)) continue

    const sx = (lSh.x + rSh.x) * 0.5
    const sy = (lSh.y + rSh.y) * 0.5
    const shoulderW = Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y)
    if (shoulderW < 0.03) continue

    const lHip = lm[23]
    const rHip = lm[24]
    const hipVis = lHip && rHip ? Math.min(lHip.visibility ?? 0, rHip.visibility ?? 0) : 0

    let cx, cy, bustHeight
    if (hipVis >= 0.30) {
      const hx = (lHip.x + rHip.x) * 0.5
      const hy = (lHip.y + rHip.y) * 0.5
      cx = sx + (hx - sx) * vOffset
      cy = sy + (hy - sy) * vOffset
      const torsoH = Math.hypot(hx - sx, hy - sy)
      bustHeight = Math.max(shoulderW * 0.55, torsoH * 0.38)
    } else {
      const dx = rSh.x - lSh.x
      const dy = rSh.y - lSh.y
      let downX = -dy / shoulderW
      let downY = dx / shoulderW
      if (downY < 0) {
        downX = -downX
        downY = -downY
      }
      const scale = vOffset / 0.30
      cx = sx + downX * shoulderW * (0.42 * scale)
      cy = sy + downY * shoulderW * (0.42 * scale)
      bustHeight = shoulderW * 0.55
    }

    cx = Math.max(0, Math.min(1, cx))
    cy = Math.max(0, Math.min(1, cy))
    const bustWidth = Math.min(1, shoulderW * 0.85)
    bustHeight = Math.min(1, bustHeight)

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
      ? 2.5 + (faceVisSum / faceIndices.length) * 1.2
      : (visibleFacePts === 1 ? 0.6 : 0)

    // 第二優先: カメラに向かって体が正面を向いている人物（左肩が画像右側・右肩が画像左側、水平幅が広く奥行き差が小さい）
    const isFacingCamera = lSh.x > rSh.x
    const horizRatio = Math.abs(lSh.x - rSh.x) / shoulderW
    const zDiff = Math.abs((lSh.z ?? 0) - (rSh.z ?? 0))
    const zFront = Math.max(0, 1 - zDiff * 2.5)
    const frontPriority = (isFacingCamera ? 1.4 : -1.2) + horizRatio * 0.8 + zFront * 0.5 + (hipVis >= 0.35 ? 0.6 : 0)

    let rank = facePriority + frontPriority + shVis + Math.sqrt(bustWidth * bustHeight) * 0.9
    if (lastCenter) {
      const dist = Math.hypot(cx - lastCenter.cx, cy - lastCenter.cy)
      rank -= dist * 1.6
    }

    if (rank > bestRank) {
      bestRank = rank
      best = {
        cx,
        cy,
        width: bustWidth,
        height: bustHeight,
        score: shVis,
        hasFace: visibleFacePts >= 2,
        isFacingCamera,
        source: 'pose'
      }
    }
  }

  return best
}
