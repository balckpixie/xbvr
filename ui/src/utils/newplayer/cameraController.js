import * as THREE from 'three'
import { leftEyeBoxToViewSpec } from './projectionMapper'

/**
 * CameraController:
 * FrameRegion (左眼元映像座標) を Three.js PerspectiveCamera / OrbitControls の
 * 目標注視方向 (theta, phi) と FOV へ変換し、投影境界クランプ・平滑化・mediaTime 整合性を担保する。
 */
export class CameraController {
  constructor (options = {}) {
    this.minFov = options.minFov || 15
    this.maxFov = options.maxFov || 100
    this.baseFov = options.baseFov || 50
    this.minDist = options.minDist || 10
    this.maxDist = options.maxDist || 1200
    this.sphereRadius = options.sphereRadius || 1000
    this.dirSmooth = options.dirSmooth != null ? options.dirSmooth : 0.10
    this.fovSmooth = options.fovSmooth != null ? options.fovSmooth : 0.08
    this.distSmooth = options.distSmooth != null ? options.distSmooth : 0.08
    this.zoomTriggerRatio = options.zoomTriggerRatio != null ? options.zoomTriggerRatio : 0.08
    this.zoomSettleRatio = options.zoomSettleRatio != null ? options.zoomSettleRatio : 0.024
    this.posDeadbandDeg = options.posDeadbandDeg != null ? options.posDeadbandDeg : 2.5
    this.maxStaleSec = options.maxStaleSec || 0.85

    this.targetAngles = null
    this.stableAngles = null
    this.isAutoPanning = false
    this.targetFov = null
    this.targetDist = null
    this.stableBaseFov = null
    this.isAutoZooming = false
    this.clampedAtBoundary = false
    this.modeBoostUntil = 0
  }

  reset () {
    this.targetAngles = null
    this.stableAngles = null
    this.isAutoPanning = false
    this.targetFov = null
    this.targetDist = null
    this.stableBaseFov = null
    this.isAutoZooming = false
    this.clampedAtBoundary = false
    this.modeBoostUntil = 0
  }

  /**
   * 追従モード切替直後の一定時間、ズーム・移動スピード制限と不感帯を一時解放する。
   */
  triggerModeSwitchBoost (durationMs = 500) {
    this.stableBaseFov = null
    this.stableAngles = null
    this.isAutoZooming = false
    this.isAutoPanning = false
    this.modeBoostUntil = performance.now() + durationMs
  }

  /**
   * 目標 FrameRegion からカメラの目標角度・FOV を計算する。
   *
   * @param {{ x1: number, y1: number, x2: number, y2: number }} region
   * @param {number} regionMediaTime
   * @param {number} currentMediaTime
   * @param {THREE.PerspectiveCamera} camera
   * @param {object} controls - OrbitControls
   * @param {'180_sbs'|'fisheye190'} projectionMode
   * @param {number} targetFillRatio - 画面高さに対する対象領域の目標占有率 (例: 0.25..0.85)
   * @returns {boolean} 更新を受け入れたか
   */
  updateTarget (region, regionMediaTime, currentMediaTime, camera, controls, projectionMode = '180_sbs', targetFillRatio = 0.45, zoomScale = 1.0) {
    if (!region || !camera || !controls) return false

    // 時刻整合性チェック: 古すぎる解析結果でカメラを巻き戻さない
    if (Number.isFinite(regionMediaTime) && Number.isFinite(currentMediaTime)) {
      if (Math.abs(currentMediaTime - regionMediaTime) > this.maxStaleSec) {
        return false
      }
    }

    const spec = leftEyeBoxToViewSpec(region, projectionMode)
    const aspect = Math.max(0.5, camera.aspect || 1.777)
    const fill = Math.max(0.15, Math.min(2.0, targetFillRatio || 0.45))

    // 球面上の実際の被写体半角（VR180半球内にクランプ）
    // tan(spanV/2) による平面近似は全身・上半身など広角時に発散して縮小されすぎるため、
    // 球面座標 (R*sin(α), R*cos(α)) で厳密に距離・FOV を計算する。
    const halfVRad = (Math.min(164, Math.max(4, spec.spanV)) * 0.5 * Math.PI) / 180
    const halfHGuardRad = (Math.min(164, Math.max(4, (spec.spanH / aspect) * 0.65)) * 0.5 * Math.PI) / 180
    const rawHalfObjRad = Math.max(halfVRad, halfHGuardRad)
    const rawBaseAngleDeg = (rawHalfObjRad * 2 * 180) / Math.PI

    // 自動ズームのヒステリシス付き不感帯：
    // ・モード切替ブースト中は不感帯をスキップし、新モードの倍率へ素早く移行する
    // ・全身以外の部位モードで部位未検出フォールバック（isFallback）になった場合は、
    //   人物全体の高さでズームが暴れないよう、直前の実部位ズーム (stableBaseFov) を維持する
    const inModeBoost = performance.now() < (this.modeBoostUntil || 0)
    const trigger = Math.max(0, Number(this.zoomTriggerRatio) || 0)
    const settle = trigger * 0.3
    const holdZoomForFallback = Boolean(region.isFallback) && this.stableBaseFov != null
    if (!holdZoomForFallback) {
      if (this.stableBaseFov == null || trigger <= 0.001 || inModeBoost) {
        this.stableBaseFov = rawBaseAngleDeg
        this.isAutoZooming = false
      } else {
        const relDiff = Math.abs(rawBaseAngleDeg - this.stableBaseFov) / Math.max(10, this.stableBaseFov)
        if (!this.isAutoZooming && relDiff > trigger) {
          this.isAutoZooming = true
        }
        if (this.isAutoZooming) {
          this.stableBaseFov += (rawBaseAngleDeg - this.stableBaseFov) * 0.18
          const afterDiff = Math.abs(rawBaseAngleDeg - this.stableBaseFov) / Math.max(10, this.stableBaseFov)
          if (afterDiff <= settle) {
            this.isAutoZooming = false
          }
        }
      }
    }

    // ユーザーのホイールズーム倍率とモード初期占有率 (fill) を適用
    const safeZoom = Math.max(0.30, Math.min(4.0, Number(zoomScale) || 1.0))
    const effFill = fill * safeZoom
    const halfObjRad = (Math.min(164, Math.max(4, this.stableBaseFov)) * 0.5 * Math.PI) / 180

    // 歪みを抑えるため、まず低歪みの基準視野角 (baseFov) のままカメラ距離 (minDist〜maxDist) で調整し、
    // 距離範囲で収まらない場合のみ視野角 (minFov〜maxFov) を調整する
    const R = this.sphereRadius || 1000
    const yObj = R * Math.sin(halfObjRad)
    const zObj = R * Math.cos(halfObjRad)
    const baseFov = Math.max(this.minFov, Math.min(this.maxFov, this.baseFov || 50))
    const tanBase = Math.tan(((baseFov * 0.5) * Math.PI) / 180)
    const rawDist = (yObj / Math.max(1e-4, effFill * tanBase)) - zObj
    const minD = Math.max(10, this.minDist || 10)
    const maxD = Math.max(minD + 10, this.maxDist || 1200)
    const desiredDist = Math.max(minD, Math.min(maxD, rawDist))

    // 距離クランプ後の残差のみ FOV で補う
    const tanNeededFov = yObj / Math.max(1e-4, effFill * (zObj + desiredDist))
    const computedFov = (2 * Math.atan(tanNeededFov) * 180) / Math.PI
    const desiredFov = Math.max(this.minFov, Math.min(this.maxFov, computedFov))

    // OrbitControls のカメラ位置は球面中心から見て「注視方向の反対側」
    const camOffset = spec.centerDir.clone().negate().multiplyScalar(desiredDist)
    const sph = new THREE.Spherical().setFromVector3(camOffset)

    // 投影境界クランプ（VR180 背面・黒帯に入り込まない範囲）
    const reqEffectiveFov = Math.max(8, Math.min(110, (rawBaseAngleDeg / Math.max(0.35, effFill))))
    const halfFovRad = ((reqEffectiveFov * 0.5) * Math.PI) / 180
    const minPhi = Math.max(0.18, halfFovRad * 0.65)
    const maxPhi = Math.min(Math.PI - 0.18, Math.PI - halfFovRad * 0.65)
    const clampedPhi = Math.max(minPhi, Math.min(maxPhi, sph.phi))

    // 前面方向は -X → OrbitControls カメラ位置は +X (theta ≈ +PI/2)
    // 有効範囲: theta ∈ [0.12, PI - 0.12]
    let theta = sph.theta
    if (theta < 0) theta += Math.PI * 2
    const minTheta = Math.max(0.10, halfFovRad * 0.45)
    const maxTheta = Math.min(Math.PI - 0.10, Math.PI - halfFovRad * 0.45)
    const clampedTheta = Math.max(minTheta, Math.min(maxTheta, theta))

    this.clampedAtBoundary = (Math.abs(clampedPhi - sph.phi) > 0.02 || Math.abs(clampedTheta - theta) > 0.02)

    // 位置不感帯（ヒステリシス付き）：微小な検出矩形の左右・上下ブレではカメラを動かさない
    const posTriggerRad = (Math.max(0, Number(this.posDeadbandDeg) || 0) * Math.PI) / 180
    const posSettleRad = posTriggerRad * 0.3
    if (this.stableAngles == null || posTriggerRad <= 0.0005) {
      this.stableAngles = { theta: clampedTheta, phi: clampedPhi }
      this.isAutoPanning = false
    } else {
      let dT = clampedTheta - this.stableAngles.theta
      while (dT > Math.PI) dT -= Math.PI * 2
      while (dT < -Math.PI) dT += Math.PI * 2
      const dP = clampedPhi - this.stableAngles.phi
      const sinPhi = Math.max(0.2, Math.sin(this.stableAngles.phi))
      const angDiff = Math.hypot(dT * sinPhi, dP)
      if (!this.isAutoPanning && angDiff > posTriggerRad) {
        this.isAutoPanning = true
      }
      if (this.isAutoPanning) {
        this.stableAngles.theta += dT * 0.28
        this.stableAngles.phi += dP * 0.28
        let afterT = clampedTheta - this.stableAngles.theta
        while (afterT > Math.PI) afterT -= Math.PI * 2
        while (afterT < -Math.PI) afterT += Math.PI * 2
        const afterP = clampedPhi - this.stableAngles.phi
        const afterDiff = Math.hypot(afterT * sinPhi, afterP)
        if (afterDiff <= posSettleRad) {
          this.isAutoPanning = false
        }
      }
    }

    this.targetAngles = { theta: this.stableAngles.theta, phi: this.stableAngles.phi }
    this.targetDist = desiredDist
    this.targetFov = desiredFov
    return true
  }

  /**
   * 描画フレームごとにカメラ方向・距離・FOV を平滑化適用する。
   *
   * @param {THREE.PerspectiveCamera} camera
   * @param {object} controls
   * @param {number} dtSec
   * @returns {boolean} カメラが変化したか
   */
  applySmoothing (camera, controls, dtSec = 0.016, fastZoom = false) {
    if (!this.targetAngles || !camera || !controls) return false

    const inModeBoost = performance.now() < (this.modeBoostUntil || 0)
    const effDirSmooth = inModeBoost ? Math.max(this.dirSmooth, 0.01) : this.dirSmooth
    const effDistSmooth = inModeBoost ? Math.max(this.distSmooth, 0.22) : this.distSmooth
    const effFovSmooth = inModeBoost ? Math.max(this.fovSmooth, 0.22) : this.fovSmooth

    const frameScale = Math.min(2.5, Math.max(0.3, dtSec / 0.016))
    const dirAlpha = 1 - Math.pow(1 - effDirSmooth, frameScale)
    const distAlpha = fastZoom ? 0.45 : (1 - Math.pow(1 - effDistSmooth, frameScale))
    const fovAlpha = fastZoom ? 0.45 : (1 - Math.pow(1 - effFovSmooth, frameScale))

    const offset = camera.position.clone().sub(controls.target)
    const sph = new THREE.Spherical().setFromVector3(offset)

    // 最短角度差で補間
    let dTheta = this.targetAngles.theta - sph.theta
    while (dTheta > Math.PI) dTheta -= Math.PI * 2
    while (dTheta < -Math.PI) dTheta += Math.PI * 2
    const dPhi = this.targetAngles.phi - sph.phi

    let changed = false
    const targetRadius = this.targetDist != null ? this.targetDist : sph.radius
    const radiusChanged = Math.abs(sph.radius - targetRadius) > 0.5
    if (Math.abs(dTheta) > 0.0008 || Math.abs(dPhi) > 0.0008 || radiusChanged) {
      sph.theta += dTheta * dirAlpha
      sph.phi = Math.max(0.12, Math.min(Math.PI - 0.12, sph.phi + dPhi * dirAlpha))
      if (radiusChanged) {
        sph.radius += (targetRadius - sph.radius) * distAlpha
      }
      offset.setFromSpherical(sph)
      camera.position.copy(controls.target).add(offset)
      camera.lookAt(controls.target)
      changed = true
    }

    if (this.targetFov != null && Math.abs(this.targetFov - camera.fov) > 0.08) {
      camera.fov += (this.targetFov - camera.fov) * fovAlpha
      camera.updateProjectionMatrix()
      changed = true
    }

    return changed
  }
}
