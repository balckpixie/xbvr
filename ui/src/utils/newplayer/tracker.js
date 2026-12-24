import { leftEyeImageToDirection, directionAngleDeg } from './projectionMapper'

function calcIoU (a, b) {
  const x1 = Math.max(a.x1, b.x1)
  const y1 = Math.max(a.y1, b.y1)
  const x2 = Math.min(a.x2, b.x2)
  const y2 = Math.min(a.y2, b.y2)
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  if (inter <= 0) return 0
  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1)
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1)
  return inter / (areaA + areaB - inter + 1e-6)
}

/**
 * MultiObjectTracker (ByteTrack 相当):
 * 左眼元映像の人物 Box[] に対して Track ID を付与・継続追跡する。
 * 高スコア検出 → 低スコア検出の2段階関連付け + 3D方向角度差チェックにより、
 * 交差・遮蔽時の ID 入れ替わりリスク (isCrowded) も併せて算出する。
 */
export class MultiObjectTracker {
  constructor (options = {}) {
    this.highThresh = options.highThresh || 0.45
    this.lowThresh = options.lowThresh || 0.25
    this.maxLostSec = options.maxLostSec || 2.0
    this.nextTrackId = 1
    this.tracks = []
  }

  reset () {
    this.tracks = []
    this.nextTrackId = 1
  }

  /**
   * 検出結果から Track[] を更新する。
   *
   * @param {Array<{ x1: number, y1: number, x2: number, y2: number, score: number }>} detections
   * @param {number} mediaTime
   * @param {'180_sbs'|'fisheye190'} projectionMode
   * @returns {Array<object>}
   */
  update (detections, mediaTime, projectionMode = '180_sbs') {
    const dets = Array.isArray(detections) ? detections : []
    const highDets = dets.filter(d => d.score >= this.highThresh)
    const lowDets = dets.filter(d => d.score >= this.lowThresh && d.score < this.highThresh)

    // 予測位置（定速モデル）
    for (let i = 0; i < this.tracks.length; i++) {
      const tr = this.tracks[i]
      const dt = Math.max(0, Math.min(0.5, mediaTime - tr.lastMediaTime))
      tr.predBox = {
        x1: Math.max(0, Math.min(1, tr.box.x1 + tr.vx * dt)),
        y1: Math.max(0, Math.min(1, tr.box.y1 + tr.vy * dt)),
        x2: Math.max(0, Math.min(1, tr.box.x2 + tr.vx * dt)),
        y2: Math.max(0, Math.min(1, tr.box.y2 + tr.vy * dt))
      }
      tr.matchedThisStep = false
    }

    const matchStage = (trackList, detList, minIoU, maxAngleDeg) => {
      const pairs = []
      for (let ti = 0; ti < trackList.length; ti++) {
        const tr = trackList[ti]
        const trBox = tr.predBox || tr.box
        const trDir = leftEyeImageToDirection((trBox.x1 + trBox.x2) * 0.5, (trBox.y1 + trBox.y2) * 0.5, projectionMode)
        for (let di = 0; di < detList.length; di++) {
          const det = detList[di]
          const iou = calcIoU(trBox, det)
          const detDir = leftEyeImageToDirection((det.x1 + det.x2) * 0.5, (det.y1 + det.y2) * 0.5, projectionMode)
          const ang = directionAngleDeg(trDir, detDir)
          if (iou >= minIoU || ang <= maxAngleDeg) {
            const cost = (1 - iou) * 0.7 + Math.min(1, ang / 45) * 0.3
            pairs.push({ ti, di, cost })
          }
        }
      }
      pairs.sort((a, b) => a.cost - b.cost)

      const usedT = new Set()
      const usedD = new Set()
      for (let i = 0; i < pairs.length; i++) {
        const { ti, di } = pairs[i]
        if (usedT.has(ti) || usedD.has(di)) continue
        usedT.add(ti)
        usedD.add(di)
        this._updateTrack(trackList[ti], detList[di], mediaTime, projectionMode)
      }
      return {
        unmatchedTracks: trackList.filter((_, idx) => !usedT.has(idx)),
        unmatchedDets: detList.filter((_, idx) => !usedD.has(idx))
      }
    }

    // Stage 1: 高スコア検出との関連付け
    const s1 = matchStage(this.tracks, highDets, 0.25, 14)

    // Stage 2: 未マッチトラックと低スコア検出の関連付け (ByteTrack)
    const activeUnmatched = s1.unmatchedTracks.filter(t => t.lostFrames === 0)
    matchStage(activeUnmatched, lowDets, 0.30, 10)

    // 新規トラック生成 (高スコア未マッチのみ)
    for (let i = 0; i < s1.unmatchedDets.length; i++) {
      const det = s1.unmatchedDets[i]
      const cx = (det.x1 + det.x2) * 0.5
      const cy = (det.y1 + det.y2) * 0.5
      this.tracks.push({
        id: this.nextTrackId++,
        box: { x1: det.x1, y1: det.y1, x2: det.x2, y2: det.y2 },
        score: det.score,
        cx,
        cy,
        vx: 0,
        vy: 0,
        direction: leftEyeImageToDirection(cx, cy, projectionMode),
        hits: 1,
        lostFrames: 0,
        lastMediaTime: mediaTime,
        matchedThisStep: true,
        isCrowded: false
      })
    }

    // 未マッチトラックの寿命管理
    const kept = []
    for (let i = 0; i < this.tracks.length; i++) {
      const tr = this.tracks[i]
      if (!tr.matchedThisStep) {
        tr.lostFrames += 1
      }
      const lostSec = Math.abs(mediaTime - tr.lastMediaTime)
      if (tr.matchedThisStep || lostSec <= this.maxLostSec) {
        kept.push(tr)
      }
    }
    this.tracks = kept

    // 密集・交差フラグ (isCrowded) の算出
    for (let i = 0; i < this.tracks.length; i++) {
      const a = this.tracks[i]
      a.isCrowded = false
      if (!a.matchedThisStep) continue
      for (let j = 0; j < this.tracks.length; j++) {
        if (i === j) continue
        const b = this.tracks[j]
        if (!b.matchedThisStep) continue
        if (calcIoU(a.box, b.box) >= 0.42) {
          a.isCrowded = true
          break
        }
      }
    }

    return this.getActiveTracks()
  }

  _updateTrack (tr, det, mediaTime, projectionMode) {
    const dt = Math.max(0.03, Math.min(0.5, mediaTime - tr.lastMediaTime))
    const newCx = (det.x1 + det.x2) * 0.5
    const newCy = (det.y1 + det.y2) * 0.5
    const instVx = (newCx - tr.cx) / dt
    const instVy = (newCy - tr.cy) / dt
    tr.vx = tr.vx * 0.6 + instVx * 0.4
    tr.vy = tr.vy * 0.6 + instVy * 0.4
    tr.box = { x1: det.x1, y1: det.y1, x2: det.x2, y2: det.y2 }
    tr.cx = newCx
    tr.cy = newCy
    tr.score = det.score
    tr.direction = leftEyeImageToDirection(newCx, newCy, projectionMode)
    tr.hits += 1
    tr.lostFrames = 0
    tr.lastMediaTime = mediaTime
    tr.matchedThisStep = true
  }

  getActiveTracks () {
    return this.tracks
      .filter(t => t.matchedThisStep)
      .sort((a, b) => a.cx - b.cx)
  }

  getTrackById (id) {
    return this.tracks.find(t => t.id === id) || null
  }
}
