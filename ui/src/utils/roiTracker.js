/**
 * 軽量・高速ビジュアル ROI トラッカー（YCbCr カラー + ZNCC + アンカー保護 + カメラ動き補償対応）
 * - 160x120 程度の縮小画像上で 1〜3ms 程度で動作
 * - 輝度構造（ZNCC）と色度（Cb/Cr）および明度一致を組み合わせ、肌・バスト以外の背景オブジェクトへの誤吸着を防止
 * - Step 2（骨格検出時）の初期テンプレートを不変アンカーとして保持し、ドリフト（見当違いの物体への乗り移り）を防止
 * - カメラ回転・ズーム後の予測位置を受け取って狭い探索窓＋空間事前分布（ガウス重み）で安定追従
 */

const TEMPLATE_W = 16
const TEMPLATE_H = 16
const PATCH_LEN = TEMPLATE_W * TEMPLATE_H
const SEARCH_STEP = 2

function createPatch () {
  return {
    yNorm: new Float32Array(PATCH_LEN),
    cb: new Float32Array(PATCH_LEN),
    cr: new Float32Array(PATCH_LEN),
    meanY: 0,
    stdY: 0
  }
}

function copyPatch (src, dst) {
  dst.yNorm.set(src.yNorm)
  dst.cb.set(src.cb)
  dst.cr.set(src.cr)
  dst.meanY = src.meanY
  dst.stdY = src.stdY
}

function extractYCbCr (canvas) {
  const w = canvas.width
  const h = canvas.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx || w <= 0 || h <= 0) return null
  const rgba = ctx.getImageData(0, 0, w, h).data
  const len = w * h
  const y = new Float32Array(len)
  const cb = new Float32Array(len)
  const cr = new Float32Array(len)
  for (let i = 0, p = 0; i < len; i++, p += 4) {
    const r = rgba[p]
    const g = rgba[p + 1]
    const b = rgba[p + 2]
    y[i] = 0.299 * r + 0.587 * g + 0.114 * b
    cb[i] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b
    cr[i] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b
  }
  return { y, cb, cr, w, h }
}

function samplePatch (frame, cx, cy, bw, bh, out) {
  const { y, cb, cr, w: imgW, h: imgH } = frame
  const x0 = cx - bw * 0.5
  const y0 = cy - bh * 0.5
  let sumY = 0
  let idx = 0

  for (let ty = 0; ty < TEMPLATE_H; ty++) {
    const sy = Math.min(imgH - 1, Math.max(0, Math.round(y0 + ((ty + 0.5) / TEMPLATE_H) * bh)))
    const rowOff = sy * imgW
    for (let tx = 0; tx < TEMPLATE_W; tx++) {
      const sx = Math.min(imgW - 1, Math.max(0, Math.round(x0 + ((tx + 0.5) / TEMPLATE_W) * bw)))
      const pos = rowOff + sx
      const yv = y[pos]
      out.yNorm[idx] = yv
      out.cb[idx] = cb[pos]
      out.cr[idx] = cr[pos]
      sumY += yv
      idx++
    }
  }

  const meanY = sumY / PATCH_LEN
  let normSq = 0
  for (let i = 0; i < PATCH_LEN; i++) {
    const d = out.yNorm[i] - meanY
    out.yNorm[i] = d
    normSq += d * d
  }
  const norm = Math.sqrt(normSq)
  out.meanY = meanY
  out.stdY = norm / Math.sqrt(PATCH_LEN)
  if (norm < 1e-3) {
    out.yNorm.fill(0)
    return false
  }
  const inv = 1 / norm
  for (let i = 0; i < PATCH_LEN; i++) {
    out.yNorm[i] *= inv
  }
  return true
}

function comparePatch (cand, ref) {
  let znccY = 0
  let chromaAbsErr = 0
  const cY = cand.yNorm
  const rY = ref.yNorm
  const cCb = cand.cb
  const rCb = ref.cb
  const cCr = cand.cr
  const rCr = ref.cr

  for (let i = 0; i < PATCH_LEN; i++) {
    znccY += cY[i] * rY[i]
    chromaAbsErr += Math.abs(cCb[i] - rCb[i]) + Math.abs(cCr[i] - rCr[i])
  }

  const structSim = Math.max(0, Math.min(1, znccY))
  const meanChromaErr = chromaAbsErr / (PATCH_LEN * 2)
  const chromaSim = Math.exp(-meanChromaErr / 13.0)
  const lumaDiff = Math.abs(cand.meanY - ref.meanY)
  const lumaSim = Math.exp(-lumaDiff / 42.0)

  const score = 0.42 * structSim + 0.43 * chromaSim + 0.15 * lumaSim
  return { score, structSim, chromaSim, lumaSim }
}

export class VisualRoiTracker {
  constructor () {
    this.initialized = false
    this.anchor = createPatch()
    this.template = createPatch()
    this.scratch = createPatch()
    this.roi = null // normalized { cx, cy, width, height }
    this.lostCount = 0
  }

  reset () {
    this.initialized = false
    this.roi = null
    this.lostCount = 0
  }

  init (canvas, normBox) {
    if (!canvas || !normBox) return false
    const frame = extractYCbCr(canvas)
    if (!frame) return false

    const width = Math.max(0.08, Math.min(0.75, normBox.width))
    const height = Math.max(0.08, Math.min(0.75, normBox.height))
    const bw = Math.max(12, width * frame.w)
    const bh = Math.max(12, height * frame.h)
    const cx = normBox.cx * frame.w
    const cy = normBox.cy * frame.h

    if (!samplePatch(frame, cx, cy, bw, bh, this.anchor)) return false
    // 完全に平坦な領域（壁・黒画面など）はテンプレートとして拒否
    if (this.anchor.stdY < 3.0) return false

    copyPatch(this.anchor, this.template)
    this.roi = {
      cx: normBox.cx,
      cy: normBox.cy,
      width,
      height
    }
    this.initialized = true
    this.lostCount = 0
    return true
  }

  /**
   * @param {HTMLCanvasElement} canvas 実ビューポート縮小キャンバス
   * @param {{cx:number, cy:number, width:number, height:number}|null} predictedBox 3Dカメラ動き補償済みの予測ROI
   * @param {{radiusScale?:number, spatialWeight?:number, allowTemplateUpdate?:boolean, maxJumpNorm?:number}} [options]
   */
  update (canvas, predictedBox = null, options = {}) {
    if (!this.initialized || !this.roi || !canvas) return null
    const frame = extractYCbCr(canvas)
    if (!frame) return null

    const radiusScale = Math.max(0.25, Math.min(1.2, options.radiusScale ?? 1.0))
    const spatialWeight = Math.max(0.15, Math.min(0.8, options.spatialWeight ?? 0.30))
    const allowTemplateUpdate = options.allowTemplateUpdate !== false
    const maxJumpNorm = Math.max(0.03, Math.min(0.25, options.maxJumpNorm ?? 0.10))

    const { w, h } = frame
    const refBox = predictedBox || this.roi
    const baseCx = refBox.cx * w
    const baseCy = refBox.cy * h
    const baseBw = Math.max(12, Math.min(w * 0.78, refBox.width * w))
    const baseBh = Math.max(12, Math.min(h * 0.78, refBox.height * h))

    // カメラ動き補償済みのため、探索範囲は予測中心の近傍に限定（初動時はさらに狭く抑制）
    const radiusX = Math.max(4, Math.min(18, Math.round(baseBw * 0.25 * radiusScale)))
    const radiusY = Math.max(4, Math.min(16, Math.round(baseBh * 0.25 * radiusScale)))
    const invRx2 = 1 / (radiusX * radiusX + 1e-4)
    const invRy2 = 1 / (radiusY * radiusY + 1e-4)

    let bestRanked = -1
    let bestRawScore = -1
    let bestCx = baseCx
    let bestCy = baseCy

    // 1. 粗探索（予測位置近傍の並進）
    for (let dy = -radiusY; dy <= radiusY; dy += SEARCH_STEP) {
      const cy = baseCy + dy
      if (cy < baseBh * 0.25 || cy > h - baseBh * 0.25) continue
      const ny2 = dy * dy * invRy2
      for (let dx = -radiusX; dx <= radiusX; dx += SEARCH_STEP) {
        const cx = baseCx + dx
        if (cx < baseBw * 0.25 || cx > w - baseBw * 0.25) continue
        if (!samplePatch(frame, cx, cy, baseBw, baseBh, this.scratch)) continue
        const { score } = comparePatch(this.scratch, this.template)
        // 予測中心に近い候補を優先（初動時は強く中心に留める）
        const spatialPrior = Math.exp(-spatialWeight * (dx * dx * invRx2 + ny2))
        const ranked = score * spatialPrior
        if (ranked > bestRanked) {
          bestRanked = ranked
          bestRawScore = score
          bestCx = cx
          bestCy = cy
        }
      }
    }

    // 2. 精密探索（±1px）+ マルチスケール（0.95x / 1.0x / 1.05x）
    let bestScale = 1.0
    const scales = [0.95, 1.0, 1.05]
    let refinedRanked = bestRanked
    let refinedScore = bestRawScore
    let refinedCx = bestCx
    let refinedCy = bestCy

    for (let sIdx = 0; sIdx < scales.length; sIdx++) {
      const s = scales[sIdx]
      const bw = Math.max(12, Math.min(w * 0.78, baseBw * s))
      const bh = Math.max(12, Math.min(h * 0.78, baseBh * s))
      const scalePrior = s === 1.0 ? 1.0 : 0.985
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = bestCx + dx
          const cy = bestCy + dy
          if (cx < bw * 0.25 || cx > w - bw * 0.25 || cy < bh * 0.25 || cy > h - bh * 0.25) continue
          if (!samplePatch(frame, cx, cy, bw, bh, this.scratch)) continue
          const { score } = comparePatch(this.scratch, this.template)
          const rdx = cx - baseCx
          const rdy = cy - baseCy
          const spatialPrior = Math.exp(-spatialWeight * (rdx * rdx * invRx2 + rdy * rdy * invRy2))
          const ranked = score * spatialPrior * scalePrior
          if (ranked > refinedRanked) {
            refinedRanked = ranked
            refinedScore = score
            refinedCx = cx
            refinedCy = cy
            bestScale = s
          }
        }
      }
    }

    // 1ステップあたりの移動量を抑制（初動の急ジャンプ防止）
    const maxShiftX = maxJumpNorm * w
    const maxShiftY = maxJumpNorm * h
    const shiftX = refinedCx - baseCx
    const shiftY = refinedCy - baseCy
    if (Math.abs(shiftX) > maxShiftX) {
      refinedCx = baseCx + Math.sign(shiftX) * maxShiftX
    }
    if (Math.abs(shiftY) > maxShiftY) {
      refinedCy = baseCy + Math.sign(shiftY) * maxShiftY
    }

    // 3. 不変アンカー（Step 2 骨格初期化時の本来のバスト見た目）との照合で誤吸着・ドリフトを厳格に遮断
    const finalBw = Math.max(12, Math.min(w * 0.78, baseBw * (1 + (bestScale - 1) * 0.35)))
    const finalBh = Math.max(12, Math.min(h * 0.78, baseBh * (1 + (bestScale - 1) * 0.35)))
    const sampled = samplePatch(frame, refinedCx, refinedCy, finalBw, finalBh, this.scratch)
    if (!sampled) {
      this.lostCount += 1
      return { lost: true, lostCount: this.lostCount, score: 0 }
    }

    const anchorCmp = comparePatch(this.scratch, this.anchor)
    const isValid = refinedScore >= 0.62 && anchorCmp.score >= 0.56 && anchorCmp.chromaSim >= 0.48

    if (!isValid) {
      this.lostCount += 1
      return { lost: true, lostCount: this.lostCount, score: Math.min(refinedScore, anchorCmp.score) }
    }

    this.lostCount = 0

    // 高信頼かつアンカーとも強く一致する場合のみテンプレートを微調整（初動は更新停止してドリフト防止）
    if (allowTemplateUpdate && refinedScore >= 0.78 && anchorCmp.score >= 0.70) {
      const lr = 0.04
      let sumSq = 0
      for (let i = 0; i < PATCH_LEN; i++) {
        const yv = this.template.yNorm[i] * (1 - lr) + this.scratch.yNorm[i] * lr
        this.template.yNorm[i] = yv
        sumSq += yv * yv
        this.template.cb[i] = this.template.cb[i] * (1 - lr) + this.scratch.cb[i] * lr
        this.template.cr[i] = this.template.cr[i] * (1 - lr) + this.scratch.cr[i] * lr
      }
      const inv = 1 / (Math.sqrt(sumSq) + 1e-6)
      for (let i = 0; i < PATCH_LEN; i++) {
        this.template.yNorm[i] *= inv
      }
      this.template.meanY = this.template.meanY * (1 - lr) + this.scratch.meanY * lr
    }

    this.roi = {
      cx: Math.max(0.05, Math.min(0.95, refinedCx / w)),
      cy: Math.max(0.05, Math.min(0.95, refinedCy / h)),
      width: Math.max(0.08, Math.min(0.75, finalBw / w)),
      height: Math.max(0.08, Math.min(0.75, finalBh / h))
    }

    return {
      lost: false,
      cx: this.roi.cx,
      cy: this.roi.cy,
      width: this.roi.width,
      height: this.roi.height,
      score: Math.min(refinedScore, anchorCmp.score),
      source: 'roi'
    }
  }
}
