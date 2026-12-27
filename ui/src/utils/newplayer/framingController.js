function clampBox (x1, y1, x2, y2) {
  const cx1 = Math.max(0.01, Math.min(0.98, x1))
  const cy1 = Math.max(0.01, Math.min(0.98, y1))
  const cx2 = Math.max(cx1 + 0.02, Math.min(0.99, x2))
  const cy2 = Math.max(cy1 + 0.02, Math.min(0.99, y2))
  return { x1: cx1, y1: cy1, x2: cx2, y2: cy2 }
}

function getCupOffsetMultiplier (cupSize) {
  const map = {
    A: 0.90,
    B: 0.94,
    C: 0.98,
    D: 1.00,
    E: 1.04,
    F: 1.08,
    G: 1.12,
    H: 1.16,
    I: 1.20,
    J: 1.24,
    K: 1.28
  }
  const key = String(cupSize || '').trim().toUpperCase().charAt(0)
  return map[key] || 1.0
}

function getValidPoint (lm, idx, minVis = 0.25) {
  if (!Array.isArray(lm) || !lm[idx]) return null
  const p = lm[idx]
  if ((p.visibility != null && p.visibility < minVis)) return null
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null
  return p
}

function boundingBoxOfPoints (pts, padX = 0.03, padY = 0.03) {
  const valid = pts.filter(Boolean)
  if (valid.length === 0) return null
  let x1 = Infinity
  let y1 = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  for (let i = 0; i < valid.length; i++) {
    if (valid[i].x < x1) x1 = valid[i].x
    if (valid[i].y < y1) y1 = valid[i].y
    if (valid[i].x > x2) x2 = valid[i].x
    if (valid[i].y > y2) y2 = valid[i].y
  }
  const w = Math.max(0.04, x2 - x1)
  const h = Math.max(0.04, y2 - y1)
  return clampBox(x1 - w * padX, y1 - h * padY, x2 + w * padX, y2 + h * padY)
}

/**
 * 視聴者の俯角（yが0.5より下＝見下ろし）や座り・かがみ姿勢（縦横比が低い）に応じて
 * 中心が上方向へ寄らないよう下方へ微シフトする。
 */
function applyDownwardPitchShift (box, baseShiftRatio = 0.04) {
  const bh = Math.max(0.02, box.y2 - box.y1)
  const bw = Math.max(0.02, box.x2 - box.x1)
  const midY = (box.y1 + box.y2) * 0.5
  const downwardPitch = Math.max(0, midY - 0.5)
  const crouchFactor = Math.max(0, Math.min(1, (bw / bh - 0.65) * 1.2))
  const shiftDown = bh * (baseShiftRatio + downwardPitch * 0.18 + crouchFactor * 0.05)
  return clampBox(box.x1, box.y1 + shiftDown, box.x2, box.y2 + shiftDown)
}

function estimateForwardLean (lSh, rSh, lHip, rHip, nose, shW) {
  if (!lSh || !rSh || !Number.isFinite(shW) || shW < 0.04) return 0
  const shMidY = (lSh.y + rSh.y) * 0.5
  const shZ = ((lSh.z != null ? lSh.z : 0) + (rSh.z != null ? rSh.z : 0)) * 0.5

  if (lHip && rHip) {
    const shMidX = (lSh.x + rSh.x) * 0.5
    const hx = (lHip.x + rHip.x) * 0.5
    const hy = (lHip.y + rHip.y) * 0.5
    const hipZ = ((lHip.z != null ? lHip.z : 0) + (rHip.z != null ? rHip.z : 0)) * 0.5
    const dz = hipZ - shZ
    const torso2d = Math.hypot(hx - shMidX, hy - shMidY)
    const torsoToSh = torso2d / Math.max(1e-4, shW)
    if (dz > 0 && torsoToSh < 1.38) {
      const leanAngleDeg = (Math.atan2(dz, Math.max(1e-4, torso2d)) * 180) / Math.PI
      if (leanAngleDeg >= 45) {
        return Math.max(0, Math.min(1, (leanAngleDeg - 45) / 30))
      }
    }
  }
  if (nose) {
    const headHeightNorm = (shMidY - nose.y) / shW
    const headForwardZ = (shZ - (nose.z != null ? nose.z : shZ)) / Math.max(0.08, shW)
    if (headHeightNorm <= 0.16 && headForwardZ >= 0.28) {
      const dropPart = Math.max(0, Math.min(1, (0.16 - headHeightNorm) / 0.30))
      const zPart = Math.max(0, Math.min(1, (headForwardZ - 0.28) / 0.45))
      return Math.min(1, dropPart * 0.5 + zPart * 0.5)
    }
  }
  return 0
}

function computePoseBustBox (lSh, rSh, lHip, rHip, nose, cupMul) {
  if (!lSh || !rSh) return null
  const shMidX = (lSh.x + rSh.x) * 0.5
  const shMidY = (lSh.y + rSh.y) * 0.5
  const shW = Math.max(0.06, Math.hypot(rSh.x - lSh.x, rSh.y - lSh.y))
  const forwardLean = estimateForwardLean(lSh, rSh, lHip, rHip, nose, shW)
  const leanBoost = shW * (0.20 * forwardLean * cupMul)
  const cy = shMidY + shW * 0.54 * cupMul + leanBoost
  const halfW = shW * 0.58
  const halfH = shW * 0.38 * cupMul
  return {
    ...clampBox(shMidX - halfW, cy - halfH, shMidX + halfW, cy + halfH),
    shW,
    shMidX,
    shMidY,
    forwardLean
  }
}

function computeVzoneRegion (tb, tw, th, lSh, rSh, lHip, rHip, lKnee, rKnee, vzoneBox) {
  // 人物枠の下端を超えて南極側（視聴者自身の胴体方向）へ落ちないように上限を制限
  const maxVzoneY = Math.min(0.95, tb.y2 + th * 0.02)
  let poseBox = null
  let hx = 0
  let hy = 0
  let hw = 0

  if (lHip && rHip) {
    hx = (lHip.x + rHip.x) * 0.5
    hy = (lHip.y + rHip.y) * 0.5
    const rawHw = Math.hypot(rHip.x - lHip.x, rHip.y - lHip.y)
    const shW = (lSh && rSh) ? Math.hypot(rSh.x - lSh.x, rSh.y - lSh.y) : 0
    // 横向き・ひねり姿勢で腰幅が極端に縮んだ場合でも肩幅から安定下限を確保
    hw = Math.max(0.06, rawHw, shW * 0.65)
    // 開脚・またがり等の広幅姿勢で下端が下方向へ突き抜けないよう、人物枠高さでも上限を設ける
    const downSpan = Math.min(hw * 0.68, th * 0.30)
    let bottomY = Math.min(maxVzoneY, hy + downSpan)
    if (lKnee && rKnee) {
      const kneeMidY = (lKnee.y + rKnee.y) * 0.5
      if (kneeMidY > hy + 0.04) {
        bottomY = Math.min(bottomY, Math.min(maxVzoneY, hy + (kneeMidY - hy) * 0.55))
      }
    }
    // MediaPipeのlHip/rHipは下腹部寄りにあるため、上端を腰関節より下へ寄せて股間領域を中心に捉える
    const topY = Math.min(bottomY - 0.04, hy + Math.min(hw * 0.14, th * 0.06))
    const halfW = Math.min(hw * 0.56, tw * 0.42)
    poseBox = clampBox(hx - halfW, topY, hx + halfW, bottomY)
  }

  let onnxBox = null
  let onnxScore = 0
  let onnxDistNorm = 0
  if (vzoneBox && (vzoneBox.score == null || vzoneBox.score >= 0.28)) {
    const vcx = (vzoneBox.x1 + vzoneBox.x2) * 0.5
    const vcy = (vzoneBox.y1 + vzoneBox.y2) * 0.5
    const isAlignedToPose = !poseBox || (
      Math.abs(vcx - hx) <= hw * 0.90 &&
      vcy >= hy - hw * 0.42 &&
      vcy <= hy + hw * 1.40
    )
    if (isAlignedToPose) {
      const vh = Math.max(0.04, vzoneBox.y2 - vzoneBox.y1)
      const y1 = Math.min(maxVzoneY - 0.03, vzoneBox.y1 + vh * 0.14)
      const y2 = Math.min(maxVzoneY, Math.max(y1 + 0.03, vzoneBox.y2 + vh * 0.10))
      onnxBox = clampBox(vzoneBox.x1, y1, vzoneBox.x2, y2)
      onnxScore = vzoneBox.score != null ? vzoneBox.score : 0.45
      if (poseBox) {
        const pcx = (poseBox.x1 + poseBox.x2) * 0.5
        const pcy = (poseBox.y1 + poseBox.y2) * 0.5
        onnxDistNorm = Math.hypot(vcx - pcx, vcy - pcy) / Math.max(0.06, hw)
      }
    }
  }

  // 骨格＋ONNXの両方が有効な場合はハード切替せず信頼度・距離で滑らかに融合
  if (poseBox && onnxBox) {
    const wScore = Math.max(0, Math.min(1, (onnxScore - 0.28) / 0.32))
    const wDist = Math.max(0, Math.min(1, 1.0 - onnxDistNorm / 1.15))
    const wOnnx = Math.max(0, Math.min(0.82, wScore * wDist * 0.82))
    return {
      x1: poseBox.x1 + (onnxBox.x1 - poseBox.x1) * wOnnx,
      y1: poseBox.y1 + (onnxBox.y1 - poseBox.y1) * wOnnx,
      x2: poseBox.x2 + (onnxBox.x2 - poseBox.x2) * wOnnx,
      y2: poseBox.y2 + (onnxBox.y2 - poseBox.y2) * wOnnx,
      source: 'pose-onnx-vzone',
      isFallback: false
    }
  }
  if (poseBox) return { ...poseBox, source: 'pose-vzone', isFallback: false }
  if (onnxBox) return { ...onnxBox, source: 'onnx-vzone', isFallback: false }
  return null
}

/**
 * FramingController:
 * 確定した Track Box と PartEstimator の結果から、8 モード別の左眼元映像領域 (FrameRegion) を算出する。
 *
 * @param {'face'|'mouth'|'bust'|'vzone'|'torso'|'busttop'|'upper'|'body'} mode
 * @param {object} track - { box: { x1, y1, x2, y2 } }
 * @param {object} parts - PartEstimator の出力
 * @param {{ cupSize?: string }} options
 * @returns {{ x1: number, y1: number, x2: number, y2: number, source: string } | null}
 */
export function computeFrameRegion (mode, track, parts = {}, options = {}) {
  if (!track || !track.box) return null
  const tb = track.box
  const tw = Math.max(0.04, tb.x2 - tb.x1)
  const th = Math.max(0.04, tb.y2 - tb.y1)
  const lm = parts.poseLandmarks || null
  const cupMul = getCupOffsetMultiplier(options.cupSize)

  const nose = getValidPoint(lm, 0, 0.25)
  const lEye = getValidPoint(lm, 2, 0.25)
  const rEye = getValidPoint(lm, 5, 0.25)
  const lSh = getValidPoint(lm, 11, 0.25)
  const rSh = getValidPoint(lm, 12, 0.25)
  const lElb = getValidPoint(lm, 13, 0.20)
  const rElb = getValidPoint(lm, 14, 0.20)
  const lHip = getValidPoint(lm, 23, 0.22)
  const rHip = getValidPoint(lm, 24, 0.22)

  // 1. 顔 (face)
  if (mode === 'face') {
    if (parts.faceBox) {
      return { ...clampBox(parts.faceBox.x1, parts.faceBox.y1, parts.faceBox.x2, parts.faceBox.y2), source: 'yunet-face', isFallback: false }
    }
    if (nose) {
      const r = tw * 0.22
      return { ...clampBox(nose.x - r, nose.y - r * 1.15, nose.x + r, nose.y + r * 1.05), source: 'pose-head', isFallback: true }
    }
    // フォールバック: 人物 Box 上部 26%（位置追従のみに使用し、ズームは変更しない）
    return { ...clampBox(tb.x1 + tw * 0.22, tb.y1, tb.x2 - tw * 0.22, tb.y1 + th * 0.26), source: 'box-head-fallback', isFallback: true }
  }

  // 2. 口 (mouth)
  if (mode === 'mouth') {
    if (parts.faceKeypoints && parts.faceKeypoints[3] && parts.faceBox) {
      const kp3 = parts.faceKeypoints[3]
      const kp4 = parts.faceKeypoints[4]
      const m = kp4 ? { x: (kp3.x + kp4.x) * 0.5, y: (kp3.y + kp4.y) * 0.5 } : kp3
      const fw = Math.max(0.03, parts.faceBox.x2 - parts.faceBox.x1)
      const fh = Math.max(0.03, parts.faceBox.y2 - parts.faceBox.y1)
      return {
        ...clampBox(m.x - fw * 0.36, m.y - fh * 0.24, m.x + fw * 0.36, m.y + fh * 0.28),
        source: 'yunet-mouth',
        isFallback: false
      }
    }
    if (parts.faceBox) {
      const fb = parts.faceBox
      const fw = fb.x2 - fb.x1
      const fh = fb.y2 - fb.y1
      return {
        ...clampBox(fb.x1 + fw * 0.18, fb.y1 + fh * 0.56, fb.x2 - fw * 0.18, fb.y2 + fh * 0.04),
        source: 'face-lower-fallback',
        isFallback: false
      }
    }
    return { ...clampBox(tb.x1 + tw * 0.28, tb.y1 + th * 0.12, tb.x2 - tw * 0.28, tb.y1 + th * 0.24), source: 'box-mouth-fallback', isFallback: true }
  }

  // 3. バスト (bust)
  if (mode === 'bust') {
    const shWForLean = (lSh && rSh) ? Math.max(0.06, Math.hypot(rSh.x - lSh.x, rSh.y - lSh.y)) : 0
    const forwardLean = estimateForwardLean(lSh, rSh, lHip, rHip, nose, shWForLean)
    if (parts.bustBox) {
      const bb = parts.bustBox
      const bh = Math.max(0.03, bb.y2 - bb.y1)
      // ONNXバスト枠は上側を広めに含むため少し下方へ寄せ、さらに前かがみ時は重力の垂れ下がり（＋カップ補正）を下方向に加算
      const leanShiftY = bh * (0.22 * forwardLean * cupMul)
      const shiftY = bh * 0.14 + leanShiftY
      return { ...clampBox(bb.x1, bb.y1 + shiftY, bb.x2, bb.y2 + shiftY), source: 'onnx-bust', isFallback: false }
    }
    const poseBust = computePoseBustBox(lSh, rSh, lHip, rHip, nose, cupMul)
    if (poseBust) {
      return {
        x1: poseBust.x1,
        y1: poseBust.y1,
        x2: poseBust.x2,
        y2: poseBust.y2,
        source: 'pose-bust',
        isFallback: false
      }
    }
    return { ...clampBox(tb.x1 + tw * 0.15, tb.y1 + th * 0.26, tb.x2 - tw * 0.15, tb.y1 + th * 0.52), source: 'box-bust-fallback', isFallback: true }
  }

  // 4. Vゾーン (vzone: 骨格の腰アンカーとONNXを信頼度・距離で重み付き融合し、飛び・バタつきを解消)
  if (mode === 'vzone') {
    const lKnee = getValidPoint(lm, 25, 0.20)
    const rKnee = getValidPoint(lm, 26, 0.20)
    const vzone = computeVzoneRegion(tb, tw, th, lSh, rSh, lHip, rHip, lKnee, rKnee, parts.vzoneBox || null)
    if (vzone) return vzone
    const maxVzoneY = Math.min(0.95, tb.y2 + th * 0.02)
    return { ...clampBox(tb.x1 + tw * 0.2, tb.y1 + th * 0.51, tb.x2 - tw * 0.2, Math.min(maxVzoneY, tb.y1 + th * 0.77)), source: 'box-vzone-fallback', isFallback: true }
  }

  // 5. トルソー (torso: 胸〜Vゾーン、下端はVゾーンと共通の融合・クランプ判定を使用)
  if (mode === 'torso') {
    const lKnee = getValidPoint(lm, 25, 0.20)
    const rKnee = getValidPoint(lm, 26, 0.20)
    const vzone = computeVzoneRegion(tb, tw, th, lSh, rSh, lHip, rHip, lKnee, rKnee, parts.vzoneBox || null)
    const maxVzoneY = Math.min(0.95, tb.y2 + th * 0.02)
    const pts = []
    const topAnchorY = parts.bustBox
      ? parts.bustBox.y1
      : ((lSh && rSh) ? (lSh.y + rSh.y) * 0.5 : (lSh ? lSh.y : (rSh ? rSh.y : tb.y1 + th * 0.22)))
    const bottomAnchorY = vzone
      ? vzone.y2
      : ((lHip && rHip) ? (lHip.y + rHip.y) * 0.5 : (lHip ? lHip.y : (rHip ? rHip.y : tb.y1 + th * 0.72)))
    const torsoSpanY = Math.max(0.08, bottomAnchorY - topAnchorY)

    if (parts.bustBox) {
      const bh = Math.max(0.04, parts.bustBox.y2 - parts.bustBox.y1)
      // バスト上端は控えめにし、中心が上方向へ引き上げられるのを防ぐ
      pts.push(
        { x: parts.bustBox.x1, y: Math.max(tb.y1, parts.bustBox.y1 - bh * 0.12) },
        { x: parts.bustBox.x2, y: parts.bustBox.y2 }
      )
    } else {
      // 肩ランドマークはバストよりかなり上にあるため、下方向へ補正して胸上端付近へ合わせる
      if (lSh) pts.push({ x: lSh.x, y: Math.min(tb.y2, lSh.y + torsoSpanY * 0.16) })
      if (rSh) pts.push({ x: rSh.x, y: Math.min(tb.y2, rSh.y + torsoSpanY * 0.16) })
    }
    if (vzone) {
      pts.push(
        { x: vzone.x1, y: vzone.y1 },
        { x: vzone.x2, y: Math.min(maxVzoneY, vzone.y2) }
      )
    } else if (lHip || rHip) {
      // 片腰のみ検出時のフォールバック
      if (lHip) pts.push({ x: lHip.x, y: Math.min(maxVzoneY, lHip.y + torsoSpanY * 0.32) })
      if (rHip) pts.push({ x: rHip.x, y: Math.min(maxVzoneY, rHip.y + torsoSpanY * 0.32) })
    }
    // バストまたはVゾーンの片方＋骨格が不足している場合は相方を推定補完して上下バランスを保つ
    if (vzone && !parts.bustBox && !lSh && !rSh) {
      const vw = Math.max(0.05, vzone.x2 - vzone.x1)
      const vh = Math.max(0.05, vzone.y2 - vzone.y1)
      const vcx = (vzone.x1 + vzone.x2) * 0.5
      pts.push({ x: vcx - vw * 0.75, y: Math.max(tb.y1, vzone.y1 - vh * 1.75) })
      pts.push({ x: vcx + vw * 0.75, y: Math.max(tb.y1, vzone.y1 - vh * 1.75) })
    } else if (parts.bustBox && !vzone && !lHip && !rHip) {
      const bw = Math.max(0.06, parts.bustBox.x2 - parts.bustBox.x1)
      const bh = Math.max(0.05, parts.bustBox.y2 - parts.bustBox.y1)
      const bcx = (parts.bustBox.x1 + parts.bustBox.x2) * 0.5
      pts.push({ x: bcx - bw * 0.5, y: Math.min(maxVzoneY, parts.bustBox.y2 + bh * 2.30) })
      pts.push({ x: bcx + bw * 0.5, y: Math.min(maxVzoneY, parts.bustBox.y2 + bh * 2.30) })
    }
    const b = boundingBoxOfPoints(pts, 0.12, 0.03)
    if (b) {
      const usedOnnxVzone = Boolean(vzone && (vzone.source === 'pose-onnx-vzone' || vzone.source === 'onnx-vzone'))
      return {
        ...applyDownwardPitchShift(b, 0.04),
        source: usedOnnxVzone ? 'onnx-pose-torso' : 'pose-torso',
        isFallback: false
      }
    }
    return { ...clampBox(tb.x1 + tw * 0.1, tb.y1 + th * 0.25, tb.x2 - tw * 0.1, tb.y1 + th * 0.76), source: 'box-torso-fallback', isFallback: true }
  }

  // 6. バストトップ / バストアップ (busttop: 頭部＋肩＋pose-bust下端、本人の顔・顎下アンカーで隣人骨格への飛び移りを防止)
  if (mode === 'busttop') {
    const refFace = parts.faceBox || parts.reidFaceBox || null
    const faceW = refFace ? Math.max(0.03, refFace.x2 - refFace.x1) : 0
    const faceH = refFace ? Math.max(0.03, refFace.y2 - refFace.y1) : 0
    const yawRatio = Number.isFinite(parts.faceYawRatio) ? parts.faceYawRatio : 0
    // 顔の向き（両目中点→鼻先のズレ）を控えめに反映した顎下アンカー座標
    const chinX = refFace ? ((refFace.x1 + refFace.x2) * 0.5 + yawRatio * faceW * 0.35) : null
    const chinY = refFace ? refFace.y2 : null

    const poseBust = computePoseBustBox(lSh, rSh, lHip, rHip, nose, cupMul)
    const isPoseAlignedToFace = Boolean(poseBust && (
      !refFace || (
        Math.abs(poseBust.shMidX - chinX) <= Math.max(faceW * 1.4, poseBust.shW * 0.65) &&
        poseBust.shMidY >= chinY - faceH * 0.35 &&
        poseBust.shMidY <= chinY + Math.max(faceH * 1.8, poseBust.shW * 1.1)
      )
    ))

    if (poseBust && isPoseAlignedToFace) {
      const { shW, shMidX, shMidY } = poseBust
      const pts = [lSh, rSh]
      const hasAlignedNose = Boolean(nose && Math.abs(nose.x - shMidX) <= shW * 0.90 && nose.y <= shMidY + shW * 0.35)
      if (hasAlignedNose) {
        pts.push(nose)
        pts.push({ x: nose.x, y: Math.max(0.01, nose.y - shW * 0.48) })
      } else if (refFace) {
        pts.push({ x: refFace.x1, y: refFace.y1 }, { x: refFace.x2, y: refFace.y2 })
      }
      if (lEye && Math.abs(lEye.x - shMidX) <= shW * 0.90) pts.push(lEye)
      if (rEye && Math.abs(rEye.x - shMidX) <= shW * 0.90) pts.push(rEye)
      const bottomY = Math.min(0.99, Math.min(tb.y2, poseBust.y2))
      pts.push({ x: poseBust.x1, y: bottomY }, { x: poseBust.x2, y: bottomY })
      const b = boundingBoxOfPoints(pts, 0.14, 0.10)
      if (b) return { ...b, source: 'pose-busttop', isFallback: false }
    }

    // 隣人の骨格が混入していた（または骨格未検出）場合は、本人認証済みの顔・顎下基準で安定化
    if (refFace) {
      const halfW = faceW * 1.35
      const topY = Math.max(0.01, refFace.y1 - faceH * 0.25)
      const bottomY = Math.min(0.99, Math.min(tb.y2, chinY + faceH * 1.65 * cupMul))
      return {
        ...clampBox(chinX - halfW, topY, chinX + halfW, bottomY),
        source: 'face-busttop',
        isFallback: false
      }
    }

    return { ...clampBox(tb.x1 + tw * 0.08, tb.y1, tb.x2 - tw * 0.08, tb.y1 + th * 0.50), source: 'box-busttop-fallback', isFallback: true }
  }

  // 7. 上半身 (upper: 頭〜Vゾーン、肘の広がりによる左右ブレを除外しVゾーン共通判定を最優先アンカー)
  if (mode === 'upper') {
    const lKnee = getValidPoint(lm, 25, 0.20)
    const rKnee = getValidPoint(lm, 26, 0.20)
    const vzone = computeVzoneRegion(tb, tw, th, lSh, rSh, lHip, rHip, lKnee, rKnee, parts.vzoneBox || null)
    const maxVzoneY = Math.min(0.95, tb.y2 + th * 0.02)
    const pts = [nose, lEye, rEye, lSh, rSh]
    if (vzone) {
      pts.push(
        { x: vzone.x1, y: vzone.y1 },
        { x: vzone.x2, y: Math.min(maxVzoneY, vzone.y2) }
      )
    } else if (lHip || rHip) {
      const hipY = (lHip && rHip) ? ((lHip.y + rHip.y) * 0.5) : (lHip ? lHip.y : rHip.y)
      const topRefY = (lSh && rSh) ? (lSh.y + rSh.y) * 0.5 : tb.y1 + th * 0.2
      const spanY = Math.max(0.10, hipY - topRefY)
      if (lHip) pts.push({ x: lHip.x, y: Math.min(maxVzoneY, lHip.y + spanY * 0.32) })
      if (rHip) pts.push({ x: rHip.x, y: Math.min(maxVzoneY, rHip.y + spanY * 0.32) })
    }
    if (nose && lSh && rSh) {
      const shW = Math.max(0.06, Math.hypot(rSh.x - lSh.x, rSh.y - lSh.y))
      pts.push({ x: nose.x, y: Math.max(0.01, nose.y - shW * 0.52) })
    } else if (vzone && !nose && !lSh && !rSh) {
      // 骨格未検出でもVゾーンが取れていれば頭頂(tb.y1)〜Vゾーン下端で上半身を構成
      pts.push({ x: (vzone.x1 + vzone.x2) * 0.5, y: tb.y1 })
    }
    const b = boundingBoxOfPoints(pts, 0.12, 0.08)
    if (b) {
      const usedOnnxVzone = Boolean(vzone && (vzone.source === 'pose-onnx-vzone' || vzone.source === 'onnx-vzone'))
      return {
        ...applyDownwardPitchShift(b, 0.04),
        source: usedOnnxVzone ? 'onnx-pose-upper' : 'pose-upper',
        isFallback: false
      }
    }
    return { ...clampBox(tb.x1 + tw * 0.04, tb.y1, tb.x2 - tw * 0.04, tb.y1 + th * 0.68), source: 'box-upper-fallback', isFallback: true }
  }

  // 8. 全身 (body)
  if (lm) {
    const validAll = lm.filter(p => p && (p.visibility == null || p.visibility >= 0.25))
    const lb = boundingBoxOfPoints(validAll, 0.08, 0.06)
    if (lb) {
      return {
        ...clampBox(
          Math.min(tb.x1, lb.x1),
          Math.min(tb.y1, lb.y1),
          Math.max(tb.x2, lb.x2),
          Math.max(tb.y2, lb.y2)
        ),
        source: 'box-pose-body'
      }
    }
  }
  return { ...clampBox(tb.x1, tb.y1, tb.x2, tb.y2), source: 'box-body' }
}
