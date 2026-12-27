import * as ort from 'onnxruntime-web'

const MODEL_URL = '/ui/onnx/yolov8n.onnx'
const INPUT_W = 640
const INPUT_H = 480
const PERSON_CLASS_ID = 0

let sessionPromise = null
let sessionProvider = null
let activeProvider = 'wasm'
let lastFallbackReason = null
let padCanvas = null
let padCtx = null

async function getSession (preferWebGpu = true) {
  const want = preferWebGpu ? 'webgpu' : 'wasm'
  if (sessionPromise && sessionProvider === want) return sessionPromise
  const prevPromise = sessionPromise
  sessionProvider = want
  lastFallbackReason = null
  sessionPromise = (async () => {
    ort.env.wasm.wasmPaths = '/ui/onnx/'
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false
    let nextSession = null
    if (preferWebGpu) {
      try {
        nextSession = await ort.InferenceSession.create(MODEL_URL, { executionProviders: ['webgpu'] })
        activeProvider = 'webgpu'
        lastFallbackReason = null
      } catch (err) {
        const msg = err && err.message ? err.message : String(err)
        lastFallbackReason = msg
        console.warn('[personDet.worker] WebGPU unavailable, falling back to WASM:', msg)
      }
    }
    if (!nextSession) {
      nextSession = await ort.InferenceSession.create(MODEL_URL, { executionProviders: ['wasm'] })
      activeProvider = 'wasm'
    }
    if (prevPromise) {
      prevPromise.then(old => {
        if (old && old !== nextSession && typeof old.release === 'function') {
          try { old.release() } catch (e) {}
        }
      }).catch(() => {})
    }
    return nextSession
  })().catch(err => {
    sessionPromise = null
    sessionProvider = null
    throw err
  })
  return sessionPromise
}

function calcIoU (a, b) {
  const x1 = Math.max(a.x1, b.x1)
  const y1 = Math.max(a.y1, b.y1)
  const x2 = Math.min(a.x2, b.x2)
  const y2 = Math.min(a.y2, b.y2)
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  if (inter <= 0) return 0
  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1)
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1)
  return inter / (areaA + areaB - inter + 1e-6)
}

function applyNMS (boxes, nmsThreshold, maxDetections = 8) {
  boxes.sort((a, b) => b.score - a.score)
  const kept = []
  for (let i = 0; i < boxes.length; i++) {
    const cand = boxes[i]
    let suppressed = false
    for (let j = 0; j < kept.length; j++) {
      if (calcIoU(cand, kept[j]) > nmsThreshold) {
        suppressed = true
        break
      }
    }
    if (!suppressed) {
      kept.push(cand)
      if (kept.length >= maxDetections) break
    }
  }
  return kept
}

function filterBlackMaskBoxes (boxes, imgData, srcW, srcH, scale, padX, padY) {
  if (!Array.isArray(boxes) || boxes.length === 0 || !imgData) return boxes || []
  return boxes.filter(b => {
    const bwNorm = b.x2 - b.x1
    // 左右の黒い半円ケラレに収まる「片側端寄りの細い矩形」のみを厳格判定する
    const isNarrowSideEdge = (b.x1 <= 0.03 && b.x2 <= 0.38) || (b.x2 >= 0.97 && b.x1 >= 0.62)
    const bx1 = padX + b.x1 * srcW * scale
    const by1 = padY + b.y1 * srcH * scale
    const bx2 = padX + b.x2 * srcW * scale
    const by2 = padY + b.y2 * srcH * scale
    const grid = 5
    let blackCount = 0
    let brightCount = 0
    let lumSum = 0
    let total = 0
    for (let gy = 0; gy < grid; gy++) {
      const py = Math.max(0, Math.min(INPUT_H - 1, Math.floor(by1 + ((gy + 0.5) / grid) * (by2 - by1))))
      for (let gx = 0; gx < grid; gx++) {
        const px = Math.max(0, Math.min(INPUT_W - 1, Math.floor(bx1 + ((gx + 0.5) / grid) * (bx2 - bx1))))
        const off = (py * INPUT_W + px) * 4
        const mx = Math.max(imgData[off], imgData[off + 1], imgData[off + 2])
        lumSum += mx
        if (mx < 12) {
          blackCount++
        } else if (mx >= 64) {
          brightCount++
        }
        total++
      }
    }
    const blackRatio = total > 0 ? blackCount / total : 0
    const brightRatio = total > 0 ? brightCount / total : 0
    const avgLum = total > 0 ? lumSum / total : 0

    // 1. 片側端の細い黒半円マスク誤検出を除外
    //    - 全体がほぼ黒い場合、または黒半円＋単調な壁/天井（低スコア）の複合領域を除外
    //    - 画面中央〜全体に広がる接近人物（bwNorm > 0.36）は対象外
    if (isNarrowSideEdge && bwNorm <= 0.36) {
      if (blackRatio >= 0.60 && brightRatio < 0.15 && avgLum < 28) return false
      if (blackRatio >= 0.30 && (b.score || 0) < 0.55) return false
    }
    // 2. ほぼ完全な真っ黒領域のみを除外（黒背景・黒い服の人物を誤って消さない）
    if (blackRatio >= 0.85 && avgLum < 16) {
      return false
    }
    return true
  })
}

function preprocessImageBitmap (bitmap) {
  const srcW = bitmap.width
  const srcH = bitmap.height
  const scale = Math.min(INPUT_W / srcW, INPUT_H / srcH)
  const drawW = Math.max(1, Math.round(srcW * scale))
  const drawH = Math.max(1, Math.round(srcH * scale))
  const padX = Math.floor((INPUT_W - drawW) * 0.5)
  const padY = Math.floor((INPUT_H - drawH) * 0.5)

  if (!padCanvas) {
    padCanvas = new OffscreenCanvas(INPUT_W, INPUT_H)
    padCtx = padCanvas.getContext('2d', { willReadFrequently: true })
  }
  padCtx.fillStyle = '#727272'
  padCtx.fillRect(0, 0, INPUT_W, INPUT_H)
  padCtx.drawImage(bitmap, 0, 0, srcW, srcH, padX, padY, drawW, drawH)
  try { bitmap.close() } catch (e) {}

  const imgData = padCtx.getImageData(0, 0, INPUT_W, INPUT_H).data
  const planeSize = INPUT_W * INPUT_H
  const buf = new Float32Array(3 * planeSize)
  const inv255 = 1 / 255
  for (let i = 0; i < planeSize; i++) {
    const off = i * 4
    buf[i] = imgData[off] * inv255
    buf[planeSize + i] = imgData[off + 1] * inv255
    buf[planeSize * 2 + i] = imgData[off + 2] * inv255
  }
  return { buf, imgData, srcW, srcH, scale, padX, padY }
}

self.onmessage = async (event) => {
  const {
    id,
    type,
    imageBitmap,
    inputBuffer,
    srcW: msgSrcW,
    srcH: msgSrcH,
    scale: msgScale,
    padX: msgPadX,
    padY: msgPadY,
    scoreThreshold = 0.32,
    nmsThreshold = 0.45,
    preferWebGpu = true
  } = event.data || {}

  if (type === 'warmup') {
    try {
      await getSession(preferWebGpu)
      self.postMessage({ id, ok: true, provider: activeProvider, fallbackReason: lastFallbackReason })
    } catch (err) {
      self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) })
    }
    return
  }

  try {
    const t0 = performance.now()
    let buf = inputBuffer
    let imgData = null
    let srcW = msgSrcW
    let srcH = msgSrcH
    let scale = msgScale
    let padX = msgPadX
    let padY = msgPadY

    if (imageBitmap) {
      const pre = preprocessImageBitmap(imageBitmap)
      buf = pre.buf
      imgData = pre.imgData
      srcW = pre.srcW
      srcH = pre.srcH
      scale = pre.scale
      padX = pre.padX
      padY = pre.padY
    }

    const session = await getSession(preferWebGpu)
    const inputName = session.inputNames[0]
    const outputName = session.outputNames[0]
    const tensor = new ort.Tensor('float32', buf, [1, 3, INPUT_H, INPUT_W])
    const results = await session.run({ [inputName]: tensor })
    const out = results[outputName]
    if (!out || !out.data || !out.dims) {
      self.postMessage({ id, ok: true, boxes: [], inferMs: performance.now() - t0, provider: activeProvider })
      return
    }

    const data = out.data
    const dims = out.dims
    const rawBoxes = []

    if (dims.length === 3 && dims[1] === 84 && dims[2] > 0) {
      const numPreds = dims[2]
      const personRowOffset = (4 + PERSON_CLASS_ID) * numPreds
      for (let i = 0; i < numPreds; i++) {
        const score = data[personRowOffset + i]
        if (score < scoreThreshold) continue
        const cx = data[0 * numPreds + i]
        const cy = data[1 * numPreds + i]
        const bw = data[2 * numPreds + i]
        const bh = data[3 * numPreds + i]

        const x1 = Math.max(0, Math.min(1, ((cx - bw * 0.5) - padX) / (scale * srcW)))
        const y1 = Math.max(0, Math.min(1, ((cy - bh * 0.5) - padY) / (scale * srcH)))
        const x2 = Math.max(0, Math.min(1, ((cx + bw * 0.5) - padX) / (scale * srcW)))
        const y2 = Math.max(0, Math.min(1, ((cy + bh * 0.5) - padY) / (scale * srcH)))
        if (x2 - x1 < 0.03 || y2 - y1 < 0.05) continue
        rawBoxes.push({ x1, y1, x2, y2, score })
      }
    } else if (dims.length === 3 && dims[2] >= 5 && dims[1] > 0) {
      const numPreds = dims[1]
      const stride = dims[2]
      for (let i = 0; i < numPreds; i++) {
        const off = i * stride
        const score = stride === 6 ? data[off + 4] : data[off + 4 + PERSON_CLASS_ID]
        if (score < scoreThreshold) continue
        if (stride === 6 && Math.round(data[off + 5]) !== PERSON_CLASS_ID) continue
        const cx = data[off]
        const cy = data[off + 1]
        const bw = data[off + 2]
        const bh = data[off + 3]
        let x1, y1, x2, y2
        if (stride === 6) {
          x1 = Math.max(0, Math.min(1, (cx - padX) / (scale * srcW)))
          y1 = Math.max(0, Math.min(1, (cy - padY) / (scale * srcH)))
          x2 = Math.max(0, Math.min(1, (bw - padX) / (scale * srcW)))
          y2 = Math.max(0, Math.min(1, (bh - padY) / (scale * srcH)))
        } else {
          x1 = Math.max(0, Math.min(1, ((cx - bw * 0.5) - padX) / (scale * srcW)))
          y1 = Math.max(0, Math.min(1, ((cy - bh * 0.5) - padY) / (scale * srcH)))
          x2 = Math.max(0, Math.min(1, ((cx + bw * 0.5) - padX) / (scale * srcW)))
          y2 = Math.max(0, Math.min(1, ((cy + bh * 0.5) - padY) / (scale * srcH)))
        }
        if (x2 - x1 < 0.03 || y2 - y1 < 0.05) continue
        rawBoxes.push({ x1, y1, x2, y2, score })
      }
    }

    let kept = applyNMS(rawBoxes, nmsThreshold, 8)
    if (imgData) {
      kept = filterBlackMaskBoxes(kept, imgData, srcW, srcH, scale, padX, padY)
    }
    self.postMessage({
      id,
      ok: true,
      boxes: kept,
      inferMs: performance.now() - t0,
      provider: activeProvider
    })
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) })
  }
}
