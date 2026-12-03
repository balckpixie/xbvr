import { FilesetResolver, FaceDetector } from '@mediapipe/tasks-vision'

let detectorPromise = null

export async function getFaceDetector () {
  if (detectorPromise) return detectorPromise
  detectorPromise = (async () => {
    const vision = await FilesetResolver.forVisionTasks('/ui/mediapipe/wasm')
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
      best = { cx, cy, width: nw, height: nh, score }
    }
  }

  return best
}
