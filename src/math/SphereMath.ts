import * as THREE from 'three';

export const PLANET_RADIUS = 32;

const _q = new THREE.Quaternion();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _m = new THREE.Matrix4();

/**
 * Rotates a tangent vector cleanly from oldUp onto newUp without pole gimbal lock.
 */
export function parallelTransport(
  oldUp: THREE.Vector3,
  newUp: THREE.Vector3,
  vec: THREE.Vector3,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  _v1.copy(oldUp).normalize();
  _v2.copy(newUp).normalize();
  _q.setFromUnitVectors(_v1, _v2);
  return target.copy(vec).applyQuaternion(_q);
}

/**
 * Builds an orthonormal tangent basis on the planet surface where +Y = up.
 */
export function buildSurfaceBasis(
  up: THREE.Vector3,
  hintForward?: THREE.Vector3,
): {
  up: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  quaternion: THREE.Quaternion;
} {
  const u = up.clone().normalize();
  let fwd = hintForward ? hintForward.clone() : new THREE.Vector3(0, 0, 1);

  // Project hintForward onto the tangent plane perpendicular to u
  fwd.addScaledVector(u, -fwd.dot(u));
  if (fwd.lengthSq() < 1e-6) {
    // Fallback tangent if hintForward was parallel to u
    const fallback = Math.abs(u.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    fwd.crossVectors(fallback, u);
  }
  fwd.normalize();

  // Right-handed basis: X = right = up x forward, Y = up, Z = forward
  const right = new THREE.Vector3().crossVectors(u, fwd).normalize();
  fwd = new THREE.Vector3().crossVectors(right, u).normalize();

  _m.makeBasis(right, u, fwd);
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(_m);

  return { up: u, forward: fwd, right, quaternion };
}

/**
 * Converts latitude & longitude (degrees) into a unit direction vector.
 * lat = 0, lon = 0 -> +Z (Neon Yokocho)
 * lat = 0, lon = 90 -> +X (Torii Shrine)
 * lat = 0, lon = 180 -> -Z (Sakura Canal)
 * lat = 90 -> +Y (Mt. Fuji Onsen Peak)
 */
export function latLonToDir(latDeg: number, lonDeg: number, target = new THREE.Vector3()): THREE.Vector3 {
  const lat = THREE.MathUtils.degToRad(latDeg);
  const lon = THREE.MathUtils.degToRad(lonDeg);
  const cosLat = Math.cos(lat);
  return target.set(
    cosLat * Math.sin(lon),
    Math.sin(lat),
    cosLat * Math.cos(lon),
  ).normalize();
}

/**
 * Aligns an object upright on the planet at unit direction `dir` and surface `radius`,
 * rotated around its local surface normal by `yawRad`.
 */
export function alignObjectOnPlanet(
  obj: THREE.Object3D,
  dir: THREE.Vector3,
  radius: number,
  yawRad = 0,
): void {
  const up = dir.clone().normalize();
  const north = new THREE.Vector3(0, 1, 0);
  const basis = buildSurfaceBasis(up, Math.abs(up.dot(north)) > 0.96 ? new THREE.Vector3(0, 0, 1) : north);

  obj.position.copy(up).multiplyScalar(radius);
  obj.quaternion.copy(basis.quaternion);
  if (yawRad !== 0) {
    obj.rotateY(yawRad);
  }
}

/**
 * Arc-length distance along a sphere of given radius.
 */
export function geodesicDistance(
  dirA: THREE.Vector3,
  dirB: THREE.Vector3,
  radius = PLANET_RADIUS,
): number {
  const dot = THREE.MathUtils.clamp(dirA.dot(dirB), -1, 1);
  return Math.acos(dot) * radius;
}
