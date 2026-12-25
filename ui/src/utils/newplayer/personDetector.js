const INPUT_W = 640
const INPUT_H = 480

/**
 * PersonDetector:
 * 左眼元映像全体から 1〜5 人程度の人物 Box を軽量 ONNX (YOLOv8n / Web Worker) で検出する。
 * ImageBitmap Zero-Copy 転送により、メインスレッドでの getImageData・ピクセル変換ループを排除する。
 */
export class PersonDetector {
  constructor (options = {}) {
    this.preferWebGpu = options.preferWebGpu !== false
    this.worker = null
    this.workerFailed = false
    this.seq = 0
    this.pending = new Map()
    this.isRunning = false
    this.padCanvas = null
    this.padCtx = null
    this.lastInferMs = 0
    this.provider = 'wasm'
  }

  setPreferWebGpu (prefer) {
    this.preferWebGpu = Boolean(prefer)
  }

  _ensureWorker () {
    if (this.worker) return this.worker
    if (this.workerFailed || typeof Worker === 'undefined') return null
    try {
      this.worker = new Worker(new URL('./personDet.worker.js', import.meta.url), { type: 'module' })
      this.worker.onmessage = (event) => {
        const { id, ok, boxes, inferMs, provider, error } = event.data || {}
        const p = this.pending.get(id)
        if (!p) return
        this.pending.delete(id)
        if (ok) {
          if (typeof inferMs === 'number') this.lastInferMs = inferMs
          if (provider) this.provider = provider
          p.resolve(boxes || [])
        } else {
          p.reject(new Error(error || 'personDet worker failed'))
        }
      }
      this.worker.onerror = (err) => {
        console.warn('[PersonDetector] worker error:', err)
        this.workerFailed = true
        this.pending.forEach(p => p.reject(new Error('personDet worker crashed')))
        this.pending.clear()
        this.worker = null
      }
      return this.worker
    } catch (err) {
      console.warn('[PersonDetector] worker init failed:', err)
      this.workerFailed = true
      return null
    }
  }

  async warmup () {
    const w = this._ensureWorker()
    if (!w) return false
    const id = ++this.seq
    try {
      await new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject })
        w.postMessage({ id, type: 'warmup', preferWebGpu: this.preferWebGpu })
      })
      return true
    } catch (e) {
      return false
    }
  }

  /**
   * 既に生成済みの ImageBitmap をそのまま Worker へ Zero-Copy 転送して検出する（最軽量パス）。
   */
  async detectBitmap (bitmap, scoreThreshold = 0.32, nmsThreshold = 0.45) {
    if (!bitmap) return null
    if (this.isRunning) {
      try { bitmap.close() } catch (e) {}
      return null
    }
    const w = this._ensureWorker()
    if (!w) {
      try { bitmap.close() } catch (e) {}
      return null
    }
    this.isRunning = true
    try {
      const id = ++this.seq
      return await new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject })
        w.postMessage({
          id,
          type: 'detect',
          imageBitmap: bitmap,
          scoreThreshold,
          nmsThreshold,
          preferWebGpu: this.preferWebGpu
        }, [bitmap])
      })
    } catch (err) {
      console.warn('[PersonDetector] detectBitmap error:', err)
      return null
    } finally {
      this.isRunning = false
    }
  }

  /**
   * 左眼元映像全体から人物 Box[] (正規化 0..1) を検出する。
   *
   * @param {HTMLCanvasElement} canvas
   * @param {number} scoreThreshold
   * @param {number} nmsThreshold
   * @returns {Promise<Array<{ x1: number, y1: number, x2: number, y2: number, score: number }> | null>}
   */
  async detect (canvas, scoreThreshold = 0.32, nmsThreshold = 0.45) {
    if (!canvas || !canvas.width || !canvas.height) return null
    if (this.isRunning) return null
    const w = this._ensureWorker()
    if (!w) return null

    this.isRunning = true
    try {
      const canUseBitmap = typeof createImageBitmap === 'function' && typeof OffscreenCanvas !== 'undefined'
      if (canUseBitmap) {
        const bitmap = await createImageBitmap(canvas)
        const id = ++this.seq
        return await new Promise((resolve, reject) => {
          this.pending.set(id, { resolve, reject })
          w.postMessage({
            id,
            type: 'detect',
            imageBitmap: bitmap,
            scoreThreshold,
            nmsThreshold,
            preferWebGpu: this.preferWebGpu
          }, [bitmap])
        })
      }

      // フォールバック (OffscreenCanvas 非対応環境)
      const srcW = canvas.width
      const srcH = canvas.height
      const scale = Math.min(INPUT_W / srcW, INPUT_H / srcH)
      const drawW = Math.max(1, Math.round(srcW * scale))
      const drawH = Math.max(1, Math.round(srcH * scale))
      const padX = Math.floor((INPUT_W - drawW) * 0.5)
      const padY = Math.floor((INPUT_H - drawH) * 0.5)

      if (!this.padCanvas) {
        this.padCanvas = document.createElement('canvas')
        this.padCanvas.width = INPUT_W
        this.padCanvas.height = INPUT_H
        this.padCtx = this.padCanvas.getContext('2d', { willReadFrequently: true })
      }
      this.padCtx.fillStyle = '#727272'
      this.padCtx.fillRect(0, 0, INPUT_W, INPUT_H)
      this.padCtx.drawImage(canvas, 0, 0, srcW, srcH, padX, padY, drawW, drawH)

      const imgData = this.padCtx.getImageData(0, 0, INPUT_W, INPUT_H).data
      const planeSize = INPUT_W * INPUT_H
      const buf = new Float32Array(3 * planeSize)
      const inv255 = 1 / 255
      for (let i = 0; i < planeSize; i++) {
        const off = i * 4
        buf[i] = imgData[off] * inv255
        buf[planeSize + i] = imgData[off + 1] * inv255
        buf[planeSize * 2 + i] = imgData[off + 2] * inv255
      }

      const id = ++this.seq
      return await new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject })
        w.postMessage({
          id,
          type: 'detect',
          inputBuffer: buf,
          srcW,
          srcH,
          scale,
          padX,
          padY,
          scoreThreshold,
          nmsThreshold,
          preferWebGpu: this.preferWebGpu
        }, [buf.buffer])
      })
    } catch (err) {
      console.warn('[PersonDetector] detect error:', err)
      return null
    } finally {
      this.isRunning = false
    }
  }

  dispose () {
    if (this.worker) {
      try { this.worker.terminate() } catch (e) {}
      this.worker = null
    }
    this.pending.clear()
  }
}
