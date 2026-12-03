/**
 * 軽量・高速ビジュアル ROI トラッカー（MOSSE / NCC + マルチスケール対応）
 * - 160x120 程度の縮小グレースケール画像上で 1〜3ms 程度で動作
 * - 位置追従に加えてスケール変化（0.94x / 1.0x / 1.06x）にも追従
 * - 信頼度低下によるロスト判定（フェイルセーフ復帰用）をサポート
 */

const TEMPLATE_W = 24
const TEMPLATE_H = 24
const SEARCH_STEP = 2

function extractGrayscale (canvas) {
  const w = canvas.width
  const h = canvas.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx || w <= 0 || h <= 0) return null
  const rgba = ctx.getImageData(0, 0, w, h).data
  const gray = new Float32Array(w * h)
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    // 輝度 + わずかに赤成分を重視（肌領域のコントラスト向上）
    gray[i] = 0.38 * rgba[p] + 0.48 * rgba[p + 1] + 0.14 * rgba[p + 2]
  }
  return { gray, w, h }
}

function samplePatch (gray, imgW, imgH, cx, cy, bw, bh, out) {
  const x0 = cx - bw * 0.5
  const y0 = cy - bh * 0.5
  let sum = 0
  let idx = 0
  for (let ty = 0; ty < TEMPLATE_H; ty++) {
    const sy = Math.min(imgH - 1, Math.max(0, Math.round(y0 + ((ty + 0.5) / TEMPLATE_H) * bh)))
    const rowOff = sy * imgW
    for (let tx = 0; tx < TEMPLATE_W; tx++) {
      const sx = Math.min(imgW - 1, Math.max(0, Math.round(x0 + ((tx + 0.5) / TEMPLATE_W) * bw)))
      const v = gray[rowOff + sx]
      out[idx++] = v
      sum += v
    }
  }
  const mean = sum / out.length
  let normSq = 0
  for (let i = 0; i < out.length; i++) {
    const d = out[i] - mean
    out[i] = d
    normSq += d * d
  }
  const norm = Math.sqrt(normSq)
  if (norm < 1e-4) return 0
  const inv = 1 / norm
  for (let i = 0; i < out.length; i++) {
    out[i] *= inv
  }
  return norm
}

function dotPatch (a, b) {
  let s = 0
  for (let i = 0; i < a.length; i++) {
    s += a[i] * b[i]
  }
  return s
}

export class VisualRoiTracker {
  constructor () {
    this.initialized = false
    this.template = new Float32Array(TEMPLATE_W * TEMPLATE_H)
    this.scratch = new Float32Array(TEMPLATE_W * TEMPLATE_H)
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
    const frame = extractGrayscale(canvas)
    if (!frame) return false

    const bw = Math.max(12, normBox.width * frame.w)
    const bh = Math.max(12, normBox.height * frame.h)
    const cx = normBox.cx * frame.w
    const cy = normBox.cy * frame.h

    const norm = samplePatch(frame.gray, frame.w, frame.h, cx, cy, bw, bh, this.template)
    if (norm < 1e-3) return false

    this.roi = {
      cx: normBox.cx,
      cy: normBox.cy,
      width: Math.max(0.08, Math.min(0.85, normBox.width)),
      height: Math.max(0.08, Math.min(0.85, normBox.height))
    }
    this.initialized = true
    this.lostCount = 0
    return true
  }

  update (canvas) {
    if (!this.initialized || !this.roi || !canvas) return null
    const frame = extractGrayscale(canvas)
    if (!frame) return null

    const { gray, w, h } = frame
    const baseCx = this.roi.cx * w
    const baseCy = this.roi.cy * h
    const baseBw = Math.max(12, this.roi.width * w)
    const baseBh = Math.max(12, this.roi.height * h)

    // 探索範囲：前回中心から ±22% 程度
    const radiusX = Math.max(14, Math.min(44, Math.round(baseBw * 0.45)))
    const radiusY = Math.max(14, Math.min(36, Math.round(baseBh * 0.45)))

    let bestScore = -1
    let bestCx = baseCx
    let bestCy = baseCy

    // 1. 粗探索（並進）
    for (let dy = -radiusY; dy <= radiusY; dy += SEARCH_STEP) {
      const cy = baseCy + dy
      if (cy < baseBh * 0.25 || cy > h - baseBh * 0.25) continue
      for (let dx = -radiusX; dx <= radiusX; dx += SEARCH_STEP) {
        const cx = baseCx + dx
        if (cx < baseBw * 0.25 || cx > w - baseBw * 0.25) continue
        const norm = samplePatch(gray, w, h, cx, cy, baseBw, baseBh, this.scratch)
        if (norm < 1e-3) continue
        const score = dotPatch(this.template, this.scratch)
        if (score > bestScore) {
          bestScore = score
          bestCx = cx
          bestCy = cy
        }
      }
    }

    // 2. 精密探索（±1px）+ マルチスケール（0.94x / 1.0x / 1.06x）
    let bestScale = 1.0
    const scales = [0.94, 1.0, 1.06]
    let refinedScore = bestScore
    let refinedCx = bestCx
    let refinedCy = bestCy

    for (let sIdx = 0; sIdx < scales.length; sIdx++) {
      const s = scales[sIdx]
      const bw = Math.max(12, Math.min(w * 0.85, baseBw * s))
      const bh = Math.max(12, Math.min(h * 0.85, baseBh * s))
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = bestCx + dx
          const cy = bestCy + dy
          const norm = samplePatch(gray, w, h, cx, cy, bw, bh, this.scratch)
          if (norm < 1e-3) continue
          const score = dotPatch(this.template, this.scratch)
          if (score > refinedScore) {
            refinedScore = score
            refinedCx = cx
            refinedCy = cy
            bestScale = s
          }
        }
      }
    }

    // 相関が低ければロスト判定
    if (refinedScore < 0.52) {
      this.lostCount += 1
      return { lost: true, lostCount: this.lostCount, score: refinedScore }
    }

    this.lostCount = 0
    const newBw = Math.max(12, Math.min(w * 0.85, baseBw * (1 + (bestScale - 1) * 0.4)))
    const newBh = Math.max(12, Math.min(h * 0.85, baseBh * (1 + (bestScale - 1) * 0.4)))

    // 高信頼時はテンプレートを緩やかに適応更新（MOSSE風ドリフト抑制）
    if (refinedScore >= 0.72) {
      const norm = samplePatch(gray, w, h, refinedCx, refinedCy, newBw, newBh, this.scratch)
      if (norm >= 1e-3) {
        const lr = 0.08
        let sumSq = 0
        for (let i = 0; i < this.template.length; i++) {
          const v = this.template[i] * (1 - lr) + this.scratch[i] * lr
          this.template[i] = v
          sumSq += v * v
        }
        const inv = 1 / (Math.sqrt(sumSq) + 1e-6)
        for (let i = 0; i < this.template.length; i++) {
          this.template[i] *= inv
        }
      }
    }

    this.roi = {
      cx: Math.max(0.05, Math.min(0.95, refinedCx / w)),
      cy: Math.max(0.05, Math.min(0.95, refinedCy / h)),
      width: Math.max(0.08, Math.min(0.85, newBw / w)),
      height: Math.max(0.08, Math.min(0.85, newBh / h))
    }

    return {
      lost: false,
      cx: this.roi.cx,
      cy: this.roi.cy,
      width: this.roi.width,
      height: this.roi.height,
      score: refinedScore,
      source: 'roi'
    }
  }
}
