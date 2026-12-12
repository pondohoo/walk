import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CharacterId } from '../../../shared/protocol.ts';
import { headSurface } from './Head.ts';
import { gridGeometry, mesh, shade, smoothstep, sweepGeometry, toon, type V3 } from './Shapes.ts';

/** Point on the scalp. theta from crown (0) downward, az 0 = front, +az toward +x. */
export function scalp(theta: number, az: number, k = 1, out = new THREE.Vector3()): THREE.Vector3 {
  const d = new THREE.Vector3(Math.sin(theta) * Math.sin(az), Math.cos(theta), Math.sin(theta) * Math.cos(az));
  return headSurface(d, out).multiplyScalar(k);
}

function hairlineTheta(az: number, front: number, side: number, back: number): number {
  const a = Math.abs(az);
  if (a < Math.PI / 2) return THREE.MathUtils.lerp(front, side, Math.pow(a / (Math.PI / 2), 1.6));
  return THREE.MathUtils.lerp(side, back, (a - Math.PI / 2) / (Math.PI / 2));
}

function capGeometry(k: number, front: number, side: number, back: number, colorAt?: (theta: number, maxT: number) => THREE.Color): THREE.BufferGeometry {
  const g = gridGeometry(14, 64, (u, v) => {
    const az = -Math.PI + u * Math.PI * 2;
    const theta = v * hairlineTheta(az, front, side, back);
    return scalp(Math.max(0.0001, theta), az, k).toArray() as V3;
  }, true);
  if (colorAt) {
    const colors: number[] = [];
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      const az = -Math.PI + uv.getX(i) * Math.PI * 2;
      const maxT = hairlineTheta(az, front, side, back);
      const c = colorAt(uv.getY(i) * maxT, maxT);
      colors.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  return g;
}

/* ---------------------------------------------------------------- Theo: curls */

const curlTemplates: THREE.BufferGeometry[] = [];
function curlGeometry(variant: number): THREE.BufferGeometry {
  if (curlTemplates[variant]) return curlTemplates[variant];
  const sweepArc = [1.55, 1.75, 1.95][variant] * Math.PI;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const ang = -0.9 + t * sweepArc;
    const rad = 0.95 - t * 0.32;
    pts.push(new THREE.Vector3(Math.cos(ang) * rad, Math.sin(ang) * rad * 0.86, 0.12 + Math.sin(t * Math.PI) * 0.32));
  }
  const path = new THREE.CatmullRomCurve3(pts);
  const g = sweepGeometry(
    path,
    (t) => (0.56 + 0.16 * Math.sin(t * Math.PI)) * Math.min(1, (1 - t) * 4.5 + 0.12) * Math.min(1, t * 8 + 0.55),
    { rows: 22, sides: 9, flatten: 0.9, up: new THREE.Vector3(0, 0, 1) },
  );
  g.userData.shared = true;
  curlTemplates[variant] = g;
  return g;
}

const clumpTemplates: THREE.BufferGeometry[] = [];
function clumpGeometry(variant: number): THREE.BufferGeometry {
  if (clumpTemplates[variant]) return clumpTemplates[variant];
  const g = new THREE.SphereGeometry(1, 20, 14);
  g.deleteAttribute('uv');
  const merged = mergeVertices(g, 1e-4);
  const p = merged.attributes.position;
  const v = new THREE.Vector3();
  const lobes = 3 + variant;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const phi = Math.atan2(v.y, v.x);
    const bump = 1 + 0.035 * Math.sin(phi * lobes + variant) * Math.sqrt(Math.max(0, 1 - v.z * v.z));
    v.multiplyScalar(bump);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  merged.deleteAttribute('normal');
  merged.computeVertexNormals();
  merged.userData.shared = true;
  clumpTemplates[variant] = merged;
  return merged;
}

function buildTheoHair(root: THREE.Group): void {
  const tones = ['#c39257', '#dcb06f', '#e9c88d', '#cfa062', '#b98a4e', '#f0d49f'];
  const front = 0.36 * Math.PI;
  const side = 0.5 * Math.PI;
  const back = 0.86 * Math.PI;
  const cap = mesh(capGeometry(1.035, front + 0.06, side, back), toon('#a97d4b'), root);
  cap.name = 'hair-cap';
  cap.userData.crown = false;

  let index = 0;
  const addCurl = (theta: number, az: number, k: number, r: number, crown: boolean): void => {
    const n = scalp(theta, az, 1).normalize();
    n.y += 0.12;
    n.normalize();
    // A puffy curl clump, sunk into the cap so the silhouette reads as a curly cloud.
    const lock = new THREE.Group();
    lock.position.copy(scalp(theta, az, k));
    lock.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    lock.rotateZ(Math.sin(index * 2.31) * Math.PI);
    lock.userData.crown = crown;
    root.add(lock);
    const tone = tones[index % tones.length];
    const blob = mesh(clumpGeometry(index % 3), toon(tone), lock);
    blob.scale.set(r, r * 0.92, r * 0.62);
    blob.name = 'curl';
    // Spiral accent drawn on the clump (no ink, so the hair stays clean).
    const accent = mesh(curlGeometry(index % 3), toon(shade(tone, index % 2 ? 1.16 : 0.8)), lock);
    accent.scale.set(r * 0.66, r * 0.66, r * 0.55);
    accent.position.z = r * 0.5;
    accent.userData.noOutline = true;
    index++;
  };

  const rings: [number, number, number][] = [
    // theta, count, scale-out
    [0.0, 1, 1.1],
    [0.3, 7, 1.1],
    [0.58, 12, 1.09],
    [0.86, 16, 1.08],
    [1.12, 18, 1.07],
    [1.38, 19, 1.05],
    [1.62, 18, 1.03],
    [1.86, 16, 1.02],
    [2.1, 13, 1.0],
    [2.32, 10, 0.98],
    [2.52, 8, 0.96],
  ];
  rings.forEach(([theta, count, k], ri) => {
    for (let i = 0; i < count; i++) {
      const az = THREE.MathUtils.euclideanModulo((i / count) * Math.PI * 2 + ri * 0.41, Math.PI * 2) - Math.PI;
      const limit = hairlineTheta(az, front, side, back);
      const frontal = Math.abs(az) < 2.1 ? 0.22 : 0.04;
      if (theta > limit - frontal) continue;
      const jitter = Math.sin(i * 3.7 + ri) * 0.05;
      addCurl(theta + jitter, az, k, 0.076 + (Math.sin(i * 1.9 + ri * 2.2) + 1) * 0.01, theta < 0.95);
    }
  });
  // Curly fringe tumbling onto the forehead.
  for (let i = 0; i < 6; i++) {
    const az = -0.9 + (i / 5) * 1.8;
    const limit = hairlineTheta(az, front, side, back);
    addCurl(limit - 0.05 + Math.sin(i * 2.7) * 0.03, az, 1.04, 0.062 + (i % 3) * 0.008, false);
  }

  // Silver hoop in the left ear.
  const hoop = mesh(new THREE.TorusGeometry(0.03, 0.0065, 6, 16), toon('#dfe5ea'), root, [-0.306, -0.108, 0.006]);
  hoop.rotation.y = Math.PI / 2;
}

/* ---------------------------------------------------------- Menthy: balayage */

const ROOT = new THREE.Color('#3a2a23');
const MID = new THREE.Color('#7c5a3f');

function balayage(t: number, tip: THREE.Color, start = 0.16): THREE.Color {
  const c = ROOT.clone();
  const a = smoothstep(t, start, start + 0.18);
  c.lerp(MID, a);
  c.lerp(tip, smoothstep(t, start + 0.12, start + 0.48));
  return c;
}

function buildMenthyHair(root: THREE.Group, back: THREE.Group): void {
  const front = 0.375 * Math.PI;
  const side = 0.6 * Math.PI;
  const backT = 0.88 * Math.PI;
  const vc = toon('#ffffff', { vertexColors: true });
  const cap = mesh(
    capGeometry(1.03, front, side, backT, (theta, maxT) => {
      const c = ROOT.clone();
      return c.lerp(MID, smoothstep(theta / maxT, 0.7, 1.0) * 0.5);
    }),
    vc,
    root,
  );
  cap.name = 'hair-cap';

  const tips = ['#ecd3a0', '#dfc08a', '#f2dcae', '#d6b37b'].map((h) => new THREE.Color(h));
  let index = 0;
  const lock = (parent: THREE.Group, pts: THREE.Vector3[], width: number, outward: THREE.Vector3, start = 0.16): void => {
    const path = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const tip = tips[index % tips.length];
    const g = sweepGeometry(
      path,
      (t) => width * (0.75 + 0.35 * Math.sin(Math.min(1, t * 1.4) * Math.PI * 0.5)) * Math.max(0.3, 1 - Math.pow(t, 3) * 0.7),
      { rows: 24, sides: 8, flatten: 0.38, up: outward, colorAt: (t) => balayage(t, tip, start) },
    );
    const m = mesh(g, vc, parent);
    m.name = 'hair-lock';
    index++;
  };

  for (const s of [-1, 1]) {
    // Top layer: from the centre part, over the crown and temples, down the sides.
    for (let j = 0; j < 9; j++) {
      const azF = s * (0.8 + j * 0.16);
      const partTheta = 0.98 - j * 0.11;
      const out = new THREE.Vector3(Math.sin(azF), 0.1, Math.cos(azF)).normalize();
      const p0 = scalp(partTheta, s * 0.03, 1.035);
      const p1 = scalp(1.0, azF * 0.82, 1.06);
      const p2 = scalp(1.55, azF, 1.085);
      const p3 = scalp(1.95, azF * 1.04, 1.1);
      const frontLock = j <= 1;
      const hang = frontLock
        ? [new THREE.Vector3(s * (0.255 - j * 0.01), -0.4, 0.15 - j * 0.03), new THREE.Vector3(s * (0.23 - j * 0.01), -0.7, 0.165 - j * 0.035)]
        : [new THREE.Vector3(p3.x * 0.86, -0.42, Math.min(-0.15, p3.z - 0.04)), new THREE.Vector3(p3.x * 0.8, -0.78, -0.19)];
      if (frontLock) p3.z += 0.02;
      lock(frontLock ? root : back, [p0, p1, p2, p3, ...hang], 0.064, out, frontLock ? 0.2 : 0.17);
    }
    // Face-framing pieces (lighter, a little shorter) from the part.
    const out = new THREE.Vector3(s * 0.5, 0, 1).normalize();
    lock(
      root,
      [scalp(0.95, s * 0.06, 1.04), scalp(1.18, s * 0.62, 1.07), scalp(1.58, s * 0.95, 1.08), new THREE.Vector3(s * 0.285, -0.2, 0.12), new THREE.Vector3(s * 0.26, -0.52, 0.14)],
      0.056,
      out,
      0.12,
    );
  }
  // Back curtain filling the rear, swaying as one sheet.
  for (let i = 0; i < 12; i++) {
    const az = Math.PI - 1.15 + (i / 11) * 2.3;
    const out = new THREE.Vector3(Math.sin(az), 0, Math.cos(az)).normalize();
    const p0 = scalp(0.38 + (i % 2) * 0.12, az, 1.03);
    const p1 = scalp(1.3, az, 1.065);
    const p2 = scalp(2.05, az, 1.09);
    const p3 = new THREE.Vector3(p2.x * 0.95, -0.44, Math.min(-0.17, p2.z));
    const p4 = new THREE.Vector3(p2.x * 0.9, -0.82 - Math.sin(i * 1.7) * 0.04, -0.19);
    lock(back, [p0, p1, p2, p3, p4], 0.07, out, 0.18);
  }

  // Small silver hoops.
  const silver = toon('#e3e9ee');
  for (const s of [-1, 1]) {
    const hoop = mesh(new THREE.TorusGeometry(0.026, 0.005, 6, 16), silver, root, [s * 0.302, -0.13, 0.03]);
    hoop.rotation.y = Math.PI / 2;
  }
}

/** Builds hair into `root` (head-centred). Back-hair locks go into `back` for sway. */
export function buildHair(character: CharacterId, root: THREE.Group, back: THREE.Group): void {
  if (character === 'theo') buildTheoHair(root);
  else buildMenthyHair(root, back);
}
