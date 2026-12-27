import * as ort from 'onnxruntime-web'

const MODEL_SIZE = 320
const BREAST_EXPOSED_CLASS_ID = 3 // NudeNet v3: "FEMALE_BREAST_EXPOSED"

const NORM_LUT = new Float32Array(256)
for (let i = 0; i < 256; i++) {
  NORM_LUT[i] = i / 255.0
}

let sessionPromise = null
let warmupPromise = null
let activeProvider = null
let webgpuFailed = false
let padCanvas = null
let padCtx = null
let inputBuffer = null
let cachedTensor = null

async function getBustSession () {
  if (sessionPromise) return sessionPromise
  sessionPromise = (async () => {
    ort.env.wasm.wasmPaths = '/ui/onnx/'
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false

    const hasWebGpu = !webgpuFailed && typeof navigator !== 'undefined' && !!navigator.gpu
    if (hasWebGpu) {
      try {
        const session = await ort.InferenceSession.create('/ui/onnx/320n.onnx', {
          executionProviders: ['webgpu']
        })
        activeProvider = 'webgpu'
        console.info('[bustTracker] ONNX session initialized with WebGPU')
        return session
      } catch (err) {
        webgpuFailed = true
        console.warn('[bustTracker] WebGPU unavailable, falling back to WASM:', err)
      }
    }

    const session = await ort.InferenceSession.create('/ui/onnx/320n.onnx', {
      executionProviders: ['wasm']
    })
    activeProvider = 'wasm'
    console.info('[bustTracker] ONNX session initialized with WASM')
    return session
  })().catch(err => {
    console.error('[bustTracker] Failed to initialize ONNX session:', err)
    sessionPromise = null
    activeProvider = null
    throw err
  })
  return sessionPromise
}

function calcIoU (a, b) {
  const ix1 = Math.max(a.x1, b.x1)
  const iy1 = Math.max(a.y1, b.y1)
  const ix2 = Math.min(a.x2, b.x2)
  const iy2 = Math.min(a.y2, b.y2)
  const iw = Math.max(0, ix2 - ix1)
  const ih = Math.max(0, iy2 - iy1)
  const inter = iw * ih
  if (inter <= 0) return 0
  const areaA = (a.x2 - a.x1) * (a.y2 - a.y1)
  const areaB = (b.x2 - b.x1) * (b.y2 - b.y1)
  return inter / (areaA + areaB - inter + 1e-6)
}

function nms (boxes, iouThreshold = 0.45) {
  const sorted = [...boxes].sort((a, b) => b.score - a.score)
  const kept = []
  for (let i = 0; i < sorted.length; i++) {
    const cand = sorted[i]
    let overlap = false
    for (let j = 0; j < kept.length; j++) {
      if (calcIoU(cand, kept[j]) > iouThreshold) {
        overlap = true
        break
      }
    }
    if (!overlap) kept.push(cand)
  }
  return kept
}

export const NUDENET_CLASSES = Object.freeze({
  FEMALE_GENITALIA_COVERED: 0,
  FACE_FEMALE: 1,
  BUTTOCKS_EXPOSED: 2,
  FEMALE_BREAST_EXPOSED: 3,
  FEMALE_GENITALIA_EXPOSED: 4,
  MALE_BREAST_EXPOSED: 5,
  ANUS_EXPOSED: 6,
  BELLY_COVERED: 8,
  BELLY_EXPOSED: 13,
  FEMALE_BREAST_COVERED: 16,
  BUTTOCKS_COVERED: 17
})

async function runNudeNetInference (canvas) {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  const session = await getBustSession()

  const srcW = canvas.width
  const srcH = canvas.height
  const maxSize = Math.max(srcW, srcH)
  const drawW = Math.max(1, Math.round((srcW / maxSize) * MODEL_SIZE))
  const drawH = Math.max(1, Math.round((srcH / maxSize) * MODEL_SIZE))

  if (!padCanvas) {
    padCanvas = document.createElement('canvas')
    padCanvas.width = MODEL_SIZE
    padCanvas.height = MODEL_SIZE
    padCtx = padCanvas.getContext('2d', { willReadFrequently: true })
    inputBuffer = new Float32Array(3 * MODEL_SIZE * MODEL_SIZE)
    cachedTensor = new ort.Tensor('float32', inputBuffer, [1, 3, MODEL_SIZE, MODEL_SIZE])
  }

  padCtx.fillStyle = '#000000'
  padCtx.fillRect(0, 0, MODEL_SIZE, MODEL_SIZE)
  padCtx.drawImage(canvas, 0, 0, srcW, srcH, 0, 0, drawW, drawH)

  const imgData = padCtx.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE).data
  const planeSize = MODEL_SIZE * MODEL_SIZE
  const plane2 = planeSize * 2
  for (let i = 0; i < planeSize; i++) {
    const p = i << 2
    inputBuffer[i] = NORM_LUT[imgData[p]]
    inputBuffer[planeSize + i] = NORM_LUT[imgData[p + 1]]
    inputBuffer[plane2 + i] = NORM_LUT[imgData[p + 2]]
  }

  let activeSession = session
  const inputName = activeSession.inputNames[0]
  if (!cachedTensor) {
    cachedTensor = new ort.Tensor('float32', inputBuffer, [1, 3, MODEL_SIZE, MODEL_SIZE])
  }
  let results
  try {
    results = await activeSession.run({ [inputName]: cachedTensor })
  } catch (err) {
    if (activeProvider === 'webgpu' && !webgpuFailed) {
      console.warn('[bustTracker] WebGPU inference failed, retrying with WASM:', err)
      webgpuFailed = true
      sessionPromise = null
      activeProvider = null
      activeSession = await getBustSession()
      const fallbackInput = activeSession.inputNames[0]
      results = await activeSession.run({ [fallbackInput]: cachedTensor })
    } else {
      throw err
    }
  }
  const outName = activeSession.outputNames[0]
  const output = results[outName]
  if (!output || !output.dims || output.dims.length < 3) return null
  const data = typeof output.getData === 'function' ? await output.getData() : output.data
  if (!data) return null

  return {
    data,
    numChannels: output.dims[1],
    numAnchors: output.dims[2],
    srcW,
    srcH,
    scale: maxSize / MODEL_SIZE
  }
}

/**
 * NudeNet v3 の全クラスについて画像内の最大信頼度スコアを返す
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<Object<number, number>|null>}
 */
export async function detectNudeNetMaxScores (canvas) {
  const inf = await runNudeNetInference(canvas)
  if (!inf) return null
  const { data, numChannels, numAnchors } = inf
  const numClasses = numChannels - 4
  const maxScores = {}
  for (let c = 0; c < numClasses; c++) {
    const offset = (4 + c) * numAnchors
    let maxVal = 0
    for (let i = 0; i < numAnchors; i++) {
      const s = data[offset + i]
      if (s > maxVal) maxVal = s
    }
    maxScores[c] = maxVal
  }
  return maxScores
}

function extractNudeNetBoxes (inf, classConfigs) {
  const { data, numAnchors, srcW, srcH, scale } = inf
  const rawBoxes = []

  for (let c = 0; c < classConfigs.length; c++) {
    const { classId, minScore = 0.22, priorityBonus = 0 } = classConfigs[c]
    const scoreOffset = (4 + classId) * numAnchors

    for (let i = 0; i < numAnchors; i++) {
      const score = data[scoreOffset + i]
      if (score < minScore) continue

      const cx = data[i]
      const cy = data[numAnchors + i]
      const w = data[numAnchors * 2 + i]
      const h = data[numAnchors * 3 + i]

      const x1 = Math.max(0, Math.min(srcW, (cx - w * 0.5) * scale)) / srcW
      const y1 = Math.max(0, Math.min(srcH, (cy - h * 0.5) * scale)) / srcH
      const x2 = Math.max(0, Math.min(srcW, (cx + w * 0.5) * scale)) / srcW
      const y2 = Math.max(0, Math.min(srcH, (cy + h * 0.5) * scale)) / srcH
      const bw = x2 - x1
      const bh = y2 - y1
      if (bw <= 0.01 || bh <= 0.01) continue

      rawBoxes.push({
        classId,
        x1,
        y1,
        x2,
        y2,
        cx: (x1 + x2) * 0.5,
        cy: (y1 + y2) * 0.5,
        w: bw,
        h: bh,
        score,
        priorityBonus
      })
    }
  }

  if (rawBoxes.length === 0) return []
  return nms(rawBoxes, 0.55)
}

function selectPrimaryBox (boxes, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  const useAvoid = Boolean(avoidCenter && boxes.length >= 2)
  const useSide = Boolean(sideConstraint && typeof sideConstraint.boundaryX === 'number' && boxes.length >= 2)
  let primary = null
  let bestRank = -Infinity
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]
    const w = b.w != null ? b.w : b.width
    const h = b.h != null ? b.h : b.height
    let rank = b.score + Math.sqrt(w * h) * 1.1 + (b.priorityBonus || 0)
    if (lastCenter) {
      const lx = lastCenter.cx != null ? lastCenter.cx : lastCenter.x
      const ly = lastCenter.cy != null ? lastCenter.cy : lastCenter.y
      if (Number.isFinite(lx) && Number.isFinite(ly)) {
        const dist = Math.hypot(b.cx - lx, b.cy - ly)
        rank -= dist * 1.8
      }
    }
    if (preferredCenter) {
      const px = preferredCenter.cx != null ? preferredCenter.cx : preferredCenter.x
      const py = preferredCenter.cy != null ? preferredCenter.cy : preferredCenter.y
      if (Number.isFinite(px) && Number.isFinite(py)) {
        const prefDist = Math.hypot(b.cx - px, b.cy - py)
        if (prefDist <= 0.24) {
          rank += 100 - prefDist * 80
        } else {
          rank -= prefDist * 2.5
        }
      }
    }
    if (useSide) {
      const bx = sideConstraint.boundaryX
      if (sideConstraint.side === 'left') {
        rank += b.cx <= bx + 0.03 ? 35 : -35
      } else if (sideConstraint.side === 'right') {
        rank += b.cx >= bx - 0.03 ? 35 : -35
      }
    }
    if (useAvoid) {
      const avoidDist = Math.hypot(b.cx - avoidCenter.cx, b.cy - avoidCenter.cy)
      if (avoidDist < 0.26) {
        rank -= (0.26 - avoidDist) * 22
      }
    }
    if (rank > bestRank) {
      bestRank = rank
      primary = b
    }
  }
  return primary
}

function filterDistinctFaces (faceBoxes) {
  if (!Array.isArray(faceBoxes) || faceBoxes.length < 2) return []
  const distinct = []
  const byScore = [...faceBoxes].sort((a, b) => b.score - a.score)
  for (let i = 0; i < byScore.length; i++) {
    const f = byScore[i]
    const overlapsExisting = distinct.some(d =>
      Math.abs(f.cx - d.cx) < Math.max(f.w, d.w) * 1.15
    )
    if (!overlapsExisting) {
      distinct.push(f)
    }
  }
  return distinct.length >= 2 ? distinct.sort((a, b) => a.cx - b.cx) : []
}

function assignFaceOwners (boxes, faceBoxes) {
  const distinctFaces = filterDistinctFaces(faceBoxes)
  if (distinctFaces.length < 2) return null
  return boxes.map(b => {
    let bestIdx = 0
    let bestDist = Infinity
    for (let f = 0; f < distinctFaces.length; f++) {
      const face = distinctFaces[f]
      const d = Math.hypot(b.cx - face.cx, (b.cy - face.cy) * 0.45)
      if (d < bestDist) {
        bestDist = d
        bestIdx = f
      }
    }
    return bestIdx
  })
}

function groupBustPairs (boxes, options = {}) {
  const { sideConstraint = null, faceBoxes = [] } = options
  const sorted = [...boxes].sort((a, b) => b.score - a.score)
  const owners = assignFaceOwners(sorted, faceBoxes)
  const hasDistinctMultiFaces = Boolean(owners)
  const hasBoundary = Boolean(
    sideConstraint &&
    typeof sideConstraint.boundaryX === 'number' &&
    (sorted.length >= 3 || hasDistinctMultiFaces)
  )
  const bx = hasBoundary ? sideConstraint.boundaryX : 0
  const used = new Set()
  const grouped = []

  const canPair = (idxA, idxB) => {
    const a = sorted[idxA]
    const b = sorted[idxB]
    if (owners && owners[idxA] !== owners[idxB]) return null
    if (hasBoundary) {
      const aLeft = a.cx < bx - 0.015
      const aRight = a.cx > bx + 0.015
      const bLeft = b.cx < bx - 0.015
      const bRight = b.cx > bx + 0.015
      if ((aLeft && bRight) || (aRight && bLeft)) return null
    }
    const areaRatio = (b.w * b.h) / (a.w * a.h + 1e-6)
    if (areaRatio < 0.3 || areaRatio > 3.2) return null

    const maxW = Math.max(a.w, b.w)
    const maxH = Math.max(a.h, b.h)
    const refSize = Math.max(maxW, maxH)
    const dx = Math.abs(b.cx - a.cx)
    const dy = Math.abs(b.cy - a.cy)
    const dist = Math.hypot(dx, dy)
    const mergedW = Math.max(a.x2, b.x2) - Math.min(a.x1, b.x1)
    if (
      dy <= maxH * 0.85 &&
      dx <= maxW * 2.15 &&
      dist <= refSize * 2.15 &&
      mergedW <= maxW * 3.10
    ) {
      return dist
    }
    return null
  }

  for (let i = 0; i < sorted.length; i++) {
    if (used.has(i)) continue
    used.add(i)
    const primary = sorted[i]

    let companionIdx = -1
    let companionDist = Infinity
    for (let j = i + 1; j < sorted.length; j++) {
      if (used.has(j)) continue
      const dist = canPair(i, j)
      if (dist != null && dist < companionDist) {
        companionDist = dist
        companionIdx = j
      }
    }

    // 2人分(4個以上)ある場合のみ、相手側(companionIdx)にさらに近い別候補があれば横取りしない
    if (companionIdx >= 0 && sorted.length >= 4) {
      for (let k = i + 1; k < sorted.length; k++) {
        if (k === companionIdx || used.has(k)) continue
        const otherDist = canPair(companionIdx, k)
        if (otherDist != null && otherDist < companionDist * 0.85) {
          companionIdx = -1
          break
        }
      }
    }

    if (companionIdx >= 0) {
      used.add(companionIdx)
      const companion = sorted[companionIdx]
      const x1 = Math.min(primary.x1, companion.x1)
      const y1 = Math.min(primary.y1, companion.y1)
      const x2 = Math.max(primary.x2, companion.x2)
      const y2 = Math.max(primary.y2, companion.y2)
      grouped.push({
        x1,
        y1,
        x2,
        y2,
        cx: (x1 + x2) * 0.5,
        cy: (y1 + y2) * 0.5,
        w: x2 - x1,
        h: y2 - y1,
        score: Math.max(primary.score, companion.score)
      })
    } else {
      grouped.push({ ...primary })
    }
  }

  return grouped
}

function selectBustFromInference (inf, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  if (!inf) return null

  const boxes = extractNudeNetBoxes(inf, [
    { classId: BREAST_EXPOSED_CLASS_ID, minScore: 0.22, priorityBonus: 0 }
  ])
  if (boxes.length === 0) return null

  const faceBoxes = extractNudeNetBoxes(inf, [
    { classId: NUDENET_CLASSES.FACE_FEMALE, minScore: 0.42, priorityBonus: 0 }
  ])
  let anchorBoxes = faceBoxes
  if (filterDistinctFaces(faceBoxes).length < 2) {
    const vzoneAnchors = extractNudeNetBoxes(inf, [
      { classId: NUDENET_CLASSES.FEMALE_GENITALIA_EXPOSED, minScore: 0.22, priorityBonus: 0 },
      { classId: NUDENET_CLASSES.FEMALE_GENITALIA_COVERED, minScore: 0.25, priorityBonus: 0 }
    ])
    if (filterDistinctFaces(vzoneAnchors).length >= 2) {
      anchorBoxes = vzoneAnchors
    }
  }

  // 同一人物の左右の胸をペア統合してから候補を選定（顔が見切れている時はVゾーンを人物アンカーとして別人の胸同士を統合しない）
  const personGroups = groupBustPairs(boxes, { sideConstraint, faceBoxes: anchorBoxes })
  const primary = selectPrimaryBox(personGroups, lastCenter, avoidCenter, preferredCenter, sideConstraint)
  if (!primary) return null

  const sortedCandidates = personGroups
    .map(g => ({ cx: g.cx, cy: g.cy, width: g.w, height: g.h, score: g.score }))
    .sort((a, b) => a.cx - b.cx)

  return {
    cx: primary.cx,
    cy: primary.cy,
    width: primary.w,
    height: primary.h,
    score: primary.score,
    candidates: sortedCandidates
  }
}

export async function detectBestBust (canvas, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  const inf = await runNudeNetInference(canvas)
  return selectBustFromInference(inf, lastCenter, avoidCenter, preferredCenter, sideConstraint)
}

function selectVzoneFromInference (inf, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null, options = null) {
  if (!inf) return null
  const allowBackView = !!(options && options.allowBackView)

  const femaleGenitaliaBoxes = extractNudeNetBoxes(inf, [
    { classId: NUDENET_CLASSES.FEMALE_GENITALIA_EXPOSED, minScore: 0.20, priorityBonus: 0.35 },
    { classId: NUDENET_CLASSES.FEMALE_GENITALIA_COVERED, minScore: 0.25, priorityBonus: 0 }
  ])

  let candidates = femaleGenitaliaBoxes
  let isBackView = false
  if (candidates.length === 0) {
    // ANUS_EXPOSED は男女区別のないクラスのため単独採用せず、女性特徴が確認でき男性側でない場合のみ補助採用する
    const anusBoxes = extractNudeNetBoxes(inf, [
      { classId: NUDENET_CLASSES.ANUS_EXPOSED, minScore: 0.24, priorityBonus: 0 }
    ])
    if (anusBoxes.length > 0) {
      const femaleMarkers = extractNudeNetBoxes(inf, [
        { classId: NUDENET_CLASSES.FEMALE_BREAST_EXPOSED, minScore: 0.22 },
        { classId: NUDENET_CLASSES.FEMALE_BREAST_COVERED, minScore: 0.25 },
        { classId: NUDENET_CLASSES.FACE_FEMALE, minScore: 0.25 }
      ])
      if (femaleMarkers.length > 0) {
        const maleMarkers = extractNudeNetBoxes(inf, [
          { classId: NUDENET_CLASSES.MALE_BREAST_EXPOSED, minScore: 0.25 }
        ])
        candidates = anusBoxes.filter(a => {
          const minFemaleDist = Math.min(...femaleMarkers.map(f => Math.hypot(a.cx - f.cx, a.cy - f.cy)))
          const minMaleDist = maleMarkers.length > 0
            ? Math.min(...maleMarkers.map(m => Math.hypot(a.cx - m.cx, a.cy - m.cy)))
            : Infinity
          return minFemaleDist <= minMaleDist
        })
      }
    }
  }
  // 背面補正ON時: 正面Vゾーンが未検出ならお尻・アヌス（背面）を検出対象にする
  if (candidates.length === 0 && allowBackView) {
    const backBoxes = extractNudeNetBoxes(inf, [
      { classId: NUDENET_CLASSES.BUTTOCKS_EXPOSED, minScore: 0.22, priorityBonus: 0.25 },
      { classId: NUDENET_CLASSES.BUTTOCKS_COVERED, minScore: 0.25, priorityBonus: 0.10 },
      { classId: NUDENET_CLASSES.ANUS_EXPOSED, minScore: 0.24, priorityBonus: 0.15 }
    ])
    if (backBoxes.length > 0) {
      const maleMarkers = extractNudeNetBoxes(inf, [
        { classId: NUDENET_CLASSES.MALE_BREAST_EXPOSED, minScore: 0.25 }
      ])
      candidates = maleMarkers.length > 0
        ? backBoxes.filter(b => maleMarkers.every(m => Math.hypot(b.cx - m.cx, b.cy - m.cy) > Math.max(0.18, b.w * 0.9)))
        : backBoxes
      if (candidates.length > 0) {
        isBackView = true
      }
    }
  }
  if (candidates.length === 0) return null

  const primary = selectPrimaryBox(candidates, lastCenter, avoidCenter, preferredCenter, sideConstraint)
  if (!primary) return null

  const sortedCandidates = candidates
    .map(c => ({ cx: c.cx, cy: c.cy, width: c.w, height: c.h, score: c.score }))
    .sort((a, b) => a.cx - b.cx)

  return {
    cx: primary.cx,
    cy: primary.cy,
    width: primary.w,
    height: primary.h,
    score: primary.score,
    classId: primary.classId,
    isBackView,
    candidates: sortedCandidates
  }
}

/**
 * Vゾーン（陰部・局部・露出部位）を NudeNet v3 (ONNX) で検出する
 * @param {HTMLCanvasElement} canvas
 * @param {{ cx: number, cy: number }|null} lastCenter
 * @param {{ cx: number, cy: number }|null} avoidCenter
 * @returns {Promise<{ cx: number, cy: number, width: number, height: number, score: number, classId: number, candidates: Array }|null>}
 */
export async function detectBestVzone (canvas, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null, options = null) {
  const inf = await runNudeNetInference(canvas)
  return selectVzoneFromInference(inf, lastCenter, avoidCenter, preferredCenter, sideConstraint, options)
}

/**
 * 1回の ONNX 推論でバストと V ゾーンの両方を同時に抽出する（トルソーモード用）
 */
export async function detectBestBustAndVzone (canvas, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null, options = null) {
  const inf = await runNudeNetInference(canvas)
  if (!inf) return { bust: null, vzone: null }
  return {
    bust: selectBustFromInference(inf, lastCenter, avoidCenter, preferredCenter, sideConstraint),
    vzone: selectVzoneFromInference(inf, lastCenter, avoidCenter, preferredCenter, sideConstraint, options)
  }
}

/**
 * ONNX の Vゾーン・バスト検出結果から、人物ごとのトルソー領域（胸〜Vゾーン）を直接構築する。
 * 横並び複数人で骨格が交差・重複しやすい場面でも、Vゾーンを最優先アンカーとして各人物を独立に分離する。
 */
export function buildTorsoFromOnnx (bustRes, vzoneRes, lastCenter = null, avoidCenter = null, preferredCenter = null, sideConstraint = null) {
  const rawVzones = (vzoneRes && Array.isArray(vzoneRes.candidates) && vzoneRes.candidates.length > 0)
    ? vzoneRes.candidates
    : (vzoneRes ? [vzoneRes] : [])
  const rawBusts = (bustRes && Array.isArray(bustRes.candidates) && bustRes.candidates.length > 0)
    ? bustRes.candidates
    : (bustRes ? [bustRes] : [])

  if (rawVzones.length === 0 && rawBusts.length === 0) return null

  const torsoGroups = []
  const usedBustIdx = new Set()

  // 1. Vゾーンを最優先アンカーとして人物ごとのトルソーを構築
  if (rawVzones.length > 0) {
    // 各バスト候補を水平距離が最も近いVゾーンへ1対1で割り当て
    const bustOwner = rawBusts.map(b => {
      let bestIdx = -1
      let bestDx = Infinity
      for (let vi = 0; vi < rawVzones.length; vi++) {
        const vz = rawVzones[vi]
        if (b.cy > vz.cy + 0.10) continue
        const maxDx = Math.max((vz.width || 0.10) * 2.4, (b.width || 0.14) * 1.5, 0.24)
        const dx = Math.abs(b.cx - vz.cx)
        if (dx <= maxDx && dx < bestDx) {
          bestDx = dx
          bestIdx = vi
        }
      }
      return bestIdx
    })

    for (let vi = 0; vi < rawVzones.length; vi++) {
      const vz = rawVzones[vi]
      const vzW = Math.max(0.06, vz.width || 0.10)
      const vzH = Math.max(0.06, vz.height || 0.10)
      const vzX1 = vz.cx - vzW * 0.5
      const vzX2 = vz.cx + vzW * 0.5
      const vzY1 = vz.cy - vzH * 0.5
      const vzY2 = vz.cy + vzH * 0.5

      // このVゾーンに割り当てられたバストのうち最も信頼度の高いものを結合
      let matchedBust = null
      let matchedBustIdx = -1
      for (let bi = 0; bi < rawBusts.length; bi++) {
        if (bustOwner[bi] !== vi) continue
        if (!matchedBust || (rawBusts[bi].score || 0) > (matchedBust.score || 0)) {
          matchedBust = rawBusts[bi]
          matchedBustIdx = bi
        }
      }

      let x1, x2, y1, y2, score
      if (matchedBust) {
        usedBustIdx.add(matchedBustIdx)
        const bW = Math.max(0.08, matchedBust.width || 0.14)
        const bH = Math.max(0.06, matchedBust.height || 0.10)
        x1 = Math.max(0, Math.min(vzX1, matchedBust.cx - bW * 0.5) - 0.02)
        x2 = Math.min(1, Math.max(vzX2, matchedBust.cx + bW * 0.5) + 0.02)
        y1 = Math.max(0, Math.min(vzY1, matchedBust.cy - bH * 0.5) - 0.03)
        y2 = Math.min(1, Math.max(vzY2, matchedBust.cy + bH * 0.5) + 0.03)
        score = Math.max(vz.score || 0.35, matchedBust.score || 0.35, 0.42)
      } else {
        const estW = Math.max(vzW * 1.8, 0.16)
        const estH = Math.max(vzH * 2.6, estW * 1.35, 0.28)
        x1 = Math.max(0, vz.cx - estW * 0.5)
        x2 = Math.min(1, vz.cx + estW * 0.5)
        y2 = Math.min(1, vzY2 + 0.02)
        y1 = Math.max(0, y2 - estH)
        score = Math.max(vz.score || 0.35, 0.38)
      }

      torsoGroups.push({
        x1,
        y1,
        x2,
        y2,
        cx: (x1 + x2) * 0.5,
        cy: (y1 + y2) * 0.5,
        w: Math.max(0.08, x2 - x1),
        h: Math.max(0.12, y2 - y1),
        score,
        hasVzone: true,
        priorityBonus: 0.20
      })
    }
  }

  // 2. Vゾーン未検出の別人物（バストのみ見えている人物）を補完
  for (let bi = 0; bi < rawBusts.length; bi++) {
    if (usedBustIdx.has(bi)) continue
    const b = rawBusts[bi]
    const coveredByVzone = torsoGroups.some(g => Math.abs(g.cx - b.cx) < 0.16)
    if (coveredByVzone) continue

    const bW = Math.max(0.08, b.width || 0.14)
    const bH = Math.max(0.06, b.height || 0.10)
    const estW = Math.max(bW * 1.15, 0.16)
    const estH = Math.max(bH * 2.4, estW * 1.35, 0.28)
    const x1 = Math.max(0, b.cx - estW * 0.5)
    const x2 = Math.min(1, b.cx + estW * 0.5)
    const y1 = Math.max(0, b.cy - bH * 0.55)
    const y2 = Math.min(1, y1 + estH)

    torsoGroups.push({
      x1,
      y1,
      x2,
      y2,
      cx: (x1 + x2) * 0.5,
      cy: (y1 + y2) * 0.5,
      w: Math.max(0.08, x2 - x1),
      h: Math.max(0.12, y2 - y1),
      score: Math.max(b.score || 0.35, 0.36),
      hasVzone: false,
      priorityBonus: 0
    })
  }

  if (torsoGroups.length === 0) return null

  const primary = selectPrimaryBox(torsoGroups, lastCenter, avoidCenter, preferredCenter, sideConstraint)
  if (!primary) return null

  const sortedCandidates = torsoGroups
    .map(g => ({
      cx: g.cx,
      cy: g.cy,
      width: g.w,
      height: g.h,
      score: g.score,
      source: 'onnx'
    }))
    .sort((a, b) => a.cx - b.cx)

  return {
    cx: primary.cx,
    cy: primary.cy,
    width: primary.w,
    height: primary.h,
    score: primary.score,
    hasVzone: primary.hasVzone,
    hasAnyVzone: rawVzones.length > 0,
    candidates: sortedCandidates,
    source: 'onnx'
  }
}

function yieldBustWarmup (delayMs = 200) {
  return new Promise(resolve => {
    setTimeout(() => {
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => resolve(), { timeout: 600 })
      } else {
        resolve()
      }
    }, delayMs)
  })
}

/**
 * 追従モード初回開始時のカクツキを防ぐため、ONNXセッション生成と
 * 初回WebGPU/WASMシェーダーコンパイル用のダミー推論をバックグラウンドで事前完了させる。
 */
export function warmupBustTrackerModel () {
  if (warmupPromise) return warmupPromise
  warmupPromise = (async () => {
    try {
      const session = await getBustSession()
      if (!session) return
      if (!padCanvas && typeof document !== 'undefined') {
        padCanvas = document.createElement('canvas')
        padCanvas.width = MODEL_SIZE
        padCanvas.height = MODEL_SIZE
        padCtx = padCanvas.getContext('2d', { willReadFrequently: true })
        inputBuffer = new Float32Array(3 * MODEL_SIZE * MODEL_SIZE)
      }
      await yieldBustWarmup(200)
      const inputName = session.inputNames && session.inputNames[0]
      if (!inputName) return
      const dummyBuffer = new Float32Array(3 * MODEL_SIZE * MODEL_SIZE)
      const tensor = new ort.Tensor('float32', dummyBuffer, [1, 3, MODEL_SIZE, MODEL_SIZE])
      await session.run({ [inputName]: tensor })
    } catch (_) {
      // ignore warmup errors
    }
  })()
  return warmupPromise
}
