import * as ort from 'onnxruntime-web'

const MODEL_URL = '/ui/onnx/yolov8n.onnx'
const INPUT_SIZE = 640
const PERSON_CLASS_ID = 0

let sessionPromise = null
let activeProvider = 'wasm'

async function getSession (preferWebGpu = false) {
  if (sessionPromise) return sessionPromise
  sessionPromise = (async () => {
    ort.env.wasm.wasmPaths = '/ui/onnx/'
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false
    const providers = preferWebGpu ? ['webgpu', 'wasm'] : ['wasm']
    try {
      const s = await ort.InferenceSession.create(MODEL_URL, { executionProviders: providers })
      activeProvider = providers[0]
      return s
    } catch (err) {
      if (preferWebGpu) {
        const s = await ort.InferenceSession.create(MODEL_URL, { executionProviders: ['wasm'] })
        activeProvider = 'wasm'
        return s
      }
      throw err
    }
  })().catch(err => {
    sessionPromise = null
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

self.onmessage = async (event) => {
  const { id, type, inputBuffer, srcW, srcH, scale, padX, padY, scoreThreshold = 0.35, nmsThreshold = 0.45, preferWebGpu = false } = event.data || {}

  if (type === 'warmup') {
    try {
      await getSession(preferWebGpu)
      self.postMessage({ id, ok: true, provider: activeProvider })
    } catch (err) {
      self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) })
    }
    return
  }

  try {
    const t0 = performance.now()
    const session = await getSession(preferWebGpu)
    const inputName = session.inputNames[0]
    const outputName = session.outputNames[0]
    const tensor = new ort.Tensor('float32', inputBuffer, [1, 3, INPUT_SIZE, INPUT_SIZE])
    const results = await session.run({ [inputName]: tensor })
    const out = results[outputName]
    if (!out || !out.data || !out.dims) {
      self.postMessage({ id, ok: true, boxes: [], inferMs: performance.now() - t0 })
      return
    }

    const data = out.data
    const dims = out.dims // YOLOv8n standard: [1, 84, 8400]
    const numAttrs = dims[1]
    const numPreds = dims[2]
    const rawBoxes = []

    if (numAttrs >= 5 && numPreds > 0) {
      // [1, 84, 8400] layout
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
    }

    const kept = applyNMS(rawBoxes, nmsThreshold, 8)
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
