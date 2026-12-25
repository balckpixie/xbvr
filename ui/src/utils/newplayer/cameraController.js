import * as THREE from 'three'
import { leftEyeBoxToViewSpec } from './projectionMapper'

/**
 * CameraController:
 * FrameRegion (左眼元映像座標) を Three.js PerspectiveCamera / OrbitControls の
 * 目標注視方向 (theta, phi) と FOV へ変換し、投影境界クランプ・平滑化・mediaTime 整合性を担保する。
 */
export class CameraController {
  constructor (options = {}) {
    this.minFov = options.minFov || 24
    this.maxFov = options.maxFov || 105
    this.dirSmooth = options.dirSmooth || 0.14
    this.fovSmooth = options.fovSmooth || 0.10
    this.maxStaleSec = options.maxStaleSec || 0.85

    this.targetAngles = null
    this.targetFov = null
    this.clampedAtBoundary = false
  }

  reset () {
    this.targetAngles = null
    this.targetFov = null
    this.clampedAtBoundary = false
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
    const fill = Math.max(0.15, Math.min(0.95, targetFillRatio || 0.45))

    // 垂直・水平それぞれの必要 FOV から大きい方を採用し、ユーザー光学ズーム倍率を適用
    const reqFovV = spec.spanV / fill
    const reqFovH = spec.spanH / (fill * aspect)
    const safeZoom = Math.max(0.35, Math.min(2.5, Number(zoomScale) || 1.0))
    const desiredFov = Math.max(this.minFov, Math.min(this.maxFov, Math.max(reqFovV, reqFovH) / safeZoom))

    // OrbitControls のカメラ位置は球面中心から見て「注視方向の反対側」
    const orbitRadius = Math.max(10, camera.position.distanceTo(controls.target))
    const camOffset = spec.centerDir.clone().negate().multiplyScalar(orbitRadius)
    const sph = new THREE.Spherical().setFromVector3(camOffset)

    // 投影境界クランプ（VR180 背面・黒帯に入り込まない範囲）
    const halfFovRad = ((desiredFov * 0.5) * Math.PI) / 180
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
    this.targetAngles = { theta: clampedTheta, phi: clampedPhi }
    this.targetFov = desiredFov
    return true
  }

  /**
   * 描画フレームごとにカメラ方向・FOV を平滑化適用する。
   *
   * @param {THREE.PerspectiveCamera} camera
   * @param {object} controls
   * @param {number} dtSec
   * @returns {boolean} カメラが変化したか
   */
  applySmoothing (camera, controls, dtSec = 0.016) {
    if (!this.targetAngles || !camera || !controls) return false

    const frameScale = Math.min(2.5, Math.max(0.3, dtSec / 0.016))
    const dirAlpha = 1 - Math.pow(1 - this.dirSmooth, frameScale)
    const fovAlpha = 1 - Math.pow(1 - this.fovSmooth, frameScale)

    const offset = camera.position.clone().sub(controls.target)
    const sph = new THREE.Spherical().setFromVector3(offset)

    // 最短角度差で補間
    let dTheta = this.targetAngles.theta - sph.theta
    while (dTheta > Math.PI) dTheta -= Math.PI * 2
    while (dTheta < -Math.PI) dTheta += Math.PI * 2
    const dPhi = this.targetAngles.phi - sph.phi

    let changed = false
    const targetRadius = 100
    const radiusChanged = Math.abs(sph.radius - targetRadius) > 0.5
    if (Math.abs(dTheta) > 0.0008 || Math.abs(dPhi) > 0.0008 || radiusChanged) {
      sph.theta += dTheta * dirAlpha
      sph.phi = Math.max(0.12, Math.min(Math.PI - 0.12, sph.phi + dPhi * dirAlpha))
      if (radiusChanged) {
        sph.radius += (targetRadius - sph.radius) * dirAlpha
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
