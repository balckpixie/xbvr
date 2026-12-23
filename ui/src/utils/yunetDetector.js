import * as ort from 'onnxruntime-web'

const YUNET_MODEL_URL = '/ui/onnx/face_detection_yunet_2023mar.onnx'
const INPUT_W = 640
const INPUT_H = 640
const STRIDES = [8, 16, 32]

let sessionPromise = null
let isRunning = false
let padCanvas = null
let padCtx = null
let inputBuffer = null

async function getYuNetSession () {
  if (sessionPromise) return sessionPromise
  sessionPromise = (async () => {
    ort.env.wasm.wasmPaths = '/ui/onnx/'
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false
    const session = await ort.InferenceSession.create(YUNET_MODEL_URL, {
      executionProviders: ['wasm']
    })
    console.info('[yunetDetector] YuNet 2023mar initialized with WASM')
    return session
  })().catch(err => {
    console.warn('[yunetDetector] Failed to initialize YuNet:', err)
    sessionPromise = null
    throw err
  })
  return sessionPromise
}

function calcIoU (a, b) {
  const ix1 = Math.max(a.x1, b.x1)
  const iy1 = Math.max(a.y1, b.y1)
  const ix2 = Math.min(a.x2, b.x2)
  const iy2 = Math.min(a.y2, b.y2)
  const iw = Math.max(0, ix2 - ix1)
  const ih = Math.max(0, iy2 - iy1)
  const inter = iw * ih
  if (inter <= 0) return 0
  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1)
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1)
  return inter / (areaA + areaB - inter + 1e-6)
}

function applyNMS (boxes, iouThreshold) {
  boxes.sort((a, b) => b.score - a.score)
  const kept = []
  for (let i = 0; i < boxes.length; i++) {
    const cur = boxes[i]
    let suppress = false
    for (let j = 0; j < kept.length; j++) {
      if (calcIoU(cur, kept[j]) > iouThreshold) {
        suppress = true
        break
      }
    }
    if (!suppress) kept.push(cur)
  }
  return kept
}

/**
 * YuNet (face_detection_yunet_2023mar.onnx) で画面内の全顔を検出する
 * 遠距離・小顔・下向き・複数人に強く、5点ランドマーク（両目・鼻・口角）を返す
 */
export async function detectFacesWithYuNet (canvas, scoreThreshold = 0.45, nmsThreshold = 0.35) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  if (isRunning) return null
  isRunning = true
  try {
    const session = await getYuNetSession()
    const srcW = canvas.width
    const srcH = canvas.height

    // アスペクト比を維持して 640x640 左上にレターボックス描画（OpenCV YuNet 標準）
    const scale = Math.min(INPUT_W / srcW, INPUT_H / srcH)
    const drawW = Math.round(srcW * scale)
    const drawH = Math.round(srcH * scale)

    if (!padCanvas) {
      padCanvas = document.createElement('canvas')
      padCanvas.width = INPUT_W
      padCanvas.height = INPUT_H
      padCtx = padCanvas.getContext('2d', { willReadFrequently: true })
    }
    padCtx.fillStyle = '#000'
    padCtx.fillRect(0, 0, INPUT_W, INPUT_H)
    padCtx.drawImage(canvas, 0, 0, srcW, srcH, 0, 0, drawW, drawH)

    const imgData = padCtx.getImageData(0, 0, INPUT_W, INPUT_H).data
    const planeSize = INPUT_W * INPUT_H
    if (!inputBuffer) {
      inputBuffer = new Float32Array(3 * planeSize)
    }
    // OpenCV YuNet は BGR 順・0..255 float32
    for (let i = 0; i < planeSize; i++) {
      const off = i * 4
      inputBuffer[i] = imgData[off + 2]
      inputBuffer[planeSize + i] = imgData[off + 1]
      inputBuffer[planeSize * 2 + i] = imgData[off]
    }

    const inputName = session.inputNames[0] || 'input'
    const tensor = new ort.Tensor('float32', inputBuffer, [1, 3, INPUT_H, INPUT_W])
    const outputs = await session.run({ [inputName]: tensor })

    const rawBoxes = []
    for (let sIdx = 0; sIdx < STRIDES.length; sIdx++) {
      const stride = STRIDES[sIdx]
      const clsData = outputs[`cls_${stride}`] && outputs[`cls_${stride}`].data
      const objData = outputs[`obj_${stride}`] && outputs[`obj_${stride}`].data
      const bboxData = outputs[`bbox_${stride}`] && outputs[`bbox_${stride}`].data
      const kpsData = outputs[`kps_${stride}`] && outputs[`kps_${stride}`].data
      if (!clsData || !objData || !bboxData || !kpsData) continue

      const cols = Math.floor(INPUT_W / stride)
      const rows = Math.floor(INPUT_H / stride)

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c
          const clsScore = Math.max(0, Math.min(1, clsData[idx]))
          const objScore = Math.max(0, Math.min(1, objData[idx]))
          const score = Math.sqrt(clsScore * objScore)
          if (score < scoreThreshold) continue

          const cx = (c + bboxData[idx * 4 + 0]) * stride
          const cy = (r + bboxData[idx * 4 + 1]) * stride
          const bw = Math.exp(bboxData[idx * 4 + 2]) * stride
          const bh = Math.exp(bboxData[idx * 4 + 3]) * stride

          const x1 = Math.max(0, Math.min(srcW, (cx - bw * 0.5) / scale))
          const y1 = Math.max(0, Math.min(srcH, (cy - bh * 0.5) / scale))
          const x2 = Math.max(0, Math.min(srcW, (cx + bw * 0.5) / scale))
          const y2 = Math.max(0, Math.min(srcH, (cy + bh * 0.5) / scale))
          if (x2 - x1 < 8 || y2 - y1 < 8) continue

          // 5 landmarks: [rightEye, leftEye, nose, rightMouth, leftMouth]
          const kps = []
          for (let k = 0; k < 5; k++) {
            const kx = ((c + kpsData[idx * 10 + k * 2]) * stride) / scale
            const ky = ((r + kpsData[idx * 10 + k * 2 + 1]) * stride) / scale
            kps.push({ x: kx / srcW, y: ky / srcH })
          }
          // 口中心を index 3 として BlazeFace 互換に補う（元 mouthCenter 参照箇所向け）
          const mouthCenter = {
            x: (kps[3].x + kps[4].x) * 0.5,
            y: (kps[3].y + kps[4].y) * 0.5
          }

          rawBoxes.push({
            x1,
            y1,
            x2,
            y2,
            score,
            keypoints: [kps[0], kps[1], kps[2], mouthCenter, kps[3], kps[4]]
          })
        }
      }
    }

    const kept = applyNMS(rawBoxes, nmsThreshold)
    return kept.map(b => ({
      boundingBox: {
        originX: b.x1,
        originY: b.y1,
        width: b.x2 - b.x1,
        height: b.y2 - b.y1
      },
      categories: [{ score: b.score }],
      keypoints: b.keypoints
    }))
  } catch (err) {
    console.warn('[yunetDetector] detect error:', err)
    return null
  } finally {
    isRunning = false
  }
}
