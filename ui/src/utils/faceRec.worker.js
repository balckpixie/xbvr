import * as ort from 'onnxruntime-web'

const MODEL_URL_PRIMARY = '/ui/onnx/w600k_r50.onnx'
const MODEL_URL_FALLBACK = '/ui/onnx/w600k_mbf.onnx'
const FACE_SIZE = 112

let sessionPromise = null
let activeModelUrl = null

async function getSession () {
  if (sessionPromise) return sessionPromise
  sessionPromise = (async () => {
    ort.env.wasm.wasmPaths = '/ui/onnx/'
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false
    try {
      const s = await ort.InferenceSession.create(MODEL_URL_PRIMARY, {
        executionProviders: ['wasm']
      })
      activeModelUrl = MODEL_URL_PRIMARY
      console.info('[faceRec.worker] loaded model:', activeModelUrl)
      return s
    } catch (err) {
      console.warn('[faceRec.worker] failed to load primary model, falling back to mbf:', err)
      const s = await ort.InferenceSession.create(MODEL_URL_FALLBACK, {
        executionProviders: ['wasm']
      })
      activeModelUrl = MODEL_URL_FALLBACK
      console.info('[faceRec.worker] loaded fallback model:', activeModelUrl)
      return s
    }
  })().catch(err => {
    sessionPromise = null
    throw err
  })
  return sessionPromise
}

function l2Normalize (vec) {
  let sumSq = 0
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i]
  }
  const norm = Math.sqrt(sumSq)
  if (!Number.isFinite(norm) || norm <= 1e-8) return null
  const out = new Float32Array(vec.length)
  const inv = 1 / norm
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] * inv
  }
  return out
}

self.onmessage = async (event) => {
  const { id, type, inputBuffer } = event.data || {}
  if (type === 'warmup') {
    try {
      await getSession()
      self.postMessage({ id, ok: true })
    } catch (err) {
      self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) })
    }
    return
  }

  if (type === 'embed') {
    try {
      const session = await getSession()
      const inputName = session.inputNames[0]
      const outputName = session.outputNames[0]
      const tensor = new ort.Tensor('float32', inputBuffer, [1, 3, FACE_SIZE, FACE_SIZE])
      const results = await session.run({ [inputName]: tensor })
      const raw = results[outputName] && results[outputName].data
      if (!raw || raw.length === 0) {
        self.postMessage({ id, ok: true, embedding: null })
        return
      }
      const norm = l2Normalize(raw)
      if (!norm) {
        self.postMessage({ id, ok: true, embedding: null })
        return
      }
      self.postMessage({ id, ok: true, embedding: norm }, [norm.buffer])
    } catch (err) {
      self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) })
    }
  }
}
