import * as THREE from 'three'
import { directionToLeftEyeImage, leftEyeBoxToViewSpec } from './projectionMapper'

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
    this.warpSrcCanvas = null
    this.warpSrcCtx = null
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
   * 高歪み領域では接平面ゆがみ補正後の画像をそのままサムネイル化する。
   */
  async cropLeftEyeThumbBlobUrl (video, normBox, size = 160, projectionMode = '180_sbs') {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || !normBox) return ''
    const eyeW = Math.floor(video.videoWidth * 0.5)
    const eyeH = video.videoHeight
    if (eyeW < 32 || eyeH < 32) return ''

    // 高歪み領域は非同期接平面補正（8K動画同期リードバック回避）後の ROI をそのままサムネイル表示に利用する
    const rectRoi = await this.extractRectilinearRoiAsync(video, normBox, projectionMode, 0.22, size, 224)
    if (rectRoi && rectRoi.canvas) {
      const { canvas, ctx } = this._ensureCanvas('thumbCanvas', 'thumbCtx', size, size)
      if (ctx) {
        try {
          ctx.clearRect(0, 0, size, size)
          ctx.drawImage(rectRoi.canvas, 0, 0, size, size)
          if (typeof canvas.toBlob === 'function') {
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82))
            return blob ? URL.createObjectURL(blob) : ''
          }
          return canvas.toDataURL('image/jpeg', 0.82)
        } catch (e) {
          // fallback to raw crop below
        }
      }
    }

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
      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(video, sx, sy, sq, sq, {
          resizeWidth: size,
          resizeHeight: size,
          resizeQuality: 'low'
        })
        ctx.drawImage(bitmap, 0, 0, size, size)
        try { bitmap.close() } catch (e) {}
      } else {
        ctx.drawImage(video, sx, sy, sq, sq, 0, 0, size, size)
      }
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
   * 非同期 ImageBitmap 経由で対象1人の正規化ROIを再利用 canvas へ抽出する（8K動画の同期 drawImage カクつき回避）。
   */
  async extractLeftEyeRoiCanvasAsync (video, normBox, padRatio = 0.12, maxSize = 360) {
    const bmpRes = await this.extractLeftEyeRoiBitmap(video, normBox, padRatio, maxSize)
    if (bmpRes && bmpRes.bitmap) {
      const { canvas, ctx } = this._ensureCanvas('roiCanvas', 'roiCtx', bmpRes.outW, bmpRes.outH)
      if (ctx) {
        ctx.drawImage(bmpRes.bitmap, 0, 0, bmpRes.outW, bmpRes.outH)
        try { bmpRes.bitmap.close() } catch (e) {}
        return { canvas, rect: bmpRes.roiBox }
      }
      try { bmpRes.bitmap.close() } catch (e) {}
    }
    return this.extractLeftEyeRoi(video, normBox, padRatio, maxSize)
  }

  /**
   * 歪みが大きい上下端・外周の頭部ROIのみ、非同期 ImageBitmap 経由で
   * 球面→接平面（Rectilinear 透視投影）にゼロアロケーション・リサンプリングする。
   * 8K動画のメインスレッド同期リードバックおよび GC カクつきを防止する。
   */
  async extractRectilinearRoiAsync (video, normBox, projectionMode = '180_sbs', paddingRatio = 0.12, outSize = 192, srcMax = 288) {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || !normBox) return null
    const eyeW = Math.floor(video.videoWidth * 0.5)
    const eyeH = video.videoHeight
    if (eyeW < 32 || eyeH < 32) return null

    const cx = (normBox.x1 + normBox.x2) * 0.5
    const cy = (normBox.y1 + normBox.y2) * 0.5
    const isFisheye = projectionMode === 'fisheye190'
    const isHighDistortion = isFisheye
      ? Math.hypot((cx - 0.5) * 2, (cy - 0.5) * 2) > 0.40
      : (cy < 0.34 || cy > 0.66 || normBox.y1 < 0.24 || normBox.y2 > 0.76)
    if (!isHighDistortion) return null

    const bw = Math.max(0.02, normBox.x2 - normBox.x1)
    const bh = Math.max(0.02, normBox.y2 - normBox.y1)
    const paddedBox = {
      x1: Math.max(0.001, normBox.x1 - bw * paddingRatio),
      y1: Math.max(0.001, normBox.y1 - bh * paddingRatio),
      x2: Math.min(0.999, normBox.x2 + bw * paddingRatio),
      y2: Math.min(0.999, normBox.y2 + bh * paddingRatio)
    }
    if (paddedBox.x2 - paddedBox.x1 < 0.02 || paddedBox.y2 - paddedBox.y1 < 0.02) return null

    const spec = leftEyeBoxToViewSpec(paddedBox, projectionMode)
    const centerDir = spec.centerDir.clone().normalize()
    const worldUp = new THREE.Vector3(0, 1, 0)
    let right = new THREE.Vector3().crossVectors(centerDir, worldUp)
    if (right.lengthSq() < 1e-6) {
      right = new THREE.Vector3(0, 0, -1)
    } else {
      right.normalize()
    }
    const up = new THREE.Vector3().crossVectors(right, centerDir).normalize()

    const maxHalfAngleRad = (Math.max(spec.spanH, spec.spanV) * 0.5 * Math.PI) / 180
    const halfTan = Math.tan(Math.max(0.18, Math.min(0.85, maxHalfAngleRad)))

    const cDx = centerDir.x
    const cDy = centerDir.y
    const cDz = centerDir.z
    const rX = right.x
    const rY = right.y
    const rZ = right.z
    const uX = up.x
    const uY = up.y
    const uZ = up.z
    const invPi = 1 / Math.PI
    const fisheyeHalfFov = ((190 * Math.PI) / 180) * 0.5

    // 変換元左眼映像の最小外接矩形を算出（8K動画全体の getImageData を回避）
    const sampleDir = new THREE.Vector3()
    let minU = 1
    let minV = 1
    let maxU = 0
    let maxV = 0
    for (let gy = 0; gy <= 4; gy++) {
      const py = (1 - (gy / 4) * 2) * halfTan
      for (let gx = 0; gx <= 4; gx++) {
        const px = ((gx / 4) * 2 - 1) * halfTan
        sampleDir.set(cDx + rX * px + uX * py, cDy + rY * px + uY * py, cDz + rZ * px + uZ * py).normalize()
        const pt = directionToLeftEyeImage(sampleDir, projectionMode)
        if (pt.x < minU) minU = pt.x
        if (pt.x > maxU) maxU = pt.x
        if (pt.y < minV) minV = pt.y
        if (pt.y > maxV) maxV = pt.y
      }
    }
    const srcMargin = 0.03
    const rx1 = Math.max(0, minU - srcMargin)
    const ry1 = Math.max(0, minV - srcMargin)
    const rx2 = Math.min(1, maxU + srcMargin)
    const ry2 = Math.min(1, maxV + srcMargin)
    const sx = Math.floor(rx1 * eyeW)
    const sy = Math.floor(ry1 * eyeH)
    const sw = Math.max(16, Math.min(eyeW - sx, Math.round((rx2 - rx1) * eyeW)))
    const sh = Math.max(16, Math.min(eyeH - sy, Math.round((ry2 - ry1) * eyeH)))

    const srcScale = Math.min(1, srcMax / Math.max(sw, sh))
    const srcW = Math.max(32, Math.round(sw * srcScale))
    const srcH = Math.max(32, Math.round(sh * srcScale))

    // 非同期 ImageBitmap で GPU→CPU のメインスレッド同期リードバックを回避
    let srcBitmap = null
    if (typeof createImageBitmap === 'function') {
      try {
        srcBitmap = await createImageBitmap(video, sx, sy, sw, sh, {
          resizeWidth: srcW,
          resizeHeight: srcH,
          resizeQuality: 'low'
        })
      } catch (e) {
        srcBitmap = null
      }
    }

    const { canvas: srcCanvas, ctx: srcCtx } = this._ensureCanvas('warpSrcCanvas', 'warpSrcCtx', srcW, srcH)
    if (!srcCtx) {
      if (srcBitmap) { try { srcBitmap.close() } catch (e) {} }
      return null
    }

    let srcData
    try {
      if (srcBitmap) {
        srcCtx.drawImage(srcBitmap, 0, 0, srcW, srcH)
        try { srcBitmap.close() } catch (e) {}
      } else {
        srcCtx.drawImage(video, sx, sy, sw, sh, 0, 0, srcW, srcH)
      }
      srcData = srcCtx.getImageData(0, 0, srcW, srcH).data
    } catch (e) {
      if (srcBitmap) { try { srcBitmap.close() } catch (e2) {} }
      return null
    }

    const { canvas: dstCanvas, ctx: dstCtx } = this._ensureCanvas('roiCanvas', 'roiCtx', outSize, outSize)
    if (!dstCtx) return null
    const dstImg = dstCtx.createImageData(outSize, outSize)
    const dstData = dstImg.data

    const uBase = sx / eyeW
    const vBase = sy / eyeH
    const invUSpan = 1 / (sw / eyeW)
    const invVSpan = 1 / (sh / eyeH)
    const maxSrcX = srcW - 1
    const maxSrcY = srcH - 1
    const step = 2 / outSize

    // インライン計算でループ内の Vector3 / Object アロケーションを完全にゼロ化
    for (let oy = 0; oy < outSize; oy++) {
      const py = (1 - (oy + 0.5) * step) * halfTan
      const by = cDy + uY * py
      const bx = cDx + uX * py
      const bz = cDz + uZ * py
      const rowOff = oy * outSize * 4
      for (let ox = 0; ox < outSize; ox++) {
        const px = ((ox + 0.5) * step - 1) * halfTan
        let vx = bx + rX * px
        let vy = by + rY * px
        let vz = bz + rZ * px
        const invLen = 1 / (Math.sqrt(vx * vx + vy * vy + vz * vz) || 1)
        vx *= invLen
        vy *= invLen
        vz *= invLen

        const dOff = rowOff + ox * 4
        let u = 0
        let v = 0
        let inBounds = false

        if (isFisheye) {
          const c = Math.max(-1, Math.min(1, -vx))
          const theta = Math.acos(c)
          const rho = theta / fisheyeHalfFov
          if (rho <= 1.0) {
            const len2d = Math.hypot(-vz, vy)
            const nx = len2d > 1e-6 ? (-vz / len2d) : 0
            const ny = len2d > 1e-6 ? (vy / len2d) : 0
            u = 0.5 + 0.5 * rho * nx
            v = 0.5 - 0.5 * rho * ny
            inBounds = true
          }
        } else if (vx <= 0.02) {
          const negX = vx < 0 ? -vx : 0
          u = Math.atan2(negX, vz) * invPi
          v = Math.acos(Math.max(-1, Math.min(1, vy))) * invPi
          inBounds = true
        }

        if (!inBounds) {
          dstData[dOff] = 0
          dstData[dOff + 1] = 0
          dstData[dOff + 2] = 0
          dstData[dOff + 3] = 255
          continue
        }
        const fx = (u - uBase) * invUSpan * maxSrcX
        const fy = (v - vBase) * invVSpan * maxSrcY
        if (fx < 0 || fx > maxSrcX || fy < 0 || fy > maxSrcY) {
          dstData[dOff] = 0
          dstData[dOff + 1] = 0
          dstData[dOff + 2] = 0
          dstData[dOff + 3] = 255
          continue
        }
        const x0 = fx | 0
        const y0 = fy | 0
        const x1 = x0 < maxSrcX ? x0 + 1 : maxSrcX
        const y1 = y0 < maxSrcY ? y0 + 1 : maxSrcY
        const tx = fx - x0
        const ty = fy - y0
        const i00 = (y0 * srcW + x0) * 4
        const i10 = (y0 * srcW + x1) * 4
        const i01 = (y1 * srcW + x0) * 4
        const i11 = (y1 * srcW + x1) * 4
        const w00 = (1 - tx) * (1 - ty)
        const w10 = tx * (1 - ty)
        const w01 = (1 - tx) * ty
        const w11 = tx * ty
        dstData[dOff] = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11
        dstData[dOff + 1] = srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11
        dstData[dOff + 2] = srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11
        dstData[dOff + 3] = 255
      }
    }
    dstCtx.putImageData(dstImg, 0, 0)

    return {
      canvas: dstCanvas,
      rect: { x1: uBase, y1: vBase, x2: uBase + (sw / eyeW), y2: vBase + (sh / eyeH) },
      isRectilinear: true,
      mapPointToLeftEye (nx, ny) {
        const px = (nx * 2 - 1) * halfTan
        const py = (1 - ny * 2) * halfTan
        const d = centerDir.clone().addScaledVector(right, px).addScaledVector(up, py).normalize()
        const pt = directionToLeftEyeImage(d, projectionMode)
        return { x: pt.x, y: pt.y }
      }
    }
  }

  /**
   * 歪みが大きい上下端・外周の頭部ROIのみ、球面→接平面（Rectilinear 透視投影）にリサンプリングして
   * YuNet / ArcFace が正確に認識できる「正面平面に近い画像」を生成する。
   * 低歪みの中央領域では null を返す（呼び出し元は高速な extractLeftEyeRoi を使う）。
   */
  extractRectilinearRoi (video, normBox, projectionMode = '180_sbs', paddingRatio = 0.15, outSize = 224) {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || !normBox) return null
    const eyeW = Math.floor(video.videoWidth * 0.5)
    const eyeH = video.videoHeight
    if (eyeW < 32 || eyeH < 32) return null

    const cx = (normBox.x1 + normBox.x2) * 0.5
    const cy = (normBox.y1 + normBox.y2) * 0.5
    const isHighDistortion = projectionMode === 'fisheye190'
      ? Math.hypot((cx - 0.5) * 2, (cy - 0.5) * 2) > 0.40
      : (cy < 0.34 || cy > 0.66 || normBox.y1 < 0.24 || normBox.y2 > 0.76)
    if (!isHighDistortion) return null

    const bw = Math.max(0.02, normBox.x2 - normBox.x1)
    const bh = Math.max(0.02, normBox.y2 - normBox.y1)
    const paddedBox = {
      x1: Math.max(0.001, normBox.x1 - bw * paddingRatio),
      y1: Math.max(0.001, normBox.y1 - bh * paddingRatio),
      x2: Math.min(0.999, normBox.x2 + bw * paddingRatio),
      y2: Math.min(0.999, normBox.y2 + bh * paddingRatio)
    }
    if (paddedBox.x2 - paddedBox.x1 < 0.02 || paddedBox.y2 - paddedBox.y1 < 0.02) return null

    const spec = leftEyeBoxToViewSpec(paddedBox, projectionMode)
    const centerDir = spec.centerDir.clone().normalize()
    const worldUp = new THREE.Vector3(0, 1, 0)
    let right = new THREE.Vector3().crossVectors(centerDir, worldUp)
    if (right.lengthSq() < 1e-6) {
      right = new THREE.Vector3(0, 0, -1)
    } else {
      right.normalize()
    }
    const up = new THREE.Vector3().crossVectors(right, centerDir).normalize()

    const maxHalfAngleRad = (Math.max(spec.spanH, spec.spanV) * 0.5 * Math.PI) / 180
    const halfTan = Math.tan(Math.max(0.18, Math.min(0.85, maxHalfAngleRad)))

    const sampleDir = new THREE.Vector3()
    // 変換元左眼映像の最小外接矩形を算出（8K動画全体の getImageData を回避）
    let minU = 1
    let minV = 1
    let maxU = 0
    let maxV = 0
    for (let gy = 0; gy <= 4; gy++) {
      const py = (1 - (gy / 4) * 2) * halfTan
      for (let gx = 0; gx <= 4; gx++) {
        const px = ((gx / 4) * 2 - 1) * halfTan
        sampleDir.copy(centerDir).addScaledVector(right, px).addScaledVector(up, py).normalize()
        const pt = directionToLeftEyeImage(sampleDir, projectionMode)
        if (pt.x < minU) minU = pt.x
        if (pt.x > maxU) maxU = pt.x
        if (pt.y < minV) minV = pt.y
        if (pt.y > maxV) maxV = pt.y
      }
    }
    const srcMargin = 0.03
    const rx1 = Math.max(0, minU - srcMargin)
    const ry1 = Math.max(0, minV - srcMargin)
    const rx2 = Math.min(1, maxU + srcMargin)
    const ry2 = Math.min(1, maxV + srcMargin)
    const sx = Math.floor(rx1 * eyeW)
    const sy = Math.floor(ry1 * eyeH)
    const sw = Math.max(16, Math.min(eyeW - sx, Math.round((rx2 - rx1) * eyeW)))
    const sh = Math.max(16, Math.min(eyeH - sy, Math.round((ry2 - ry1) * eyeH)))

    const srcScale = Math.min(1, 480 / Math.max(sw, sh))
    const srcW = Math.max(32, Math.round(sw * srcScale))
    const srcH = Math.max(32, Math.round(sh * srcScale))
    const { canvas: srcCanvas, ctx: srcCtx } = this._ensureCanvas('warpSrcCanvas', 'warpSrcCtx', srcW, srcH)
    if (!srcCtx) return null

    let srcData
    try {
      srcCtx.drawImage(video, sx, sy, sw, sh, 0, 0, srcW, srcH)
      srcData = srcCtx.getImageData(0, 0, srcW, srcH).data
    } catch (e) {
      return null
    }

    const { canvas: dstCanvas, ctx: dstCtx } = this._ensureCanvas('roiCanvas', 'roiCtx', outSize, outSize)
    if (!dstCtx) return null
    const dstImg = dstCtx.createImageData(outSize, outSize)
    const dstData = dstImg.data

    const uBase = sx / eyeW
    const vBase = sy / eyeH
    const uSpan = sw / eyeW
    const vSpan = sh / eyeH
    const maxSrcX = srcW - 1
    const maxSrcY = srcH - 1

    for (let oy = 0; oy < outSize; oy++) {
      const py = (1 - ((oy + 0.5) / outSize) * 2) * halfTan
      const rowOff = oy * outSize * 4
      for (let ox = 0; ox < outSize; ox++) {
        const px = (((ox + 0.5) / outSize) * 2 - 1) * halfTan
        sampleDir.copy(centerDir).addScaledVector(right, px).addScaledVector(up, py).normalize()
        const pt = directionToLeftEyeImage(sampleDir, projectionMode)
        const dOff = rowOff + ox * 4
        if (!pt.inBounds) {
          dstData[dOff] = 0
          dstData[dOff + 1] = 0
          dstData[dOff + 2] = 0
          dstData[dOff + 3] = 255
          continue
        }
        const fx = ((pt.x - uBase) / uSpan) * maxSrcX
        const fy = ((pt.y - vBase) / vSpan) * maxSrcY
        if (fx < 0 || fx > maxSrcX || fy < 0 || fy > maxSrcY) {
          dstData[dOff] = 0
          dstData[dOff + 1] = 0
          dstData[dOff + 2] = 0
          dstData[dOff + 3] = 255
          continue
        }
        const x0 = Math.floor(fx)
        const y0 = Math.floor(fy)
        const x1 = Math.min(maxSrcX, x0 + 1)
        const y1 = Math.min(maxSrcY, y0 + 1)
        const tx = fx - x0
        const ty = fy - y0
        const i00 = (y0 * srcW + x0) * 4
        const i10 = (y0 * srcW + x1) * 4
        const i01 = (y1 * srcW + x0) * 4
        const i11 = (y1 * srcW + x1) * 4
        const w00 = (1 - tx) * (1 - ty)
        const w10 = tx * (1 - ty)
        const w01 = (1 - tx) * ty
        const w11 = tx * ty
        dstData[dOff] = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11
        dstData[dOff + 1] = srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11
        dstData[dOff + 2] = srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11
        dstData[dOff + 3] = 255
      }
    }
    dstCtx.putImageData(dstImg, 0, 0)

    return {
      canvas: dstCanvas,
      rect: { x1: uBase, y1: vBase, x2: uBase + uSpan, y2: vBase + vSpan },
      isRectilinear: true,
      mapPointToLeftEye (nx, ny) {
        const px = (nx * 2 - 1) * halfTan
        const py = (1 - ny * 2) * halfTan
        const d = centerDir.clone().addScaledVector(right, px).addScaledVector(up, py).normalize()
        const pt = directionToLeftEyeImage(d, projectionMode)
        return { x: pt.x, y: pt.y }
      }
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
