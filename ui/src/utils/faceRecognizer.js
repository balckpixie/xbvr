import { detectFacesWithYuNet } from '@/utils/yunetDetector'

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

let worker = null
let workerRetryAfter = 0
let workerFailCount = 0
const MAX_WORKER_RETRIES = 5
let workerSeq = 0
const workerPending = new Map()
let inferQueue = Promise.resolve()
let alignCanvas = null
let alignCtx = null
const actorEmbeddingCache = new Map()

function resetWorker (reason = 'worker crashed') {
  if (worker) {
    try { worker.terminate() } catch (e) {}
    worker = null
  }
  workerFailCount++
  workerRetryAfter = performance.now() + Math.min(8000, 1500 * workerFailCount)
  workerPending.forEach(p => {
    if (p.timer) clearTimeout(p.timer)
    p.reject(new Error(reason))
  })
  workerPending.clear()
}

function ensureWorker () {
  if (worker) return worker
  if (typeof Worker === 'undefined') return null
  if (workerFailCount >= MAX_WORKER_RETRIES && performance.now() < workerRetryAfter) return null
  if (performance.now() < workerRetryAfter) return null
  try {
    worker = new Worker(new URL('./faceRec.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = (event) => {
      const { id, ok, embedding, error } = event.data || {}
      const pending = workerPending.get(id)
      if (!pending) return
      if (pending.timer) clearTimeout(pending.timer)
      workerPending.delete(id)
      if (ok) {
        workerFailCount = 0
        pending.resolve(embedding || null)
      } else {
        pending.reject(new Error(error || 'worker inference failed'))
      }
    }
    worker.onerror = (err) => {
      console.warn('[faceRecognizer] Worker error, scheduling recovery:', err)
      resetWorker('worker crashed')
    }
    return worker
  } catch (err) {
    console.warn('[faceRecognizer] Worker unavailable:', err)
    resetWorker('worker unavailable')
    return null
  }
}

function callWorker (type, inputBuffer = null) {
  const w = ensureWorker()
  if (!w) return Promise.reject(new Error('worker unavailable'))
  const id = ++workerSeq
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (workerPending.has(id)) {
        console.warn('[faceRecognizer] Worker timed out, restarting worker')
        resetWorker('worker timeout')
      }
    }, 15000)
    workerPending.set(id, { resolve, reject, timer })
    if (inputBuffer) {
      w.postMessage({ id, type, inputBuffer }, [inputBuffer.buffer])
    } else {
      w.postMessage({ id, type })
    }
  })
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

function runEmbeddingFromAlignCanvas () {
  // 画像バッファを先にコピーしてキューに積むことで、複数候補の同時要求が null で落ちないようにする
  const imgData = alignCtx.getImageData(0, 0, FACE_SIZE, FACE_SIZE).data
  const planeSize = FACE_SIZE * FACE_SIZE
  const buf = new Float32Array(3 * planeSize)
  // InsightFace w600k_mbf.onnx (ArcFace) は OpenCV 準拠の BGR 順・[-1, 1] 正規化を期待する
  for (let i = 0; i < planeSize; i++) {
    const off = i * 4
    buf[i] = (imgData[off + 2] - 127.5) / 127.5
    buf[planeSize + i] = (imgData[off + 1] - 127.5) / 127.5
    buf[planeSize * 2 + i] = (imgData[off] - 127.5) / 127.5
  }

  const job = inferQueue.then(() => callWorker('embed', buf))
  inferQueue = job.catch(() => {})
  return job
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
    const nw = imgEl.naturalWidth
    const nh = imgEl.naturalHeight
    const maxDim = 640
    const scale = Math.min(1, maxDim / Math.max(nw, nh))
    const tw = Math.max(16, Math.round(nw * scale))
    const th = Math.max(16, Math.round(nh * scale))

    const tmpCanvas = document.createElement('canvas')
    tmpCanvas.width = tw
    tmpCanvas.height = th
    const tmpCtx = tmpCanvas.getContext('2d', { willReadFrequently: true })
    tmpCtx.drawImage(imgEl, 0, 0, tw, th)

    // 宣材写真にも YuNet をかけて最も大きい顔の両目ランドマークで 112x112 アライメントする
    // （動画側と同じ正規化座標系に揃えることで ArcFace 照合精度が劇的に向上する）
    const dets = await detectFacesWithYuNet(tmpCanvas, 0.35, 0.35)
    if (Array.isArray(dets) && dets.length > 0) {
      let best = dets[0]
      let bestArea = 0
      for (let i = 0; i < dets.length; i++) {
        const b = dets[i].boundingBox
        const area = b ? b.width * b.height : 0
        if (area > bestArea) {
          bestArea = area
          best = dets[i]
        }
      }
      const b = best.boundingBox
      const candidate = {
        cx: (b.originX + b.width * 0.5) / tw,
        cy: (b.originY + b.height * 0.5) / th,
        width: b.width / tw,
        height: b.height / th,
        landmarks: best.keypoints || null
      }
      if (drawAlignedFace(tmpCanvas, candidate)) {
        console.info('[faceRecognizer] cast photo aligned via YuNet:', { tw, th, detCount: dets.length })
        return await runEmbeddingFromAlignCanvas()
      }
    }

    // YuNet で顔が取れなかった場合のみ従来の中央上部正方形クロップにフォールバック
    console.info('[faceRecognizer] cast photo fell back to center crop:', { nw, nh })
    ensureAlignCanvas()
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
    await callWorker('warmup')
  } catch (e) {
    // ignore warmup failure
  }
}
