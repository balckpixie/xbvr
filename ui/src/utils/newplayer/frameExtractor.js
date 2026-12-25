/**
 * FrameExtractor:
 * HTMLVideoElement から「表示クロップに一切依存しない左眼元映像全体」と
 * 「対象1人の高解像度ROI」を抽出する。
 */
export class FrameExtractor {
  constructor () {
    this.fullCanvas = null
    this.fullCtx = null
    this.roiCanvas = null
    this.roiCtx = null
    this.thumbCanvas = null
    this.thumbCtx = null
  }

  _ensureCanvas (prop, ctxProp, w, h) {
    if (!this[prop]) {
      this[prop] = document.createElement('canvas')
      // willReadFrequently: true は 8K VR動画の drawImage(video) で毎回メインスレッド同期リードバックを発生させるため使用しない
      this[ctxProp] = this[prop].getContext('2d')
    }
    if (this[prop].width !== w || this[prop].height !== h) {
      this[prop].width = w
      this[prop].height = h
    }
    return { canvas: this[prop], ctx: this[ctxProp] }
  }

  /**
   * 動画の左半分（左眼元映像全体）を非同期 ImageBitmap として抽出する（メインスレッド同期リードバックなし）。
   */
  async extractLeftEyeBitmap (video, maxW = 512, maxH = 512) {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null
    if (typeof createImageBitmap !== 'function') return null
    const eyeW = Math.floor(video.videoWidth * 0.5)
    const eyeH = video.videoHeight
    if (eyeW < 32 || eyeH < 32) return null
    const scale = Math.min(1, maxW / eyeW, maxH / eyeH)
    const outW = Math.max(64, Math.round(eyeW * scale))
    const outH = Math.max(64, Math.round(eyeH * scale))
    try {
      const bitmap = await createImageBitmap(video, 0, 0, eyeW, eyeH, {
        resizeWidth: outW,
        resizeHeight: outH,
        resizeQuality: 'low'
      })
      return { bitmap, mediaTime: video.currentTime || 0, eyeW, eyeH }
    } catch (e) {
      return null
    }
  }

  /**
   * 左眼元映像から正方形サムネイルを非同期 Blob URL として生成する（同期 toDataURL のカクつきを排除）。
   */
  async cropLeftEyeThumbBlobUrl (video, normBox, size = 160) {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || !normBox) return ''
    const eyeW = Math.floor(video.videoWidth * 0.5)
    const eyeH = video.videoHeight
    if (eyeW < 32 || eyeH < 32) return ''

    const cx = ((normBox.x1 + normBox.x2) * 0.5) * eyeW
    const cy = ((normBox.y1 + normBox.y2) * 0.5) * eyeH
    const bw = Math.max(12, (normBox.x2 - normBox.x1) * eyeW)
    const bh = Math.max(12, (normBox.y2 - normBox.y1) * eyeH)
    const sq = Math.min(Math.max(bw, bh) * 1.25, eyeW, eyeH)
    const sx = Math.max(0, Math.min(eyeW - sq, Math.round(cx - sq * 0.5)))
    const sy = Math.max(0, Math.min(eyeH - sq, Math.round(cy - sq * 0.5)))

    const { canvas, ctx } = this._ensureCanvas('thumbCanvas', 'thumbCtx', size, size)
    if (!ctx) return ''
    try {
      ctx.clearRect(0, 0, size, size)
      ctx.drawImage(video, sx, sy, sq, sq, 0, 0, size, size)
      if (typeof canvas.toBlob === 'function') {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82))
        return blob ? URL.createObjectURL(blob) : ''
      }
      return canvas.toDataURL('image/jpeg', 0.82)
    } catch (e) {
      return ''
    }
  }

  /**
   * 動画の左半分（左眼元映像全体）を指定サイズで抽出する。
   *
   * @param {HTMLVideoElement} video
   * @param {number} maxW
   * @param {number} maxH
   * @returns {{ canvas: HTMLCanvasElement, mediaTime: number, eyeW: number, eyeH: number } | null}
   */
  extractLeftEyeFull (video, maxW = 512, maxH = 512) {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null
    const eyeW = Math.floor(video.videoWidth * 0.5)
    const eyeH = video.videoHeight
    if (eyeW < 32 || eyeH < 32) return null

    const scale = Math.min(1, maxW / eyeW, maxH / eyeH)
    const outW = Math.max(64, Math.round(eyeW * scale))
    const outH = Math.max(64, Math.round(eyeH * scale))
    const { canvas, ctx } = this._ensureCanvas('fullCanvas', 'fullCtx', outW, outH)
    if (!ctx) return null
    try {
      ctx.drawImage(video, 0, 0, eyeW, eyeH, 0, 0, outW, outH)
    } catch (e) {
      return null
    }
    return {
      canvas,
      mediaTime: video.currentTime || 0,
      eyeW,
      eyeH
    }
  }

  /**
   * 左眼元映像の生解像度から、対象1人の正規化ROIを非同期 ImageBitmap として切り出す（メインスレッド負荷ゼロ）。
   */
  async extractLeftEyeRoiBitmap (video, normBox, padRatio = 0.12, maxSize = 360) {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || !normBox) return null
    if (typeof createImageBitmap !== 'function') return null
    const eyeW = Math.floor(video.videoWidth * 0.5)
    const eyeH = video.videoHeight
    if (eyeW < 32 || eyeH < 32) return null

    const bw = Math.max(0.02, normBox.x2 - normBox.x1)
    const bh = Math.max(0.02, normBox.y2 - normBox.y1)
    const rx1 = Math.max(0, normBox.x1 - bw * padRatio)
    const ry1 = Math.max(0, normBox.y1 - bh * padRatio)
    const rx2 = Math.min(1, normBox.x2 + bw * padRatio)
    const ry2 = Math.min(1, normBox.y2 + bh * padRatio)

    const sx = Math.floor(rx1 * eyeW)
    const sy = Math.floor(ry1 * eyeH)
    const sw = Math.max(16, Math.floor((rx2 - rx1) * eyeW))
    const sh = Math.max(16, Math.floor((ry2 - ry1) * eyeH))
    const scale = Math.min(1, maxSize / Math.max(sw, sh))
    const outW = Math.max(32, Math.round(sw * scale))
    const outH = Math.max(32, Math.round(sh * scale))

    try {
      const bitmap = await createImageBitmap(video, sx, sy, sw, sh, {
        resizeWidth: outW,
        resizeHeight: outH,
        resizeQuality: 'low'
      })
      return {
        bitmap,
        roiBox: { x1: rx1, y1: ry1, x2: rx2, y2: ry2 },
        outW,
        outH
      }
    } catch (e) {
      return null
    }
  }

  /**
   * 左眼元映像の生解像度から、対象1人の正規化ROI (x1, y1, x2, y2) を高解像度で切り出す。
   *
   * @param {HTMLVideoElement} video
   * @param {{ x1: number, y1: number, x2: number, y2: number }} normBox
   * @param {number} paddingRatio
   * @param {number} maxDim
   * @returns {{ canvas: HTMLCanvasElement, rect: { x1: number, y1: number, x2: number, y2: number } } | null}
   */
  extractLeftEyeRoi (video, normBox, paddingRatio = 0.12, maxDim = 480) {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || !normBox) return null
    const eyeW = Math.floor(video.videoWidth * 0.5)
    const eyeH = video.videoHeight
    if (eyeW < 32 || eyeH < 32) return null

    const bw = Math.max(0.02, normBox.x2 - normBox.x1)
    const bh = Math.max(0.02, normBox.y2 - normBox.y1)
    const padX = bw * paddingRatio
    const padY = bh * paddingRatio

    const rx1 = Math.max(0, normBox.x1 - padX)
    const ry1 = Math.max(0, normBox.y1 - padY)
    const rx2 = Math.min(1, normBox.x2 + padX)
    const ry2 = Math.min(1, normBox.y2 + padY)
    if (rx2 - rx1 < 0.02 || ry2 - ry1 < 0.02) return null

    const sx = Math.floor(rx1 * eyeW)
    const sy = Math.floor(ry1 * eyeH)
    const sw = Math.max(16, Math.min(eyeW - sx, Math.round((rx2 - rx1) * eyeW)))
    const sh = Math.max(16, Math.min(eyeH - sy, Math.round((ry2 - ry1) * eyeH)))

    const scale = Math.min(1, maxDim / Math.max(sw, sh))
    const outW = Math.max(32, Math.round(sw * scale))
    const outH = Math.max(32, Math.round(sh * scale))
    const { canvas, ctx } = this._ensureCanvas('roiCanvas', 'roiCtx', outW, outH)
    if (!ctx) return null

    try {
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH)
    } catch (e) {
      return null
    }
    return {
      canvas,
      rect: {
        x1: sx / eyeW,
        y1: sy / eyeH,
        x2: (sx + sw) / eyeW,
        y2: (sy + sh) / eyeH
      }
    }
  }

  /**
   * 左眼元映像から正方形サムネイル (JPEG DataURL) を高解像度で切り出す。
   *
   * @param {HTMLVideoElement} video
   * @param {{ x1: number, y1: number, x2: number, y2: number }} normBox
   * @param {number} size
   * @returns {string}
   */
  cropLeftEyeThumbnail (video, normBox, size = 160) {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || !normBox) return ''
    const eyeW = Math.floor(video.videoWidth * 0.5)
    const eyeH = video.videoHeight
    if (eyeW < 32 || eyeH < 32) return ''

    const cx = ((normBox.x1 + normBox.x2) * 0.5) * eyeW
    const cy = ((normBox.y1 + normBox.y2) * 0.5) * eyeH
    const bw = Math.max(12, (normBox.x2 - normBox.x1) * eyeW)
    const bh = Math.max(12, (normBox.y2 - normBox.y1) * eyeH)
    const sq = Math.min(Math.max(bw, bh) * 1.25, eyeW, eyeH)
    const sx = Math.max(0, Math.min(eyeW - sq, Math.round(cx - sq * 0.5)))
    const sy = Math.max(0, Math.min(eyeH - sq, Math.round(cy - sq * 0.5)))

    const { canvas, ctx } = this._ensureCanvas('thumbCanvas', 'thumbCtx', size, size)
    if (!ctx) return ''
    try {
      ctx.clearRect(0, 0, size, size)
      ctx.drawImage(video, sx, sy, sq, sq, 0, 0, size, size)
      return canvas.toDataURL('image/jpeg', 0.85)
    } catch (e) {
      return ''
    }
  }
}
