import { detectFacesWithYuNet } from '@/utils/yunetDetector'
import { extractFaceRecEmbedding, compareFaceRecEmbeddings } from '@/utils/faceRecognizer'

export const TRACK_STATE = {
  UNSELECTED: 'UNSELECTED',
  TRACKING: 'TRACKING',
  RECONFIRMING: 'RECONFIRMING',
  LOST: 'LOST',
  MANUAL_VIEW: 'MANUAL_VIEW'
}

export function computeFaceFrontality (landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 3) return 0.75
  const e0 = landmarks[0]
  const e1 = landmarks[1]
  const nose = landmarks[2]
  if (!e0 || !e1 || !nose) return 0.75
  const eyeDist = Math.hypot(e1.x - e0.x, e1.y - e0.y)
  if (!Number.isFinite(eyeDist) || eyeDist < 1e-4) return 0.75
  const eyeMidX = (e0.x + e1.x) * 0.5
  const eyeMidY = (e0.y + e1.y) * 0.5
  const yawNorm = Math.abs(nose.x - eyeMidX) / eyeDist
  const yawPenalty = Math.max(0, Math.min(0.65, (yawNorm - 0.06) * 1.45))
  let pitchPenalty = 0
  const mouth = landmarks[3]
  if (mouth) {
    const eyeToMouth = mouth.y - eyeMidY
    if (eyeToMouth > eyeDist * 0.35) {
      const noseRatio = (nose.y - eyeMidY) / eyeToMouth
      pitchPenalty = Math.max(0, Math.min(0.35, Math.abs(noseRatio - 0.52) * 1.25))
    }
  }
  return Math.max(0.2, Math.min(1.0, 1.0 - yawPenalty - pitchPenalty))
}

export function isPlausibleFaceDetection (det, rw, rh) {
  if (!det || !det.boundingBox) return false
  const b = det.boundingBox
  const w = b.width
  const h = b.height
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 8 || h < 8) return false
  const aspect = w / h
  // 極端に横長/縦長な領域（顔+バスト一体誤検出など）を除外
  if (aspect < 0.50 || aspect > 1.55) return false
  const score = det.categories && det.categories[0] ? det.categories[0].score : 0.5
  // ほぼROI全体を占める低〜中信頼ボックス（バスト混入誤検出）を除外
  if ((w / Math.max(1, rw) > 0.88 && h / Math.max(1, rh) > 0.88) && score < 0.65) {
    return false
  }
  const kps = det.keypoints
  if (Array.isArray(kps) && kps.length >= 4 && kps[0] && kps[1] && kps[2] && kps[3]) {
    const e0 = kps[0]
    const e1 = kps[1]
    const nose = kps[2]
    const mouth = kps[3]
    // yunet.worker.js の keypoints は正規化座標 (0..1)、boundingBox はピクセル座標
    const wNorm = w / Math.max(1, rw)
    const eyeDist = Math.hypot(e1.x - e0.x, e1.y - e0.y)
    if (!Number.isFinite(eyeDist) || eyeDist < wNorm * 0.16 || eyeDist > wNorm * 0.82) return false
    const eyeMidY = (e0.y + e1.y) * 0.5
    // 目 → 鼻 → 口 の基本的な上下関係を検証
    if (mouth.y <= eyeMidY + eyeDist * 0.16) return false
    if (nose.y < eyeMidY - eyeDist * 0.12) return false
    if (mouth.y < nose.y - eyeDist * 0.10) return false
  }
  return true
}

function calcBoxIoU (a, b) {
  const ix1 = Math.max(a.x1, b.x1)
  const iy1 = Math.max(a.y1, b.y1)
  const ix2 = Math.min(a.x2, b.x2)
  const iy2 = Math.min(a.y2, b.y2)
  const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1)
  if (inter <= 0) return 0
  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1)
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1)
  return inter / Math.max(1e-6, areaA + areaB - inter)
}

function isSameGlobalFace (a, b) {
  if (calcBoxIoU(a, b) > 0.32) return true
  const ax = (a.x1 + a.x2) * 0.5
  const ay = (a.y1 + a.y2) * 0.5
  const bx = (b.x1 + b.x2) * 0.5
  const by = (b.y1 + b.y2) * 0.5
  const refSize = Math.min(
    Math.max(0.01, a.x2 - a.x1),
    Math.max(0.01, a.y2 - a.y1),
    Math.max(0.01, b.x2 - b.x1),
    Math.max(0.01, b.y2 - b.y1)
  )
  return Math.hypot(ax - bx, ay - by) < refSize * 0.55
}

export function selectBestFaceDetection (dets, rw, rh, preferredCenterX = 0.5, excludedGlobalBoxes = null, mapBoxToGlobal = null) {
  let bestDet = null
  let bestRank = -1
  const roiArea = Math.max(1, rw * rh)
  for (let d = 0; d < dets.length; d++) {
    const det = dets[d]
    if (!isPlausibleFaceDetection(det, rw, rh)) continue
    if (excludedGlobalBoxes && excludedGlobalBoxes.length > 0 && typeof mapBoxToGlobal === 'function') {
      const gBox = mapBoxToGlobal(det.boundingBox)
      let duplicated = false
      for (let e = 0; e < excludedGlobalBoxes.length; e++) {
        if (isSameGlobalFace(gBox, excludedGlobalBoxes[e])) {
          duplicated = true
          break
        }
      }
      if (duplicated) continue
    }
    const b = det.boundingBox
    const score = det.categories && det.categories[0] ? det.categories[0].score : 0.45
    const cx = (b.originX + b.width * 0.5) / Math.max(1, rw)
    const cy = (b.originY + b.height * 0.5) / Math.max(1, rh)
    const areaRatio = Math.max(0, (b.width * b.height) / roiArea)
    // 信頼度を主軸に、ROI上側（頭部側）＆トラック自身の水平中心に近い候補を優先
    // （人物ボックス同士が重なる密集シーンで隣の人物の顔を奪うのを防止）
    const upperWeight = 1.0 - Math.max(0, cy - 0.50) * 0.65
    const distX = Math.abs(cx - preferredCenterX)
    const centerWeight = Math.max(0.25, 1.0 - distX * 1.45)
    const sizeWeight = 0.85 + Math.min(0.15, areaRatio * 0.5)
    const rank = score * Math.max(0.45, upperWeight) * centerWeight * sizeWeight
    if (rank > bestRank) {
      bestRank = rank
      bestDet = det
    }
  }
  return bestDet
}

/**
 * TargetManager (ペイン単位: left / right):
 * 対象選択（登録顔照合 / クリック選択 / 検出顔クリック）と
 * 状態遷移 (UNSELECTED -> TRACKING / RECONFIRMING / LOST / MANUAL_VIEW) を管理する。
 */
export class TargetManager {
  constructor (options = {}) {
    this.confirmThresh = options.confirmThresh || 0.24
    this.marginThresh = options.marginThresh || 0.04
    this.lostHoldMs = typeof options.lostHoldMs === 'number' ? Math.max(1000, options.lostHoldMs) : 3500
    this.adaptiveLearningEnabled = options.adaptiveLearningEnabled !== false
    this.maxAdapted = options.maxAdapted || 6
    this.adaptAnchorThresh = options.adaptAnchorThresh || 0.36
    this.adaptFrontalityThresh = options.adaptFrontalityThresh || 0.65
    this.adaptDupThresh = options.adaptDupThresh || 0.85
    this.sceneKey = options.sceneKey || 'default'
    // 同一シーン内で共有する出演者別の作品内顔参照ギャラリー: `${sceneKey}::${actorId}` -> Array<{ emb, anchorSim }>
    this.adaptedGallery = options.adaptedGallery || new Map()
    this.state = TRACK_STATE.UNSELECTED
    this.targetTrackId = null
    this.lockedCastActorId = null
    this.refEmbeddings = []
    this.isManualView = false
    this.lastVerifyAt = 0
    this.lostSinceAt = 0
    // trackId -> { emaSim, rawSim, anchorSim, frontality, winStreak, faceBox, landmarks, lastSeenAt }
    this.trackFaceStats = new Map()
  }

  setSceneKey (sceneKey) {
    this.sceneKey = sceneKey != null ? String(sceneKey) : 'default'
  }

  setAdaptiveLearningEnabled (enabled) {
    this.adaptiveLearningEnabled = Boolean(enabled)
  }

  setLostHoldMs (ms) {
    const v = Number(ms)
    this.lostHoldMs = Number.isFinite(v) ? Math.max(1000, Math.min(30000, v)) : 3500
  }

  _getGalleryKey (actorId = this.lockedCastActorId) {
    if (actorId == null) return null
    return `${this.sceneKey}::${actorId}`
  }

  getAdaptedEntries (actorId = this.lockedCastActorId) {
    const key = this._getGalleryKey(actorId)
    if (!key) return []
    const list = this.adaptedGallery.get(key)
    return Array.isArray(list) ? list : []
  }

  getAdaptedCount (actorId = this.lockedCastActorId) {
    return this.getAdaptedEntries(actorId).length
  }

  clearAdaptedForActor (actorId = this.lockedCastActorId) {
    const key = this._getGalleryKey(actorId)
    if (key) this.adaptedGallery.delete(key)
  }

  clearAdaptedForScene () {
    const prefix = `${this.sceneKey}::`
    for (const k of Array.from(this.adaptedGallery.keys())) {
      if (k.startsWith(prefix)) this.adaptedGallery.delete(k)
    }
  }

  _maybeRecordAdaptedEmbedding (emb, anchorSim, adaptedSim, frontality) {
    if (!this.adaptiveLearningEnabled || this.lockedCastActorId == null) return false
    if (anchorSim == null || anchorSim < this.adaptAnchorThresh) return false
    if (frontality < this.adaptFrontalityThresh) return false
    if (adaptedSim != null && adaptedSim > this.adaptDupThresh) return false
    const key = this._getGalleryKey(this.lockedCastActorId)
    if (!key) return false
    let list = this.adaptedGallery.get(key)
    if (!Array.isArray(list)) {
      list = []
      this.adaptedGallery.set(key, list)
    }
    if (list.length < this.maxAdapted) {
      list.push({ emb, anchorSim })
      return true
    }
    let minIdx = 0
    for (let i = 1; i < list.length; i++) {
      if (list[i].anchorSim < list[minIdx].anchorSim) minIdx = i
    }
    if (anchorSim > list[minIdx].anchorSim) {
      list[minIdx] = { emb, anchorSim }
      return true
    }
    return false
  }

  reset () {
    this.state = TRACK_STATE.UNSELECTED
    this.targetTrackId = null
    this.lockedCastActorId = null
    this.refEmbeddings = []
    this.isManualView = false
    this.lastVerifyAt = 0
    this.lostSinceAt = 0
    this.trackFaceStats.clear()
  }

  selectByTrackId (trackId, optionalFaceEmbedding = null) {
    this.lockedCastActorId = null
    this.refEmbeddings = optionalFaceEmbedding ? [optionalFaceEmbedding] : []
    this.targetTrackId = trackId
    this.isManualView = false
    this.state = TRACK_STATE.TRACKING
    this.lostSinceAt = 0
  }

  selectByCastActor (actorId, refEmbeddings) {
    this.lockedCastActorId = actorId
    this.refEmbeddings = Array.isArray(refEmbeddings) ? [...refEmbeddings] : []
    this.targetTrackId = null
    this.isManualView = false
    this.trackFaceStats.clear()
    this.state = this.refEmbeddings.length > 0 ? TRACK_STATE.RECONFIRMING : TRACK_STATE.UNSELECTED
    this.lastVerifyAt = 0
    this.lostSinceAt = 0
  }

  enterManualView () {
    this.isManualView = true
    if (this.state !== TRACK_STATE.UNSELECTED) {
      this.state = TRACK_STATE.MANUAL_VIEW
    }
  }

  resumeFromManualView (tracks) {
    this.isManualView = false
    if (this.targetTrackId != null && tracks.some(t => t.id === this.targetTrackId)) {
      this.state = TRACK_STATE.TRACKING
      return true
    }
    if (this.refEmbeddings.length > 0) {
      this.state = TRACK_STATE.RECONFIRMING
      return false
    }
    this.state = TRACK_STATE.LOST
    return false
  }

  /**
   * クリックされた左眼元映像座標 (x, y) から一致する Track 候補を返す。
   */
  findTracksAtPoint (tracks, x, y) {
    const hits = []
    for (let i = 0; i < tracks.length; i++) {
      const tr = tracks[i]
      const b = tr.box
      if (x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2) {
        const dist = Math.hypot(tr.cx - x, tr.cy - y)
        hits.push({ track: tr, dist })
      }
    }
    hits.sort((a, b) => a.dist - b.dist)
    return hits.map(h => h.track)
  }

  /**
   * 毎 MOT ステップでトラックの存在・密集/交差をチェックし状態を更新する。
   *
   * @param {Array<object>} activeTracks
   * @param {number} now
   * @returns {object | null} 追従すべき確定 Track (TRACKING 時のみ非 null)
   */
  step (activeTracks, now) {
    if (this.state === TRACK_STATE.UNSELECTED) return null

    // 古い trackFaceStats を掃除（IDロスト保持時間中は類似度を確実に維持）
    const keepMs = Math.max(6000, this.lostHoldMs + 2000)
    const activeIds = new Set(activeTracks.map(t => t.id))
    for (const [tid, st] of this.trackFaceStats.entries()) {
      if (!activeIds.has(tid) && (now - st.lastSeenAt > keepMs)) {
        this.trackFaceStats.delete(tid)
      }
    }

    if (this.isManualView) {
      this.state = TRACK_STATE.MANUAL_VIEW
      return null
    }

    const currentTrack = this.targetTrackId != null
      ? activeTracks.find(t => t.id === this.targetTrackId) || null
      : null

    if (this.state === TRACK_STATE.TRACKING) {
      if (!currentTrack) {
        this.state = TRACK_STATE.LOST
        this.lostSinceAt = now
        return null
      }
      // 密集・交差で ID 入れ替わり疑いがあり、顔特徴量がある場合は RECONFIRMING へ
      if (currentTrack.isCrowded && this.refEmbeddings.length > 0) {
        const stat = this.trackFaceStats.get(currentTrack.id)
        if (!stat || stat.emaSim < 0.32) {
          this.state = TRACK_STATE.RECONFIRMING
          return null
        }
      }
      return currentTrack
    }

    if (this.state === TRACK_STATE.LOST) {
      if (activeTracks.length > 0 && this.refEmbeddings.length > 0) {
        // MOT の予測位置だけで復帰してはならず、必ず RECONFIRMING で顔照合する
        this.state = TRACK_STATE.RECONFIRMING
      }
      return null
    }

    // RECONFIRMING 中はカメラ保持（null を返す）
    return null
  }

  /**
   * 各トラックの頭部ROIから YuNet + ArcFace を実行し、類似度 EMA を更新・再識別を行う。
   * 上下端・外周の高歪み領域では接平面（Rectilinear）ゆがみ補正を自動適用する。
   *
   * @param {HTMLVideoElement} video
   * @param {import('./frameExtractor').FrameExtractor} extractor
   * @param {Array<object>} activeTracks
   * @param {number} now
   * @param {'180_sbs'|'fisheye190'} projectionMode
   */
  async verifyFaces (video, extractor, activeTracks, now, projectionMode = '180_sbs') {
    if (!video || !extractor || activeTracks.length === 0) return
    const hasRefs = this.refEmbeddings.length > 0
    const interval = this.state === TRACK_STATE.RECONFIRMING ? 900 : 1800
    if (now - this.lastVerifyAt < interval) return
    this.lastVerifyAt = now

    let bestTrackId = null
    let bestEma = -1
    let secondEma = -1
    let bestRaw = -1
    let bestFront = 0.75
    const assignedGlobalFaces = []

    for (let i = 0; i < activeTracks.length; i++) {
      if (i > 0) {
        await new Promise(resolve => {
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve())
          else setTimeout(resolve, 16)
        })
      }
      const tr = activeTracks[i]
      // 人物 Box の上部 44% を頭部 ROI として高解像度クロップ（胸元の誤検出混入を抑制）
      const headRegion = {
        x1: tr.box.x1,
        y1: tr.box.y1,
        x2: tr.box.x2,
        y2: tr.box.y1 + (tr.box.y2 - tr.box.y1) * 0.44
      }
      const roi = await extractor.extractRectilinearRoiAsync(video, headRegion, projectionMode, 0.12, 192, 288) ||
        (typeof extractor.extractLeftEyeRoiCanvasAsync === 'function'
          ? await extractor.extractLeftEyeRoiCanvasAsync(video, headRegion, 0.12, 320)
          : extractor.extractLeftEyeRoi(video, headRegion, 0.12, 320))
      if (!roi) continue

      const dets = await detectFacesWithYuNet(roi.canvas, 0.45, 0.35)
      if (!Array.isArray(dets) || dets.length === 0) continue

      const rw = roi.canvas.width
      const rh = roi.canvas.height
      const mapBoxToGlobal = (box) => {
        if (typeof roi.mapPointToLeftEye === 'function') {
          const u1 = box.originX / rw
          const v1 = box.originY / rh
          const u2 = (box.originX + box.width) / rw
          const v2 = (box.originY + box.height) / rh
          const pts = [
            roi.mapPointToLeftEye(u1, v1),
            roi.mapPointToLeftEye(u2, v1),
            roi.mapPointToLeftEye(u1, v2),
            roi.mapPointToLeftEye(u2, v2)
          ]
          return {
            x1: Math.min(...pts.map(p => p.x)),
            y1: Math.min(...pts.map(p => p.y)),
            x2: Math.max(...pts.map(p => p.x)),
            y2: Math.max(...pts.map(p => p.y))
          }
        }
        const roiW = roi.rect.x2 - roi.rect.x1
        const roiH = roi.rect.y2 - roi.rect.y1
        return {
          x1: roi.rect.x1 + (box.originX / rw) * roiW,
          y1: roi.rect.y1 + (box.originY / rh) * roiH,
          x2: roi.rect.x1 + ((box.originX + box.width) / rw) * roiW,
          y2: roi.rect.y1 + ((box.originY + box.height) / rh) * roiH
        }
      }
      const trCx = (tr.box.x1 + tr.box.x2) * 0.5
      const preferredCenterX = (typeof roi.mapPointToLeftEye === 'function')
        ? 0.5
        : Math.max(0.1, Math.min(0.9, (trCx - roi.rect.x1) / Math.max(1e-6, roi.rect.x2 - roi.rect.x1)))

      // 信頼度・上部優先・トラック中心優先・顔重複除外で本物の顔を選択
      const faceDet = selectBestFaceDetection(dets, rw, rh, preferredCenterX, assignedGlobalFaces, mapBoxToGlobal)
      if (!faceDet) continue
      const b = faceDet.boundingBox
      const localCand = {
        cx: (b.originX + b.width * 0.5) / rw,
        cy: (b.originY + b.height * 0.5) / rh,
        width: b.width / rw,
        height: b.height / rh,
        landmarks: faceDet.keypoints || null
      }

      // ROI 座標 → 左眼元映像座標へ復元（接平面補正時は球面逆変換で正確に戻す）
      const globalFaceBox = mapBoxToGlobal(b)
      assignedGlobalFaces.push(globalFaceBox)
      const frontality = computeFaceFrontality(localCand.landmarks)

      let rawSim = null
      let emaSim = null
      let anchorSim = null
      if (hasRefs) {
        const emb = await extractFaceRecEmbedding(roi.canvas, localCand)
        if (emb) {
          anchorSim = compareFaceRecEmbeddings(emb, this.refEmbeddings)
          let adaptedSim = null
          if (this.adaptiveLearningEnabled && this.lockedCastActorId != null) {
            const adaptedEntries = this.getAdaptedEntries(this.lockedCastActorId)
            if (adaptedEntries.length > 0) {
              adaptedSim = compareFaceRecEmbeddings(emb, adaptedEntries.map(e => e.emb))
            }
          }
          if (anchorSim != null && adaptedSim != null) {
            rawSim = Math.max(anchorSim, adaptedSim * 0.96)
          } else {
            rawSim = anchorSim != null ? anchorSim : adaptedSim
          }
          // 誤学習防止ゲート: 追従中・本人トラック・非密集・宣材との高一致・高正面度のみ学習
          if (
            this.state === TRACK_STATE.TRACKING &&
            this.targetTrackId === tr.id &&
            this.lockedCastActorId != null &&
            !tr.isCrowded
          ) {
            this._maybeRecordAdaptedEmbedding(emb, anchorSim, adaptedSim, frontality)
          }
        }
      }

      const prev = this.trackFaceStats.get(tr.id)
      if (rawSim != null) {
        let effAlpha = 0.45 * frontality
        if (prev && prev.emaSim != null) {
          if (rawSim > prev.emaSim && frontality >= 0.55) {
            effAlpha = Math.max(effAlpha, 0.65)
          }
          emaSim = effAlpha * rawSim + (1 - effAlpha) * prev.emaSim
        } else {
          emaSim = rawSim
        }
      } else if (prev) {
        emaSim = prev.emaSim
        rawSim = prev.rawSim
      }

      this.trackFaceStats.set(tr.id, {
        emaSim,
        rawSim,
        frontality,
        winStreak: prev ? prev.winStreak : 0,
        faceBox: globalFaceBox,
        landmarks: localCand.landmarks,
        lastSeenAt: now
      })

      if (emaSim != null) {
        if (emaSim > bestEma) {
          secondEma = bestEma
          bestEma = emaSim
          bestRaw = rawSim != null ? rawSim : emaSim
          bestFront = frontality
          bestTrackId = tr.id
        } else if (emaSim > secondEma) {
          secondEma = emaSim
        }
      }
    }

    if (!hasRefs || bestTrackId == null) return

    const curStat = this.targetTrackId != null ? this.trackFaceStats.get(this.targetTrackId) : null
    const curEma = curStat && curStat.emaSim != null ? curStat.emaSim : -1
    const margin = secondEma > -1 ? (bestEma - secondEma) : bestEma

    // 一時的にロストしているIDのうち、保持時間内で最も類似度が高い値を維持して誤切替を防止
    const activeIdSet = new Set(activeTracks.map(t => t.id))
    let heldBestEma = -1
    for (const [tid, st] of this.trackFaceStats.entries()) {
      if (activeIdSet.has(tid)) continue
      if (!st || st.emaSim == null) continue
      if (now - (st.lastSeenAt || 0) <= this.lostHoldMs) {
        if (st.emaSim > heldBestEma) heldBestEma = st.emaSim
      }
    }
    const blockedByHeldHighSim =
      heldBestEma >= this.confirmThresh &&
      bestEma < heldBestEma - 0.04 &&
      !(bestRaw >= 0.48 && bestFront >= 0.55)

    for (const [tid, st] of this.trackFaceStats.entries()) {
      if (
        !blockedByHeldHighSim &&
        tid === bestTrackId &&
        tid !== this.targetTrackId &&
        (curEma <= -1 || bestEma - curEma >= this.marginThresh)
      ) {
        st.winStreak = (st.winStreak || 0) + 1
      } else {
        st.winStreak = 0
      }
    }

    const bestStat = this.trackFaceStats.get(bestTrackId)
    const streak = bestStat ? bestStat.winStreak : 0

    if (this.state === TRACK_STATE.RECONFIRMING) {
      if (blockedByHeldHighSim) return
      const confirmed =
        (bestEma >= this.confirmThresh && (secondEma <= -1 || margin >= this.marginThresh)) ||
        (bestRaw >= 0.36 && bestFront >= 0.45 && (secondEma <= -1 || margin >= 0.06)) ||
        (bestEma >= 0.16 && margin >= 0.05 && streak >= 2)
      if (confirmed) {
        this.targetTrackId = bestTrackId
        this.state = this.isManualView ? TRACK_STATE.MANUAL_VIEW : TRACK_STATE.TRACKING
      }
    } else if (this.state === TRACK_STATE.TRACKING && bestTrackId !== this.targetTrackId) {
      if (blockedByHeldHighSim) return
      // 追従中に別トラックが明確に本人である場合のみ切替（本人が35%以上安定中は動かさない）
      const fastSwitch = bestRaw >= 0.40 && (curEma < 0.22) && bestFront >= 0.45 && margin >= 0.12
      const normalSwitch = curEma < 0.32 && bestEma >= 0.18 && margin >= this.marginThresh && streak >= 2
      if (fastSwitch || normalSwitch) {
        this.targetTrackId = bestTrackId
      }
    }
  }
}
