import * as THREE from 'three'

const SPHERE_RADIUS = 1000
const FISHEYE_HALF_FOV_RAD = ((190 * Math.PI) / 180) * 0.5

/**
 * 左眼元映像の正規化座標 (x: 0..1 左→右, y: 0..1 上→下) を
 * Three.js ワールド空間の単位視線方向ベクトルへ変換する。
 *
 * @param {number} x - 左眼画像 X (0..1)
 * @param {number} y - 左眼画像 Y (0..1)
 * @param {'180_sbs'|'fisheye190'} projectionMode
 * @returns {THREE.Vector3}
 */
export function leftEyeImageToDirection (x, y, projectionMode = '180_sbs') {
  const cx = Math.max(0.001, Math.min(0.999, x))
  const cy = Math.max(0.001, Math.min(0.999, y))

  if (projectionMode === 'fisheye190') {
    const eyeU = cx
    const eyeV = 1 - cy
    const rx = (eyeU - 0.5) * 2
    const ry = (eyeV - 0.5) * 2
    const rho = Math.min(1.0, Math.hypot(rx, ry))
    const theta = rho * FISHEYE_HALF_FOV_RAD
    const sinTheta = Math.sin(theta)
    const cosTheta = Math.cos(theta)
    const nx = rho > 1e-6 ? rx / rho : 0
    const ny = rho > 1e-6 ? ry / rho : 0
    return new THREE.Vector3(
      -cosTheta,
      sinTheta * ny,
      -sinTheta * nx
    ).normalize()
  }

  // 180_sbs: frontMesh = SphereGeometry(1000, 64, 48, PI/2, PI).scale(-1, 1, 1)
  const sinU = Math.sin(cx * Math.PI)
  const cosU = Math.cos(cx * Math.PI)
  const sinV = Math.sin(cy * Math.PI)
  const cosV = Math.cos(cy * Math.PI)
  return new THREE.Vector3(
    -sinU * sinV,
    cosV,
    cosU * sinV
  ).normalize()
}

/**
 * 左眼元映像の正規化座標 (x, y) を半径 SPHERE_RADIUS の球面 3D 点へ変換する。
 *
 * @param {number} x
 * @param {number} y
 * @param {'180_sbs'|'fisheye190'} projectionMode
 * @returns {THREE.Vector3}
 */
export function leftEyeImageToSpherePoint (x, y, projectionMode = '180_sbs') {
  return leftEyeImageToDirection(x, y, projectionMode).multiplyScalar(SPHERE_RADIUS)
}

/**
 * Three.js の単位視線方向ベクトルを左眼元映像の正規化座標 (x: 0..1, y: 0..1) へ逆変換する。
 *
 * @param {THREE.Vector3} dir
 * @param {'180_sbs'|'fisheye190'} projectionMode
 * @returns {{ x: number, y: number, inBounds: boolean }}
 */
export function directionToLeftEyeImage (dir, projectionMode = '180_sbs') {
  const d = dir.clone().normalize()
  if (projectionMode === 'fisheye190') {
    const theta = Math.acos(Math.max(-1, Math.min(1, -d.x)))
    const rho = theta / FISHEYE_HALF_FOV_RAD
    const len2d = Math.hypot(-d.z, d.y)
    const nx = len2d > 1e-6 ? (-d.z / len2d) : 0
    const ny = len2d > 1e-6 ? (d.y / len2d) : 0
    const eyeU = 0.5 + 0.5 * Math.min(1.0, rho) * nx
    const eyeV = 0.5 + 0.5 * Math.min(1.0, rho) * ny
    return {
      x: Math.max(0, Math.min(1, eyeU)),
      y: Math.max(0, Math.min(1, 1 - eyeV)),
      inBounds: rho <= 1.0
    }
  }

  // 180_sbs
  const inFront = d.x <= 0.02
  const cy = Math.acos(Math.max(-1, Math.min(1, d.y))) / Math.PI
  const az = Math.atan2(Math.max(0, -d.x), d.z) // 0..PI (z=+1 -> 0, x=-1 -> PI/2, z=-1 -> PI)
  const cx = az / Math.PI
  return {
    x: Math.max(0, Math.min(1, cx)),
    y: Math.max(0, Math.min(1, cy)),
    inBounds: inFront
  }
}

/**
 * 投影メッシュの UV (左眼は u ∈ [0, 0.5], v ∈ [0, 1]) を左眼元映像座標 (0..1, 0..1) へ変換する。
 *
 * @param {THREE.Vector2} uv
 * @returns {{ x: number, y: number }}
 */
export function meshUvToLeftEyeImage (uv) {
  return {
    x: Math.max(0, Math.min(1, uv.x * 2)),
    y: Math.max(0, Math.min(1, 1 - uv.y))
  }
}

/**
 * クリック位置 (NDC: -1..1) から Raycaster で投影メッシュ交点を求め、左眼元映像座標と 3D 方向を返す。
 *
 * @param {number} ndcX
 * @param {number} ndcY
 * @param {THREE.Camera} camera
 * @param {THREE.Object3D} frontMesh
 * @param {'180_sbs'|'fisheye190'} projectionMode
 * @returns {{ x: number, y: number, direction: THREE.Vector3 } | null}
 */
export function raycastClickToLeftEyeImage (ndcX, ndcY, camera, frontMesh, projectionMode = '180_sbs') {
  if (!camera || !frontMesh) return null
  const raycaster = new THREE.Raycaster()
  raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera)
  const hits = raycaster.intersectObject(frontMesh, false)
  if (!hits || hits.length === 0) return null
  const hit = hits[0]
  const direction = hit.point.clone().normalize()
  if (hit.uv) {
    const pt = meshUvToLeftEyeImage(hit.uv)
    return { x: pt.x, y: pt.y, direction }
  }
  const pt = directionToLeftEyeImage(direction, projectionMode)
  return { x: pt.x, y: pt.y, direction }
}

/**
 * 左眼元映像の矩形領域を、視線方向と必要 FOV (水平・垂直) へ変換する。
 *
 * @param {{ x1: number, y1: number, x2: number, y2: number }} box
 * @param {'180_sbs'|'fisheye190'} projectionMode
 * @returns {{ centerDir: THREE.Vector3, spanH: number, spanV: number }}
 */
export function leftEyeBoxToViewSpec (box, projectionMode = '180_sbs') {
  const cx = (box.x1 + box.x2) * 0.5
  const cy = (box.y1 + box.y2) * 0.5
  const centerDir = leftEyeImageToDirection(cx, cy, projectionMode)

  const samplePts = [
    leftEyeImageToDirection(box.x1, cy, projectionMode),
    leftEyeImageToDirection(box.x2, cy, projectionMode),
    leftEyeImageToDirection(cx, box.y1, projectionMode),
    leftEyeImageToDirection(cx, box.y2, projectionMode),
    leftEyeImageToDirection(box.x1, box.y1, projectionMode),
    leftEyeImageToDirection(box.x2, box.y2, projectionMode)
  ]

  // centerDir を基準としたカメラローカル基底 (right, up) で水平・垂直角を算出
  const worldUp = new THREE.Vector3(0, 1, 0)
  let right = new THREE.Vector3().crossVectors(centerDir, worldUp)
  if (right.lengthSq() < 1e-6) {
    right = new THREE.Vector3(0, 0, -1)
  } else {
    right.normalize()
  }
  const up = new THREE.Vector3().crossVectors(right, centerDir).normalize()

  let maxH = 0
  let maxV = 0
  for (let i = 0; i < samplePts.length; i++) {
    const d = samplePts[i]
    const fwd = Math.max(0.05, d.dot(centerDir))
    const hAngle = Math.abs(Math.atan2(d.dot(right), fwd))
    const vAngle = Math.abs(Math.atan2(d.dot(up), fwd))
    if (hAngle > maxH) maxH = hAngle
    if (vAngle > maxV) maxV = vAngle
  }

  return {
    centerDir,
    spanH: (maxH * 2 * 180) / Math.PI,
    spanV: (maxV * 2 * 180) / Math.PI
  }
}

/**
 * 2つの 3D 方向ベクトル間の角度差 (度) を返す。
 *
 * @param {THREE.Vector3|{x:number,y:number,z:number}} a
 * @param {THREE.Vector3|{x:number,y:number,z:number}} b
 * @returns {number}
 */
export function directionAngleDeg (a, b) {
  if (!a || !b) return 180
  const la = Math.hypot(a.x, a.y, a.z) || 1
  const lb = Math.hypot(b.x, b.y, b.z) || 1
  const dot = (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb)
  return (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI
}
