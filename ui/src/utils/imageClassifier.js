import { getFaceDetector } from './faceTracker'
import { detectNudeNetMaxScores, NUDENET_CLASSES } from './bustTracker'

let workCanvas = null
let workCtx = null
let textCanvas = null
let textCtx = null

function getWorkCanvas (w, h) {
  if (!workCanvas) {
    workCanvas = document.createElement('canvas')
    workCtx = workCanvas.getContext('2d', { willReadFrequently: true })
  }
  workCanvas.width = w
  workCanvas.height = h
  return { canvas: workCanvas, ctx: workCtx }
}

function getTextCanvas (w, h) {
  if (!textCanvas) {
    textCanvas = document.createElement('canvas')
    textCtx = textCanvas.getContext('2d', { willReadFrequently: true })
  }
  textCanvas.width = w
  textCanvas.height = h
  return { canvas: textCanvas, ctx: textCtx }
}

/**
 * 水平方向に連続する高コントラストなストローク密度から画像内の文字領域有無を高速判定する
 * @param {HTMLImageElement|HTMLCanvasElement} img
 * @returns {boolean}
 */
export function detectTextPresence (img) {
  const srcW = img.naturalWidth || img.width || 0
  const srcH = img.naturalHeight || img.height || 0
  if (srcW === 0 || srcH === 0) return false

  const targetW = 320
  const targetH = Math.max(32, Math.round((srcH / srcW) * targetW))
  const { ctx } = getTextCanvas(targetW, targetH)
  ctx.drawImage(img, 0, 0, srcW, srcH, 0, 0, targetW, targetH)

  const rgba = ctx.getImageData(0, 0, targetW, targetH).data
  const total = targetW * targetH
  const gray = new Uint8Array(total)
  for (let i = 0; i < total; i++) {
    const p = i * 4
    gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8
  }

  const cellSize = 16
  const cols = Math.floor(targetW / cellSize)
  const rows = Math.floor(targetH / cellSize)
  if (cols < 3 || rows < 2) return false

  const cellActive = new Uint8Array(cols * rows)

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let strongEdges = 0
      let horizEdges = 0
      let vertEdges = 0
      let highContrastPairs = 0

      const yStart = Math.max(1, r * cellSize)
      const yEnd = Math.min(targetH - 1, (r + 1) * cellSize)
      const xStart = Math.max(1, c * cellSize)
      const xEnd = Math.min(targetW - 1, (c + 1) * cellSize)

      for (let y = yStart; y < yEnd; y++) {
        const rowOff = y * targetW
        for (let x = xStart; x < xEnd; x++) {
          const idx = rowOff + x
          const gx = Math.abs(gray[idx + 1] - gray[idx - 1])
          const gy = Math.abs(gray[idx + targetW] - gray[idx - targetW])
          if (gx > 42 || gy > 42) {
            strongEdges++
            if (gx > 42) horizEdges++
            if (gy > 42) vertEdges++
            if (gx > 85 || gy > 85) highContrastPairs++
          }
        }
      }

      const cellPixels = (yEnd - yStart) * (xEnd - xStart)
      if (cellPixels <= 0) continue
      const edgeDensity = strongEdges / cellPixels
      const highRatio = highContrastPairs / cellPixels
      const hvBalance = Math.min(horizEdges, vertEdges) / (Math.max(horizEdges, vertEdges) + 1)

      // 文字領域は適度に高いエッジ密度 + 縦横ストロークの混在 + 明確なコントラストを持つ
      if (edgeDensity >= 0.14 && edgeDensity <= 0.68 && highRatio >= 0.045 && hvBalance >= 0.35) {
        cellActive[r * cols + c] = 1
      }
    }
  }

  // 水平方向に3セル以上連続するテキスト行、または2x3以上の文字ブロックを検出
  let activeRuns = 0
  for (let r = 0; r < rows; r++) {
    let run = 0
    for (let c = 0; c < cols; c++) {
      if (cellActive[r * cols + c] === 1) {
        run++
        if (run >= 4) return true
      } else {
        if (run === 3) activeRuns++
        run = 0
      }
    }
    if (run === 3) activeRuns++
  }

  return activeRuns >= 2
}

/**
 * 検索画像の属性（顔写真・裸・水着・文字有無）を統合判定する
 * @param {HTMLImageElement} img
 * @returns {Promise<{ isFacePhoto: boolean, isNude: boolean, isSwimsuit: boolean, hasText: boolean }>}
 */
export async function classifySearchImage (img) {
  const srcW = img.naturalWidth || img.width || 0
  const srcH = img.naturalHeight || img.height || 0
  if (srcW === 0 || srcH === 0) {
    return { isFacePhoto: false, isNude: false, isSwimsuit: false, hasText: false }
  }

  const maxSide = 640
  const scale = Math.min(1, maxSide / Math.max(srcW, srcH))
  const w = Math.max(1, Math.round(srcW * scale))
  const h = Math.max(1, Math.round(srcH * scale))
  const { canvas, ctx } = getWorkCanvas(w, h)
  ctx.clearRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, srcW, srcH, 0, 0, w, h)

  // 1. 文字有無判定
  const hasText = detectTextPresence(img)

  // 2. 顔写真判定 (MediaPipe FaceDetector)
  let isFacePhoto = false
  try {
    const detector = await getFaceDetector()
    const faceRes = detector.detect(canvas)
    const detections = faceRes && Array.isArray(faceRes.detections) ? faceRes.detections : []
    for (let i = 0; i < detections.length; i++) {
      const det = detections[i]
      const box = det.boundingBox
      const score = det.categories && det.categories[0] ? det.categories[0].score : 0
      if (!box || score < 0.45) continue
      const sizeRatio = Math.max(box.width / w, box.height / h)
      const areaRatio = (box.width * box.height) / (w * h)
      if (sizeRatio >= 0.14 || areaRatio >= 0.018) {
        isFacePhoto = true
        break
      }
    }
  } catch {
    // ignore face detection errors
  }

  // 3. 裸・水着判定 (NudeNet v3)
  let isNude = false
  let isSwimsuit = false
  try {
    const scores = await detectNudeNetMaxScores(canvas)
    if (scores) {
      const nudeScore = Math.max(
        scores[NUDENET_CLASSES.FEMALE_BREAST_EXPOSED] || 0,
        scores[NUDENET_CLASSES.FEMALE_GENITALIA_EXPOSED] || 0,
        scores[NUDENET_CLASSES.BUTTOCKS_EXPOSED] || 0,
        scores[NUDENET_CLASSES.ANUS_EXPOSED] || 0
      )
      isNude = nudeScore >= 0.36

      const breastCovered = scores[NUDENET_CLASSES.FEMALE_BREAST_COVERED] || 0
      const genitaliaCovered = scores[NUDENET_CLASSES.FEMALE_GENITALIA_COVERED] || 0
      const buttocksCovered = scores[NUDENET_CLASSES.BUTTOCKS_COVERED] || 0
      const bellyExposed = scores[NUDENET_CLASSES.BELLY_EXPOSED] || 0

      isSwimsuit = !isNude && (
        (breastCovered >= 0.38 && (bellyExposed >= 0.28 || genitaliaCovered >= 0.32 || buttocksCovered >= 0.35)) ||
        (genitaliaCovered >= 0.45 && bellyExposed >= 0.30)
      )
    }
  } catch {
    // ignore NudeNet errors
  }

  return { isFacePhoto, isNude, isSwimsuit, hasText }
}
