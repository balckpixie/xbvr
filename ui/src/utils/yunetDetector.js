const INPUT_W = 640
const INPUT_H = 640

let worker = null
let workerFailed = false
let workerSeq = 0
const workerPending = new Map()
let isRunning = false
let padCanvas = null
let padCtx = null

function ensureWorker () {
  if (worker) return worker
  if (workerFailed || typeof Worker === 'undefined') return null
  try {
    worker = new Worker(new URL('./yunet.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = (event) => {
      const { id, ok, detections, error } = event.data || {}
      const pending = workerPending.get(id)
      if (!pending) return
      workerPending.delete(id)
      if (ok) {
        pending.resolve(detections || [])
      } else {
        pending.reject(new Error(error || 'yunet worker error'))
      }
    }
    worker.onerror = (err) => {
      console.warn('[yunetDetector] Worker error, disabling worker:', err)
      workerFailed = true
      workerPending.forEach(p => p.reject(new Error('yunet worker crashed')))
      workerPending.clear()
      worker = null
    }
    return worker
  } catch (err) {
    console.warn('[yunetDetector] Worker unavailable:', err)
    workerFailed = true
    return null
  }
}

/**
 * ImageBitmap を直接 YuNet Worker へ転送して顔検出する（メインスレッド描画・リードバック完全ゼロ）
 */
export async function detectFacesWithYuNetBitmap (bitmap, scoreThreshold = 0.40, nmsThreshold = 0.35) {
  if (!bitmap || !bitmap.width || !bitmap.height) return null
  if (isRunning) {
    try { bitmap.close() } catch (e) {}
    return null
  }
  const w = ensureWorker()
  if (!w || typeof OffscreenCanvas === 'undefined') {
    try { bitmap.close() } catch (e) {}
    return null
  }
  isRunning = true
  try {
    const id = ++workerSeq
    return await new Promise((resolve, reject) => {
      workerPending.set(id, { resolve, reject })
      w.postMessage({
        id,
        imageBitmap: bitmap,
        inputW: INPUT_W,
        inputH: INPUT_H,
        scoreThreshold,
        nmsThreshold
      }, [bitmap])
    })
  } catch (err) {
    console.warn('[yunetDetector] detectBitmap error:', err)
    return null
  } finally {
    isRunning = false
  }
}

/**
 * YuNet (face_detection_yunet_2023mar.onnx) を Web Worker で実行し画面内の全顔を検出する
 * メインスレッドを WASM 推論でブロックしない
 */
export async function detectFacesWithYuNet (canvas, scoreThreshold = 0.45, nmsThreshold = 0.35) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  if (isRunning) return null
  const w = ensureWorker()
  if (!w) return null

  isRunning = true
  try {
    const canUseBitmap = typeof createImageBitmap === 'function' && typeof OffscreenCanvas !== 'undefined'
    if (canUseBitmap) {
      // メインスレッドでの 640x640 getImageData・40万画素ループを Worker 側へ完全移管
      const bitmap = await createImageBitmap(canvas)
      const id = ++workerSeq
      return await new Promise((resolve, reject) => {
        workerPending.set(id, { resolve, reject })
        w.postMessage({
          id,
          imageBitmap: bitmap,
          inputW: INPUT_W,
          inputH: INPUT_H,
          scoreThreshold,
          nmsThreshold
        }, [bitmap])
      })
    }

    const srcW = canvas.width
    const srcH = canvas.height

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
    const buf = new Float32Array(3 * planeSize)
    // OpenCV YuNet は BGR 順・0..255 float32
    for (let i = 0; i < planeSize; i++) {
      const off = i * 4
      buf[i] = imgData[off + 2]
      buf[planeSize + i] = imgData[off + 1]
      buf[planeSize * 2 + i] = imgData[off]
    }

    const id = ++workerSeq
    return await new Promise((resolve, reject) => {
      workerPending.set(id, { resolve, reject })
      w.postMessage({
        id,
        inputBuffer: buf,
        inputW: INPUT_W,
        inputH: INPUT_H,
        srcW,
        srcH,
        scale,
        scoreThreshold,
        nmsThreshold
      }, [buf.buffer])
    })
  } catch (err) {
    console.warn('[yunetDetector] detect error:', err)
    return null
  } finally {
    isRunning = false
  }
}
