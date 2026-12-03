import * as ort from 'onnxruntime-web/wasm'

const MODEL_SIZE = 320
const BREAST_EXPOSED_CLASS_ID = 3 // NudeNet v3: "FEMALE_BREAST_EXPOSED"

let sessionPromise = null
let padCanvas = null
let padCtx = null
let inputBuffer = null

async function getBustSession () {
  if (sessionPromise) return sessionPromise
  sessionPromise = (async () => {
    ort.env.wasm.wasmPaths = '/ui/onnx/'
    ort.env.wasm.numThreads = 1
    return await ort.InferenceSession.create('/ui/onnx/320n.onnx', {
      executionProviders: ['wasm']
    })
  })().catch(err => {
    console.error('[bustTracker] Failed to initialize ONNX session:', err)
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
  const areaA = (a.x2 - a.x1) * (a.y2 - a.y1)
  const areaB = (b.x2 - b.x1) * (b.y2 - b.y1)
  return inter / (areaA + areaB - inter + 1e-6)
}

function nms (boxes, iouThreshold = 0.45) {
  const sorted = [...boxes].sort((a, b) => b.score - a.score)
  const kept = []
  for (let i = 0; i < sorted.length; i++) {
    const cand = sorted[i]
    let overlap = false
    for (let j = 0; j < kept.length; j++) {
      if (calcIoU(cand, kept[j]) > iouThreshold) {
        overlap = true
        break
      }
    }
    if (!overlap) kept.push(cand)
  }
  return kept
}

export async function detectBestBust (canvas, lastCenter = null) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  const session = await getBustSession()

  const srcW = canvas.width
  const srcH = canvas.height
  const maxSize = Math.max(srcW, srcH)
  const drawW = Math.max(1, Math.round((srcW / maxSize) * MODEL_SIZE))
  const drawH = Math.max(1, Math.round((srcH / maxSize) * MODEL_SIZE))

  if (!padCanvas) {
    padCanvas = document.createElement('canvas')
    padCanvas.width = MODEL_SIZE
    padCanvas.height = MODEL_SIZE
    padCtx = padCanvas.getContext('2d', { willReadFrequently: true })
    inputBuffer = new Float32Array(3 * MODEL_SIZE * MODEL_SIZE)
  }

  padCtx.fillStyle = '#000000'
  padCtx.fillRect(0, 0, MODEL_SIZE, MODEL_SIZE)
  padCtx.drawImage(canvas, 0, 0, srcW, srcH, 0, 0, drawW, drawH)

  const imgData = padCtx.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE).data
  const planeSize = MODEL_SIZE * MODEL_SIZE
  for (let i = 0; i < planeSize; i++) {
    const p = i * 4
    inputBuffer[i] = imgData[p] / 255.0
    inputBuffer[planeSize + i] = imgData[p + 1] / 255.0
    inputBuffer[planeSize * 2 + i] = imgData[p + 2] / 255.0
  }

  const inputName = session.inputNames[0]
  const tensor = new ort.Tensor('float32', inputBuffer, [1, 3, MODEL_SIZE, MODEL_SIZE])
  const results = await session.run({ [inputName]: tensor })
  const outName = session.outputNames[0]
  const output = results[outName]
  if (!output || !output.data || !output.dims || output.dims.length < 3) return null

  const data = output.data
  const numAnchors = output.dims[2]
  const scale = maxSize / MODEL_SIZE
  const scoreOffset = (4 + BREAST_EXPOSED_CLASS_ID) * numAnchors

  const rawBoxes = []
  for (let i = 0; i < numAnchors; i++) {
    const score = data[scoreOffset + i]
    if (score < 0.22) continue

    const cx = data[i]
    const cy = data[numAnchors + i]
    const w = data[numAnchors * 2 + i]
    const h = data[numAnchors * 3 + i]

    const x1 = Math.max(0, Math.min(srcW, (cx - w * 0.5) * scale)) / srcW
    const y1 = Math.max(0, Math.min(srcH, (cy - h * 0.5) * scale)) / srcH
    const x2 = Math.max(0, Math.min(srcW, (cx + w * 0.5) * scale)) / srcW
    const y2 = Math.max(0, Math.min(srcH, (cy + h * 0.5) * scale)) / srcH
    const bw = x2 - x1
    const bh = y2 - y1
    if (bw <= 0.01 || bh <= 0.01) continue

    rawBoxes.push({
      x1,
      y1,
      x2,
      y2,
      cx: (x1 + x2) * 0.5,
      cy: (y1 + y2) * 0.5,
      w: bw,
      h: bh,
      score
    })
  }

  if (rawBoxes.length === 0) return null
  const boxes = nms(rawBoxes, 0.45)
  if (boxes.length === 0) return null

  // 最も有力な候補（前回位置に近い候補を優先）を選択
  let primary = null
  let bestRank = -Infinity
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]
    let rank = b.score + Math.sqrt(b.w * b.h) * 1.1
    if (lastCenter) {
      const dist = Math.hypot(b.cx - lastCenter.cx, b.cy - lastCenter.cy)
      rank -= dist * 1.8
    }
    if (rank > bestRank) {
      bestRank = rank
      primary = b
    }
  }
  if (!primary) return null

  // もう片方の胸が近接して検出されている場合はペアとして統合し、左右のブレを防ぐ
  let companion = null
  let companionDist = Infinity
  const primaryArea = primary.w * primary.h
  for (let i = 0; i < boxes.length; i++) {
    const other = boxes[i]
    if (other === primary) continue
    const otherArea = other.w * other.h
    const areaRatio = otherArea / (primaryArea + 1e-6)
    if (areaRatio < 0.3 || areaRatio > 3.2) continue

    const refSize = Math.max(primary.w, primary.h, other.w, other.h)
    const dist = Math.hypot(other.cx - primary.cx, other.cy - primary.cy)
    if (dist <= refSize * 2.4 && dist < companionDist) {
      companionDist = dist
      companion = other
    }
  }

  if (companion) {
    const x1 = Math.min(primary.x1, companion.x1)
    const y1 = Math.min(primary.y1, companion.y1)
    const x2 = Math.max(primary.x2, companion.x2)
    const y2 = Math.max(primary.y2, companion.y2)
    return {
      cx: (x1 + x2) * 0.5,
      cy: (y1 + y2) * 0.5,
      width: x2 - x1,
      height: y2 - y1,
      score: Math.max(primary.score, companion.score)
    }
  }

  return {
    cx: primary.cx,
    cy: primary.cy,
    width: primary.w,
    height: primary.h,
    score: primary.score
  }
}
