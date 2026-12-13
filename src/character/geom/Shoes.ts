import * as THREE from 'three';
import type { CharacterId } from '../../../shared/protocol.ts';
import { mesh, ring, shell, toon, type V3 } from './Shapes.ts';

/**
 * Shaped footwear ported from projects/room: a curved last with a narrow heel,
 * wide ball and rounded toe. Theo wears suede Boston-style clogs over white socks,
 * Menthy wears chunky dark lace-up boots (from the road photos).
 */

const sections: V3[] = [
  [-0.155, 0, 0],
  [-0.145, 0.058, 0.055],
  [-0.112, 0.092, 0.14],
  [-0.055, 0.099, 0.175],
  [0.01, 0.103, 0.163],
  [0.08, 0.117, 0.12],
  [0.17, 0.128, 0.084],
  [0.245, 0.106, 0.061],
  [0.29, 0.057, 0.031],
  [0.305, 0, 0],
];

function last(z: number): [number, number] {
  let i = 0;
  while (i < sections.length - 2 && z > sections[i + 1][0]) i++;
  const a = sections[i];
  const b = sections[i + 1];
  const t = THREE.MathUtils.clamp((z - a[0]) / (b[0] - a[0]), 0, 1);
  const out: number[] = [];
  for (let k = 1; k < 3; k++) {
    const before = sections[Math.max(0, i - 1)];
    const after = sections[Math.min(sections.length - 1, i + 2)];
    const ma = ((b[k] - before[k]) / (b[0] - before[0])) * (b[0] - a[0]);
    const mb = ((after[k] - a[k]) / (after[0] - a[0])) * (b[0] - a[0]);
    out.push(
      Math.max(0, (2 * t ** 3 - 3 * t * t + 1) * a[k] + (t ** 3 - 2 * t * t + t) * ma + (-2 * t ** 3 + 3 * t * t) * b[k] + (t ** 3 - t * t) * mb),
    );
  }
  return [out[0], out[1]];
}

function surface(rows: number, sectors: number, point: (v: number, u: number) => V3, reverse = false, cap = false): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= sectors; i++) positions.push(...point(j / rows, i / sectors));
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < sectors; i++) {
      const a = j * (sectors + 1) + i;
      const b = a + sectors + 1;
      if (reverse) indices.push(a, b, a + 1, a + 1, b, b + 1);
      else indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  if (cap)
    for (const row of [0, rows]) {
      const start = row * (sectors + 1);
      const center = [0, 0, 0];
      for (let i = 0; i < sectors; i++) for (let k = 0; k < 3; k++) center[k] += positions[(start + i) * 3 + k] / sectors;
      const c = positions.length / 3;
      positions.push(center[0], center[1], center[2]);
      for (let i = 0; i < sectors; i++) {
        if (row === 0) indices.push(c, start + i + 1, start + i);
        else indices.push(c, start + i, start + i + 1);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

interface ShoeStyle {
  upper: string;
  panel: string;
  sole: string;
  trim: string;
  laces: string;
  boot: boolean;
  platform: boolean;
  clog: boolean;
}

const STYLES: Record<CharacterId, ShoeStyle> = {
  theo: { upper: '#7a5a40', panel: '#6a4c35', sole: '#e3cfaa', trim: '#5c4330', laces: '#c9c3b6', boot: false, platform: true, clog: true },
  menthy: { upper: '#2e2725', panel: '#3a3230', sole: '#161313', trim: '#5a504a', laces: '#b39a6c', boot: true, platform: true, clog: false },
};

export function buildShoe(character: CharacterId): THREE.Group {
  const style = STYLES[character];
  const root = new THREE.Group();
  root.name = 'shoe';
  const shoe = new THREE.Group();
  shoe.scale.set(0.5, 0.62, 0.6);
  shoe.position.z = 0.01;
  root.add(shoe);

  const soleHeight = style.platform ? 0.075 : style.boot ? 0.06 : 0.047;
  const add = (g: THREE.BufferGeometry, color: string, doubleSide = false): THREE.Mesh => mesh(g, toon(color, { doubleSide }), shoe);
  const seam = (pts: V3[], color: string, radius = 0.0035, closed = false): THREE.Mesh => {
    const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), closed);
    const m = add(new THREE.TubeGeometry(c, Math.max(10, pts.length), radius, 5, closed), color);
    m.userData.noOutline = true;
    return m;
  };

  const outline = new THREE.CatmullRomCurve3(
    (
      [
        [0, 0, 0.317],
        [0.083, 0, 0.287],
        [0.131, 0, 0.214],
        [0.136, 0, 0.13],
        [0.114, 0, 0.01],
        [0.102, 0, -0.1],
        [0.071, 0, -0.15],
        [0, 0, -0.168],
        [-0.071, 0, -0.15],
        [-0.102, 0, -0.1],
        [-0.114, 0, 0.01],
        [-0.136, 0, 0.13],
        [-0.131, 0, 0.214],
        [-0.083, 0, 0.287],
      ] as V3[]
    ).map((p) => new THREE.Vector3(...p)),
    true,
    'centripetal',
  );
  const solePoint = (v: number, u: number): V3 => {
    const p = outline.getPoint(u);
    const bevel = 1 - 0.045 * Math.pow(Math.abs(v * 2 - 1), 3);
    return [p.x * bevel * 1.04, 0.005 + v * soleHeight + 0.014 * Math.pow(Math.max(0, (p.z - 0.14) / 0.18), 2), p.z * bevel * 1.02];
  };
  add(surface(4, 36, solePoint, false, true), style.sole);
  if (style.clog) {
    // Dark rubber tread under the cork footbed.
    add(
      surface(2, 36, (v, u) => {
        const p = solePoint(0, u);
        return [p[0] * 1.005, p[1] + v * 0.02 - 0.004, p[2] * 1.005];
      }, false, true),
      '#3b2c22',
    );
  }
  seam(Array.from({ length: 80 }, (_, i) => solePoint(0.82, i / 80)), style.trim, 0.003, true);

  const spring = (z: number): number => 0.012 * Math.pow(Math.max(0, (z - 0.14) / 0.17), 2);
  const topPoint = (z: number, fraction: number, lift = 0): V3 => {
    const [w, h] = last(z);
    return [w * fraction, soleHeight + spring(z) + h * Math.pow(Math.max(0, 1 - fraction * fraction), 0.36) + lift, z];
  };
  const zStart = style.clog ? -0.07 : -0.155;
  add(
    surface(
      28,
      20,
      (v, u) => {
        const z = THREE.MathUtils.lerp(zStart, 0.305, v);
        const [w, h] = last(z);
        const a = u * Math.PI * 2;
        const c = Math.cos(a);
        return [Math.sin(a) * w * 1.01, soleHeight + spring(z) + (c >= 0 ? h * Math.pow(c, 0.72) : c * 0.006), z];
      },
      true,
    ),
    style.upper,
    style.clog,
  );

  if (style.clog) {
    // Rounded collar edge around the open back and a buckle strap.
    seam(
      Array.from({ length: 41 }, (_, i) => {
        const f = -1 + (i / 40) * 2;
        return topPoint(zStart + 0.004, f * 0.98, 0.002);
      }),
      style.panel,
      0.012,
    );
    seam(
      Array.from({ length: 21 }, (_, i) => topPoint(0.03, -0.95 + (i / 20) * 1.9, 0.01)),
      style.panel,
      0.016,
    );
    const buckle = mesh(new THREE.TorusGeometry(0.03, 0.008, 5, 4), toon('#c9c4b8'), shoe);
    const bp = topPoint(0.03, 0.82, 0.02);
    buckle.position.set(bp[0] + 0.02, bp[1] - 0.04, bp[2]);
    buckle.rotation.set(0, Math.PI / 2, Math.PI / 4);
    // Stitched toe seam.
    seam(Array.from({ length: 22 }, (_, i) => topPoint(0.2 - 0.03 * (1 - ((i / 21) * 2 - 1) ** 2), -0.9 + (i / 21) * 1.8, 0.004)), style.trim, 0.003);
  } else if (style.boot) {
    const shaftHeight = 0.34;
    const shaft = surface(7, 24, (v, u) => {
      const a = u * Math.PI * 2;
      const w = 0.116 - 0.012 * Math.sin(v * Math.PI * 0.6);
      const d = 0.128 - 0.022 * v;
      return [Math.sin(a) * w, 0.11 + v * (shaftHeight - 0.11), -0.016 + Math.cos(a) * d];
    });
    add(shaft, style.upper);
    seam(
      Array.from({ length: 48 }, (_, i) => {
        const a = (i / 48) * Math.PI * 2;
        return [Math.sin(a) * 0.106, shaftHeight, -0.016 + Math.cos(a) * 0.109] as V3;
      }),
      style.trim,
      0.008,
      true,
    );
    // Tongue + laces up the front.
    for (let i = 0; i < 4; i++) {
      const z = 0.1 + i * 0.028;
      seam([topPoint(z, -0.4, 0.007), topPoint(z + 0.01, 0, 0.009), topPoint(z, 0.4, 0.007)], style.laces, 0.005);
      seam([topPoint(z, -0.4, 0.007), topPoint(z - 0.01, 0, 0.009), topPoint(z, 0.4, 0.007)], style.laces, 0.004);
    }
    for (let i = 0; i < 6; i++) {
      const y = 0.155 + i * 0.03;
      const z = 0.105 - i * 0.003;
      seam([[-0.05, y, z], [0, y + 0.012, z + 0.01], [0.05, y, z]], style.laces, 0.005);
      seam([[-0.05, y, z], [0, y - 0.01, z + 0.01], [0.05, y, z]], style.laces, 0.004);
    }
    seam([[0, shaftHeight - 0.04, -0.125], [0, shaftHeight + 0.02, -0.125], [0, shaftHeight + 0.024, -0.11]], style.trim, 0.01);
    // Lug sole ridges.
    for (const v of [0.25, 0.6]) seam(Array.from({ length: 60 }, (_, i) => solePoint(v, i / 60)), '#0c0a0a', 0.005, true);
  }
  return root;
}

/** White ribbed crew sock sitting on the shin above the clog. */
export function buildSock(parent: THREE.Object3D, radius: number): void {
  const sock = shell(parent, '#f6f3ec', [
    [-0.042, radius * 1.07],
    [0.052, radius * 1.105],
    [0.074, radius * 1.14],
    [0.14, radius * 1.18],
    [0.17, radius * 1.24],
  ], { zScale: 1, folds: 16, foldDepth: 0.001, foldFade: 0, segments: 32 });
  sock.name = 'sock';
  ring(parent, '#e9e5dc', radius * 1.24, 0.17, 1, 0.008);
}
