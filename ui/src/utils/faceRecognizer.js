import * as ort from 'onnxruntime-web'

const MODEL_URL = '/ui/onnx/w600k_mbf.onnx'
const FACE_SIZE = 112

// ArcFace 標準テンプレートの両目座標 (112x112 内)
const ARCFACE_LEFT_EYE = { x: 38.2946, y: 51.6963 }
const ARCFACE_RIGHT_EYE = { x: 73.5318, y: 51.5014 }
const ARCFACE_EYE_MID_X = (ARCFACE_LEFT_EYE.x + ARCFACE_RIGHT_EYE.x) * 0.5
const ARCFACE_EYE_MID_Y = (ARCFACE_LEFT_EYE.y + ARCFACE_RIGHT_EYE.y) * 0.5
const ARCFACE_EYE_DIST = Math.hypot(
  ARCFACE_RIGHT_EYE.x - ARCFACE_LEFT_EYE.x,
  ARCFACE_RIGHT_EYE.y - ARCFACE_LEFT_EYE.y
)

let sessionPromise = null
let webgpuFailed = false
let alignCanvas = null
let alignCtx = null
let inputBuffer = null
const actorEmbeddingCache = new Map()

async function getFaceRecSession () {
  if (sessionPromise) return sessionPromise
  sessionPromise = (async () => {
    ort.env.wasm.wasmPaths = '/ui/onnx/'
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false

    const hasWebGpu = !webgpuFailed && typeof navigator !== 'undefined' && !!navigator.gpu
    if (hasWebGpu) {
      try {
        const session = await ort.InferenceSession.create(MODEL_URL, {
          executionProviders: ['webgpu']
        })
        console.info('[faceRecognizer] w600k_mbf.onnx initialized with WebGPU')
        return session
      } catch (err) {
        webgpuFailed = true
        console.warn('[faceRecognizer] WebGPU unavailable, falling back to WASM:', err)
      }
    }

    const session = await ort.InferenceSession.create(MODEL_URL, {
      executionProviders: ['wasm']
    })
    console.info('[faceRecognizer] w600k_mbf.onnx initialized with WASM')
    return session
  })().catch(err => {
    console.error('[faceRecognizer] Failed to initialize ONNX session:', err)
    sessionPromise = null
    throw err
  })
  return sessionPromise
}

function ensureAlignCanvas () {
  if (!alignCanvas) {
    alignCanvas = document.createElement('canvas')
    alignCanvas.width = FACE_SIZE
    alignCanvas.height = FACE_SIZE
    alignCtx = alignCanvas.getContext('2d', { willReadFrequently: true })
  }
}

/**
 * BlazeFace (keypoints) または Pose (landmarks[2], landmarks[5]) から両目座標を取得
 */
function extractEyePair (candidate, width, height) {
  if (!candidate) return null
  const lm = candidate.landmarks
  if (!Array.isArray(lm) || lm.length < 2) return null

  let left = null
  let right = null
  // Pose Landmarker (33点): 2 = left_eye, 5 = right_eye
  if (lm.length >= 11 && lm[2] && lm[5]) {
    left = { x: lm[2].x * width, y: lm[2].y * height }
    right = { x: lm[5].x * width, y: lm[5].y * height }
  } else if (lm[0] && lm[1]) {
    // BlazeFace 6点 keypoints: 0, 1 が両目
    left = { x: lm[0].x * width, y: lm[0].y * height }
    right = { x: lm[1].x * width, y: lm[1].y * height }
  }
  if (!left || !right) return null

  // 画面上で左にある方を left に統一
  if (left.x > right.x) {
    const tmp = left
    left = right
    right = tmp
  }
  const dist = Math.hypot(right.x - left.x, right.y - left.y)
  if (!Number.isFinite(dist) || dist < 6) return null
  return { left, right, dist }
}

/**
 * 候補顔を 112x112 へアライメント描画する（両目座標があれば回転・スケール補正）
 */
function drawAlignedFace (canvas, candidate) {
  ensureAlignCanvas()
  const w = canvas.width
  const h = canvas.height
  alignCtx.setTransform(1, 0, 0, 1, 0, 0)
  alignCtx.fillStyle = '#000'
  alignCtx.fillRect(0, 0, FACE_SIZE, FACE_SIZE)

  const eyes = extractEyePair(candidate, w, h)
  if (eyes) {
    const dx = eyes.right.x - eyes.left.x
    const dy = eyes.right.y - eyes.left.y
    const angle = Math.atan2(dy, dx)
    const scale = ARCFACE_EYE_DIST / eyes.dist
    const midX = (eyes.left.x + eyes.right.x) * 0.5
    const midY = (eyes.left.y + eyes.right.y) * 0.5

    alignCtx.translate(ARCFACE_EYE_MID_X, ARCFACE_EYE_MID_Y)
    alignCtx.rotate(-angle)
    alignCtx.scale(scale, scale)
    alignCtx.drawImage(canvas, -midX, -midY)
    alignCtx.setTransform(1, 0, 0, 1, 0, 0)
    return true
  }

  // フォールバック: 矩形クロップ（顔中心基準）
  const bw = Math.max(0.05, candidate.width || 0.12)
  const bh = Math.max(0.05, candidate.height || 0.12)
  const side = Math.max(bw, bh) * 1.15
  const cx = candidate.cx * w
  const cy = (candidate.cy - bh * 0.05) * h
  const half = (side * Math.min(w, h)) * 0.5
  const sx = Math.max(0, Math.floor(cx - half))
  const sy = Math.max(0, Math.floor(cy - half))
  const sw = Math.max(8, Math.min(w - sx, Math.round(half * 2)))
  const sh = Math.max(8, Math.min(h - sy, Math.round(half * 2)))
  if (sw < 8 || sh < 8) return false
  alignCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, FACE_SIZE, FACE_SIZE)
  return true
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

async function runEmbeddingFromAlignCanvas () {
  const session = await getFaceRecSession()
  const imgData = alignCtx.getImageData(0, 0, FACE_SIZE, FACE_SIZE).data
  const planeSize = FACE_SIZE * FACE_SIZE
  if (!inputBuffer) {
    inputBuffer = new Float32Array(3 * planeSize)
  }
  for (let i = 0; i < planeSize; i++) {
    const off = i * 4
    inputBuffer[i] = (imgData[off] - 127.5) / 127.5
    inputBuffer[planeSize + i] = (imgData[off + 1] - 127.5) / 127.5
    inputBuffer[planeSize * 2 + i] = (imgData[off + 2] - 127.5) / 127.5
  }

  const inputName = session.inputNames[0]
  const outputName = session.outputNames[0]
  const tensor = new ort.Tensor('float32', inputBuffer, [1, 3, FACE_SIZE, FACE_SIZE])
  const results = await session.run({ [inputName]: tensor })
  const raw = results[outputName] && results[outputName].data
  if (!raw || raw.length === 0) return null
  return l2Normalize(raw)
}

export async function extractFaceRecEmbedding (canvas, candidate) {
  if (!canvas || canvas.width === 0 || canvas.height === 0 || !candidate) return null
  try {
    if (!drawAlignedFace(canvas, candidate)) return null
    return await runEmbeddingFromAlignCanvas()
  } catch (err) {
    console.warn('[faceRecognizer] extractFaceRecEmbedding error:', err)
    return null
  }
}

export async function extractFaceRecEmbeddingFromImage (imgEl) {
  if (!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) return null
  try {
    ensureAlignCanvas()
    const nw = imgEl.naturalWidth
    const nh = imgEl.naturalHeight
    const side = Math.min(nw, nh)
    const sx = Math.max(0, Math.floor((nw - side) * 0.5))
    const sy = Math.max(0, Math.floor((nh - side) * 0.12))
    alignCtx.setTransform(1, 0, 0, 1, 0, 0)
    alignCtx.fillStyle = '#000'
    alignCtx.fillRect(0, 0, FACE_SIZE, FACE_SIZE)
    alignCtx.drawImage(imgEl, sx, sy, side, side, 0, 0, FACE_SIZE, FACE_SIZE)
    return await runEmbeddingFromAlignCanvas()
  } catch (err) {
    console.warn('[faceRecognizer] extractFaceRecEmbeddingFromImage error:', err)
    return null
  }
}

export function compareFaceRecEmbeddings (embedding, refEmbeddings) {
  if (!embedding || !Array.isArray(refEmbeddings) || refEmbeddings.length === 0) return null
  let maxSim = -1
  for (let i = 0; i < refEmbeddings.length; i++) {
    const ref = refEmbeddings[i]
    if (!ref || ref.length !== embedding.length) continue
    let dot = 0
    for (let j = 0; j < embedding.length; j++) {
      dot += embedding[j] * ref[j]
    }
    if (Number.isFinite(dot) && dot > maxSim) {
      maxSim = dot
    }
  }
  return maxSim > -1 ? maxSim : null
}

export function getCachedActorFaceEmbeddings (actorId) {
  if (!actorId) return null
  return actorEmbeddingCache.get(actorId) || null
}

export function setCachedActorFaceEmbeddings (actorId, embeddings) {
  if (!actorId || !Array.isArray(embeddings) || embeddings.length === 0) return
  actorEmbeddingCache.set(actorId, embeddings)
}

export async function warmupFaceRecognizer () {
  try {
    await getFaceRecSession()
  } catch (e) {
    // ignore warmup failure
  }
}
