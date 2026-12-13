import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Anatomy } from './Head.ts';
import {
  ellipsoid,
  extruded,
  gridGeometry,
  luminance,
  mesh,
  ring,
  roundedRectShape,
  shade,
  shell,
  shellGeometry,
  toon,
  tube,
  type ShellOptions,
  type V3,
} from './Shapes.ts';

/** Where garments attach. Index 0 is the character's right side (−x), 1 is +x. */
export interface OutfitMounts {
  a: Anatomy;
  torso: THREE.Group;
  pelvis: THREE.Group;
  upperArm: [THREE.Group, THREE.Group];
  forearm: [THREE.Group, THREE.Group];
  thigh: [THREE.Group, THREE.Group];
  shin: [THREE.Group, THREE.Group];
  hat: THREE.Group;
}

export interface SkirtDeform {
  mesh: THREE.Mesh;
  base: Float32Array;
  pivotY: number;
}

export interface PantsResult {
  skirt: SkirtDeform | null;
  /** Hides shins/feet skin when long pants cover them (for perf, optional). */
  long: boolean;
}

const sideOf = (i: number): number => (i === 0 ? -1 : 1);

/* ------------------------------------------------------------------ helpers */

/** Torso skin radius at height y (spine space). */
export function bodyR(a: Anatomy, y: number): number {
  const p = a.torso;
  if (y <= p[0][0]) return p[0][1];
  for (let i = 0; i < p.length - 1; i++) {
    if (y <= p[i + 1][0]) {
      const t = (y - p[i][0]) / (p[i + 1][0] - p[i][0]);
      return THREE.MathUtils.lerp(p[i][1], p[i + 1][1], t);
    }
  }
  return p[p.length - 1][1];
}

function resample(profile: [number, number][], n: number): [number, number][] {
  const out: [number, number][] = [];
  const curve = new THREE.SplineCurve(profile.map(([y, r]) => new THREE.Vector2(y, r)));
  for (let i = 0; i <= n; i++) {
    const p = curve.getPoint(i / n);
    out.push([p.x, p.y]);
  }
  return out;
}

interface TorsoFit {
  bottom: number;
  ease: number;
  /** Minimum radius for boxy cuts. */
  box?: number;
  /** Extra flare at the hem. */
  flare?: number;
  neckR?: number;
  top?: number;
}

/** A torso garment profile following the body, from hem to neckline. */
function torsoProfile(a: Anatomy, fit: TorsoFit): { profile: [number, number][]; r: (y: number) => number } {
  const top = fit.top ?? a.neckY + 0.015;
  const neckR = fit.neckR ?? 0.078;
  const r = (y: number): number => {
    let rad = bodyR(a, Math.max(y, -0.04)) + fit.ease;
    if (fit.box) rad = Math.max(rad, fit.box * (1 - THREE.MathUtils.smoothstep(y, 0.41, top)));
    if (fit.bottom < 0) {
      // Clear the waistband and skirt pleats, including the backs of the hems.
      rad = Math.max(rad, (0.227 + 0.085 * Math.max(0, -y)) * (1 - THREE.MathUtils.smoothstep(y, 0.05, 0.24)));
    }
    if (fit.flare && y < 0.1) rad += fit.flare * ((0.1 - y) / (0.1 - fit.bottom));
    if (y > top - 0.06) rad = THREE.MathUtils.lerp(rad, neckR, (y - (top - 0.06)) / 0.06);
    return rad;
  };
  const ys: number[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) ys.push(THREE.MathUtils.lerp(fit.bottom, top, i / steps));
  return { profile: ys.map((y) => [y, r(y)] as [number, number]), r };
}

function torsoShell(m: OutfitMounts, color: string, fit: TorsoFit, o: ShellOptions = {}): { mesh: THREE.Mesh; r: (y: number) => number } {
  const { profile, r } = torsoProfile(m.a, fit);
  const s = shell(m.torso, color, profile, { zScale: m.a.torsoZ + 0.06, foldFade: 0.85, ...o });
  return { mesh: s, r };
}

/** Front surface z for a torso garment (for decals, pockets, buttons). */
function frontZ(r: (y: number) => number, zScale: number, x: number, y: number, lift: number): number {
  const rad = r(y);
  return rad * zScale * Math.sqrt(Math.max(0, 1 - (x / rad) ** 2)) + lift;
}

function sleeve(
  m: OutfitMounts,
  color: string,
  upper: [number, number][],
  fore: [number, number][] | null,
  capR: number,
  cuff?: string,
  o: ShellOptions = {},
): void {
  for (let i = 0; i < 2; i++) {
    const s = sideOf(i);
    const up = m.upperArm[i];
    ellipsoid(up, color, [-s * 0.014, -0.012, 0], [capR, capR * 0.9, capR * 0.9]);
    shell(up, color, upper, { zScale: 0.96, folds: 5, foldDepth: 0.004, ...o });
    if (fore) {
      const fa = m.forearm[i];
      ellipsoid(fa, color, [0, 0, 0], [fore[fore.length - 1][1] * 1.02, fore[fore.length - 1][1], fore[fore.length - 1][1] * 1.02]);
      shell(fa, color, fore, { zScale: 0.96, folds: 4, foldDepth: 0.003, ...o });
      if (cuff) shell(fa, cuff, [[fore[0][0] - 0.035, fore[0][1] * 0.9], [fore[0][0] - 0.01, fore[0][1] * 1.02], [fore[0][0] + 0.012, fore[0][1] * 1.06]], { zScale: 0.96, folds: 14, foldDepth: 0.0015, foldFade: 0, segments: 28 });
    } else if (cuff) {
      ring(up, cuff, upper[0][1] - 0.002, upper[0][0] + 0.006, 0.96, 0.008);
    }
  }
}

function canvasMaterial(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, w = 256, h = 256): THREE.MeshToonMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshToonMaterial({ map: tex, transparent: true, alphaTest: 0.35 });
  mat.gradientMap = (toon('#ffffff').gradientMap as THREE.Texture) ?? null;
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -2;
  return mat;
}

/** Patch conforming to a torso garment's front (or back when back=true). */
function torsoDecal(
  m: OutfitMounts,
  r: (y: number) => number,
  zScale: number,
  cx: number,
  cy: number,
  w: number,
  h: number,
  mat: THREE.Material,
  back = false,
): THREE.Mesh {
  const g = gridGeometry(10, 10, (u, v) => {
    const x = cx + (u - 0.5) * w * (back ? -1 : 1);
    const y = cy + (v - 0.5) * h;
    const z = frontZ(r, zScale, x, y, 0.009);
    return [x, y, back ? -z : z];
  });
  const decal = mesh(g, mat, m.torso);
  decal.userData.ownedMaterial = true;
  decal.userData.noOutline = true;
  decal.castShadow = false;
  return decal;
}

/* ------------------------------------------------------------------ shirts */

function ramenArt(ctx: CanvasRenderingContext2D, w: number, h: number, ink: string): void {
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Steam
  ctx.strokeStyle = '#f7f1e3';
  ctx.lineWidth = 9;
  for (const x of [92, 128, 164]) {
    ctx.beginPath();
    ctx.moveTo(x, 104);
    ctx.bezierCurveTo(x - 16, 84, x + 16, 70, x, 46);
    ctx.stroke();
  }
  // Bowl
  ctx.fillStyle = '#e8483c';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(40, 128);
  ctx.lineTo(216, 128);
  ctx.bezierCurveTo(212, 190, 170, 214, 128, 214);
  ctx.bezierCurveTo(86, 214, 44, 190, 40, 128);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Broth rim + noodles
  ctx.fillStyle = '#f6c45a';
  ctx.beginPath();
  ctx.ellipse(128, 128, 88, 16, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#fff4dc';
  ctx.beginPath();
  ctx.arc(150, 124, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f2a33a';
  ctx.beginPath();
  ctx.arc(150, 124, 6, 0, Math.PI * 2);
  ctx.fill();
  // Chopsticks
  ctx.strokeStyle = '#c98d4b';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(84, 128);
  ctx.lineTo(196, 30);
  ctx.moveTo(98, 128);
  ctx.lineTo(214, 44);
  ctx.stroke();
  // Pattern band
  ctx.strokeStyle = '#fff4dc';
  ctx.lineWidth = 4;
  for (let x = 66; x < 196; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, 160);
    ctx.lineTo(x + 8, 152);
    ctx.lineTo(x + 16, 160);
    ctx.stroke();
  }
  ctx.fillStyle = luminance(ink) > 0.5 ? '#2a2a2a' : '#fff4dc';
  ctx.font = 'bold 30px "Hiragino Sans", "Noto Sans JP", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ラーメン', 128, 248);
}

function fujiArt(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#e44a3c';
  ctx.beginPath();
  ctx.arc(128, 96, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f2ead4';
  ctx.beginPath();
  ctx.moveTo(30, 196);
  ctx.lineTo(108, 92);
  ctx.lineTo(148, 92);
  ctx.lineTo(226, 196);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#5e7fb8';
  ctx.beginPath();
  ctx.moveTo(56, 196);
  ctx.lineTo(96, 140);
  ctx.lineTo(112, 150);
  ctx.lineTo(128, 132);
  ctx.lineTo(144, 150);
  ctx.lineTo(160, 140);
  ctx.lineTo(200, 196);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#e7b94b';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    for (let x = 24; x <= 232; x += 4) {
      const y = 206 + i * 16 + Math.sin(x * 0.07 + i) * 5;
      if (x === 24) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

/** Canvas sling with a continuous strap across the chest and over the shoulder. */
function sling(m: OutfitMounts, r: (y: number) => number, zs: number, strap: string): void {
  const h = m.a.neckY;
  const anchors: V3[] = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    const y = 0.105 + t * (h - 0.15);
    const x = THREE.MathUtils.lerp(0.208, -0.112, t);
    anchors.push([x, y, frontZ(r, zs, x, y, 0.012)]);
  }
  anchors.unshift([0.154, 0.064, -0.178], [0.222, 0.069, -0.096], [0.244, 0.087, 0]);
  anchors.push(
    [-0.117, h + 0.002, 0.063],
    [-0.115, h + 0.012, 0],
    [-0.117, h - 0.003, -0.065],
    [-0.108, h - 0.05, -0.145],
    [-0.05, 0.39, -0.184],
    [0.09, 0.187, -0.186],
  );
  const path = new THREE.CatmullRomCurve3(anchors.map((p) => new THREE.Vector3(...p)));
  const webbing = gridGeometry(52, 1, (u, v) => {
    const pt = path.getPoint(v);
    const tangent = path.getTangent(v);
    const turn = THREE.MathUtils.smoothstep(pt.x, 0.124, 0.202);
    const axis = new THREE.Vector3(1 - turn, turn, 0);
    axis.addScaledVector(tangent, -axis.dot(tangent)).normalize();
    return pt.addScaledVector(axis, (u - 0.5) * 0.04).toArray() as V3;
  });
  mesh(webbing, toon(strap, { doubleSide: true }), m.torso);
  const bag = new THREE.Group();
  bag.position.set(0.104, 0.115, -0.191);
  bag.rotation.set(-0.065, -0.27, -0.23);
  m.torso.add(bag);
  const panel = (w: number, h: number, d: number, y: number, z: number, color: string): void => {
    mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(0.035, d / 2)), color, bag, [0, y, z]);
  };
  panel(0.238, 0.216, 0.119, 0, 0, '#a85c28');
  panel(0.229, 0.191, 0.074, -0.009, -0.045, '#d98a35');
  panel(0.235, 0.103, 0.042, 0.045, -0.075, '#f3ad43');
  panel(0.067, 0.025, 0.012, -0.009, -0.098, '#2c2731');
  panel(0.038, 0.009, 0.006, -0.009, -0.106, '#fdf1ce');
}

export function buildShirt(m: OutfitMounts, id: string, color: string): void {
  const a = m.a;
  const dark = shade(color, 0.78);
  const cream = '#f4eee0';
  const zs = a.torsoZ + 0.06;
  const theo = a.character === 'theo';
  const armR = a.armR;
  const longUpper = (r: number): [number, number][] => [
    [-a.upperArm - 0.01, r * 0.92],
    [-a.upperArm * 0.6, r * 0.96],
    [-0.06, r],
    [0.02, r * 0.96],
    [0.05, r * 0.6],
  ];
  const longFore = (r: number): [number, number][] => [
    [-a.forearm + 0.03, r * 0.84],
    [-a.forearm * 0.5, r * 0.9],
    [-0.02, r * 0.97],
    [0.03, r],
  ];

  switch (id) {
    case 'fitted-top': {
      // One continuous bodice. The upper edge rises into the straps and
      // follows the shoulder profile, including the scoop under each arm.
      const bodice = gridGeometry(18, 64, (u, v) => {
        const th = (u - 0.5) * Math.PI * 2;
        const strap = Math.exp(-(((Math.abs(Math.sin(th)) - 0.65) / 0.185) ** 2));
        const top = 0.366 + 0.04 * Math.cos(th) ** 2 + 0.094 * strap;
        const y = THREE.MathUtils.lerp(0.012, top, v);
        const rad = bodyR(a, y) + 0.011;
        return [Math.sin(th) * rad, y, Math.cos(th) * rad * zs];
      });
      mesh(bodice, toon(color, { doubleSide: true }), m.torso);
      for (const s of [-1, 1]) {
        const x = s * 0.106;
        const strap = gridGeometry(24, 3, (u, v) => {
          const px = x + (u - 0.5) * 0.036;
          // Solve the top of this strip on the sloping shoulder, then trace
          // the same torso cross-sections as the front and back of the cami.
          const row = a.torso.findIndex(([y, rad]) => y > 0.44 && rad < Math.abs(px));
          const [y0, r0] = a.torso[row - 1];
          const [y1, r1] = a.torso[row];
          const peak = THREE.MathUtils.lerp(y0, y1, (r0 - Math.abs(px)) / (r0 - r1)) + 0.008;
          const y = THREE.MathUtils.lerp(0.422, peak, Math.sin(Math.PI * v));
          const z = frontZ((h) => bodyR(a, h - 0.008), a.torsoZ, px, y, 0.004);
          return [px, y, v === 0.5 ? 0 : v < 0.5 ? z : -z];
        });
        mesh(strap, toon(color, { doubleSide: true }), m.torso);
      }
      const chain: V3[] = [];
      for (let i = 0; i <= 12; i++) {
        const t = i / 6 - 1;
        const y = 0.427 + 0.104 * Math.abs(t) ** 1.25;
        chain.push([t * 0.058, y, frontZ((h) => bodyR(a, h), a.torsoZ, t * 0.058, y, 0.007)]);
      }
      tube(m.torso, '#915234', chain, 0.003);
      const pendant = mesh(new THREE.OctahedronGeometry(0.017), '#efab3c', m.torso, chain[6]);
      pendant.scale.set(0.71, 1, 0.53);
      break;
    }
    case 'haori-jacket': {
      // Inner tee + open boxy haori with collar bands and wide hanging sleeves.
      torsoShell(m, cream, { bottom: -0.08, ease: 0.02, neckR: 0.075 }, { folds: 4, foldDepth: 0.003 });
      const open = 0.36;
      const haoriFit: TorsoFit = { bottom: -0.27, ease: 0.05, box: 0.238, flare: 0.04, neckR: 0.1, top: a.neckY - 0.005 };
      const { r } = torsoShell(m, color, haoriFit, { thetaStart: open, thetaEnd: Math.PI * 2 - open, folds: 6, foldDepth: 0.006, hemWave: 0.004 });
      // Eri (collar band) following both front edges and round the neck.
      for (const s of [-1, 1]) {
        const pts: V3[] = [];
        for (let i = 0; i <= 10; i++) {
          const y = THREE.MathUtils.lerp(-0.26, a.neckY - 0.03, i / 10);
          const rad = r(y) + 0.004;
          const th = open * (1 - 0.6 * Math.pow(i / 10, 2));
          pts.push([s * Math.sin(th) * rad, y, Math.cos(th) * rad * zs]);
        }
        pts.push([s * 0.075, a.neckY + 0.0, -0.02], [s * 0.02, a.neckY + 0.005, -0.075]);
        tube(m.torso, dark, pts, 0.017, false, 6);
      }
      // Haori himo (tie) with pompom.
      const hz = frontZ(r, zs, 0, 0.22, 0.02);
      tube(m.torso, cream, [[-0.075, 0.24, hz - 0.012], [-0.02, 0.215, hz], [0.0, 0.2, hz + 0.004]], 0.008);
      tube(m.torso, cream, [[0.075, 0.24, hz - 0.012], [0.02, 0.215, hz], [0.0, 0.2, hz + 0.004]], 0.008);
      ellipsoid(m.torso, cream, [0, 0.19, hz + 0.008], [0.02, 0.022, 0.02]);
      // Wide kimono sleeves hanging from the upper arm.
      for (let i = 0; i < 2; i++) {
        const s = sideOf(i);
        const up = m.upperArm[i];
        ellipsoid(up, color, [-s * 0.012, -0.004, 0], [0.084, 0.08, 0.08]);
        shell(up, color, [[-0.2, 0.072], [-0.08, 0.074], [0.02, 0.076], [0.05, 0.055]], { zScale: 1 });
        const sack = mesh(new RoundedBoxGeometry(0.075, 0.27, 0.28, 3, 0.035), toon(color), up, [s * 0.006, -0.225, -0.03]);
        sack.rotation.x = 0.05;
        const cuffEdge = mesh(new RoundedBoxGeometry(0.08, 0.026, 0.285, 2, 0.01), toon(dark), up, [s * 0.006, -0.355, -0.03]);
        cuffEdge.rotation.x = 0.05;
        shell(m.forearm[i], cream, longFore(armR + 0.02), { zScale: 1 });
      }
      return;
    }
    case 'hoodie': {
      const { r } = torsoShell(m, color, { bottom: -0.1, ease: 0.04, box: 0.225, neckR: 0.085 }, { folds: 7, foldDepth: 0.005 });
      shell(m.torso, dark, [[-0.14, r(-0.1) - 0.012], [-0.1, r(-0.1) - 0.004]], { zScale: zs, folds: 32, foldDepth: 0.002, foldFade: 0 });
      // Kangaroo pocket
      const pocket = gridGeometry(8, 14, (u, v) => {
        const half = 0.125 - 0.04 * v;
        const x = (u * 2 - 1) * half;
        const y = -0.06 + v * 0.16;
        return [x, y, frontZ(r, zs, x, y, 0.011 + 0.004 * Math.sin(v * Math.PI) * (1 - (u * 2 - 1) ** 2))];
      });
      mesh(pocket, toon(color, { doubleSide: true }), m.torso);
      for (const s of [-1, 1]) {
        tube(m.torso, dark, [
          [s * 0.125, -0.055, frontZ(r, zs, s * 0.125, -0.055, 0.013)],
          [s * 0.105, 0.03, frontZ(r, zs, s * 0.105, 0.03, 0.016)],
          [s * 0.086, 0.1, frontZ(r, zs, s * 0.086, 0.1, 0.014)],
        ], 0.004);
        // Drawstrings
        const sx = s * 0.04;
        tube(m.torso, cream, [
          [sx, a.neckY - 0.03, frontZ(r, zs, sx, a.neckY - 0.03, 0.01)],
          [sx * 1.1, 0.4, frontZ(r, zs, sx * 1.1, 0.4, 0.012)],
          [sx * 1.25, 0.3, frontZ(r, zs, sx * 1.25, 0.3, 0.012)],
        ], 0.0055);
        ellipsoid(m.torso, cream, [sx * 1.25, 0.29, frontZ(r, zs, sx * 1.25, 0.29, 0.013)], [0.008, 0.016, 0.008]);
      }
      // Hood lying down behind the neck (from projects/room's draped hood).
      const ny = a.neckY;
      const opening = new THREE.CatmullRomCurve3(
        ([
          [-0.07, ny + 0.0, 0.1],
          [-0.15, ny + 0.005, -0.03],
          [-0.15, ny - 0.005, -0.12],
          [0, ny - 0.01, -0.15],
          [0.15, ny - 0.005, -0.12],
          [0.15, ny + 0.005, -0.03],
          [0.07, ny, 0.1],
        ] as V3[]).map((p) => new THREE.Vector3(...p)),
      );
      const outside = new THREE.CatmullRomCurve3(
        ([
          [0, ny - 0.05, 0.13],
          [-0.2, ny - 0.07, -0.06],
          [-0.2, ny - 0.11, -0.19],
          [0, ny - 0.15, -0.25],
          [0.2, ny - 0.11, -0.19],
          [0.2, ny - 0.07, -0.06],
          [0, ny - 0.05, 0.13],
        ] as V3[]).map((p) => new THREE.Vector3(...p)),
      );
      const hood = gridGeometry(12, 40, (u, v) => {
        const p = opening.getPoint(u).lerp(outside.getPoint(u), v);
        p.y += Math.sin(v * Math.PI) * 0.03;
        p.z -= Math.sin(v * Math.PI) * Math.sin(u * Math.PI) * 0.03;
        return p.toArray() as V3;
      });
      mesh(hood, toon(color, { doubleSide: true }), m.torso);
      tube(m.torso, dark, Array.from({ length: 33 }, (_, i) => opening.getPoint(i / 32).toArray() as V3), 0.011);
      sleeve(m, color, longUpper(armR + 0.04), longFore(armR + 0.032), armR + 0.05, dark);
      return;
    }
    case 'bomber-jacket': {
      // Sukajan: puffy satin shell, striped ribbing, embroidered back.
      const rib = luminance(color) > 0.55 ? '#2c2f36' : '#efe6cf';
      const stripe = luminance(color) > 0.55 ? '#dc5445' : '#e7b94b';
      const { r } = torsoShell(m, color, { bottom: -0.06, ease: 0.05, box: theo ? 0.225 : 0.205, neckR: 0.092 }, { folds: 5, foldDepth: 0.006 });
      shell(m.torso, rib, [[-0.12, r(-0.06) - 0.02], [-0.06, r(-0.06) - 0.004]], { zScale: zs, folds: 32, foldDepth: 0.002, foldFade: 0 });
      ring(m.torso, stripe, r(-0.06) - 0.01, -0.09, zs, 0.007);
      ring(m.torso, rib, 0.098, a.neckY + 0.005, 0.85, 0.022);
      ring(m.torso, stripe, 0.1, a.neckY - 0.012, 0.85, 0.006);
      // Zipper
      const zip: V3[] = [];
      for (let i = 0; i <= 8; i++) {
        const y = THREE.MathUtils.lerp(-0.1, a.neckY - 0.02, i / 8);
        zip.push([0, y, frontZ(r, zs, 0, y, 0.007)]);
      }
      tube(m.torso, '#c9ccd1', zip, 0.006);
      torsoDecal(m, r, zs, 0, 0.22, 0.3, 0.3, canvasMaterial(fujiArt), true);
      sleeve(m, color, longUpper(armR + 0.045), longFore(armR + 0.036), armR + 0.055, rib);
      return;
    }
    case 'cardigan': {
      torsoShell(m, cream, { bottom: -0.08, ease: 0.022, neckR: 0.075 }, { folds: 4, foldDepth: 0.003 });
      const open = 0.26;
      const { r } = torsoShell(m, color, { bottom: -0.12, ease: 0.04, box: 0.234, flare: 0.015, neckR: 0.095, top: a.neckY - 0.01 }, {
        thetaStart: open,
        thetaEnd: Math.PI * 2 - open,
        folds: 36,
        foldDepth: 0.0022,
        foldFade: 0,
      });
      shell(m.torso, dark, [[-0.15, r(-0.12) - 0.004], [-0.11, r(-0.12) + 0.002]], { zScale: zs, thetaStart: open, thetaEnd: Math.PI * 2 - open, folds: 36, foldDepth: 0.002, foldFade: 0 });
      for (const s of [-1, 1]) {
        const pts: V3[] = [];
        for (let i = 0; i <= 10; i++) {
          const y = THREE.MathUtils.lerp(-0.14, a.neckY - 0.02, i / 10);
          const th = open * (1 - 0.55 * Math.pow(i / 10, 3));
          const rad = r(y) + 0.003;
          pts.push([s * Math.sin(th) * rad, y, Math.cos(th) * rad * zs]);
        }
        tube(m.torso, dark, pts, 0.012, false, 6);
      }
      for (let i = 0; i < 4; i++) {
        const y = -0.04 + i * 0.1;
        const rad = r(y);
        ellipsoid(m.torso, cream, [Math.sin(open) * rad * 1.03, y, Math.cos(open) * rad * zs + 0.012], [0.013, 0.013, 0.007]);
      }
      sleeve(m, color, longUpper(armR + 0.036), longFore(armR + 0.03), armR + 0.046, dark, { folds: 24, foldDepth: 0.002, foldFade: 0 });
      return;
    }
    case 'yukata-top': {
      const obiColor = luminance(color) < 0.35 || new THREE.Color(color).r > 0.7 ? '#e7b94b' : '#dc5445';
      const { r } = torsoShell(m, color, { bottom: -0.16, ease: 0.04, box: 0.222, neckR: 0.095 }, { folds: 6, foldDepth: 0.004 });
      // Crossed collar, left over right, with the white juban collar beneath.
      const collar = (s: number, col: string, rad: number, lift: number): void => {
        const pts: V3[] = [];
        for (let i = 0; i <= 10; i++) {
          const t = i / 10;
          const y = THREE.MathUtils.lerp(0.16, a.neckY + 0.0, t);
          const x = s * THREE.MathUtils.lerp(-0.035, 0.085, Math.pow(t, 0.9));
          pts.push([x, y, frontZ(r, zs, x, y, lift)]);
        }
        pts.push([s * 0.07, a.neckY + 0.015, -0.04], [0, a.neckY + 0.02, -0.09]);
        tube(m.torso, col, pts, rad, false, 6);
      };
      collar(1, cream, 0.02, 0.004);
      collar(-1, cream, 0.02, 0.006);
      collar(1, dark, 0.016, 0.022);
      collar(-1, dark, 0.016, 0.026);
      // Obi
      const obiY0 = 0.03;
      const obiY1 = 0.17;
      shell(m.torso, obiColor, [[obiY0, r(obiY0) + 0.012], [(obiY0 + obiY1) / 2, r(0.1) + 0.016], [obiY1, r(obiY1) + 0.012]], { zScale: zs, segments: 48 });
      ring(m.torso, shade(obiColor, 0.7), r(0.1) + 0.017, 0.1, zs, 0.006);
      // Bow at the back
      const backZ = -(r(0.1) * zs + 0.03);
      for (const s of [-1, 1]) {
        const loop = ellipsoid(m.torso, obiColor, [s * 0.075, 0.12, backZ - 0.01], [0.075, 0.05, 0.025]);
        loop.rotation.z = s * 0.25;
      }
      ellipsoid(m.torso, shade(obiColor, 0.85), [0, 0.11, backZ - 0.02], [0.03, 0.04, 0.025]);
      // Wide soft sleeves
      for (let i = 0; i < 2; i++) {
        const s = sideOf(i);
        const up = m.upperArm[i];
        ellipsoid(up, color, [s * 0.008, 0, 0], [0.085, 0.082, 0.08]);
        shell(up, color, [[-0.2, 0.08], [-0.08, 0.082], [0.02, 0.082], [0.05, 0.06]], { zScale: 1 });
        const sack = mesh(new RoundedBoxGeometry(0.1, 0.32, 0.27, 3, 0.07), toon(color), up, [s * 0.012, -0.16, -0.035]);
        sack.rotation.x = 0.08;
      }
      return;
    }
    case 'ramen-tee':
    case 'oversized-tee':
    default: {
      const { r } = torsoShell(m, color, { bottom: -0.029, ease: 0.042, box: 0.224, flare: 0.008, neckR: 0.08 }, { folds: 6, foldDepth: 0.006, hemWave: 0.006 });
      ring(m.torso, dark, 0.08, a.neckY + 0.012, 0.82, 0.012);
      ring(m.torso, dark, r(-0.029) - 0.002, -0.024, zs, 0.006).userData.noOutline = true;
      sleeve(
        m,
        color,
        [
          [-0.164, armR + 0.038],
          [-0.1, armR + 0.034],
          [-0.02, armR + 0.033],
          [0.03, armR + 0.023],
          [0.06, 0.04],
        ],
        null,
        armR + 0.034,
        dark,
        { folds: 5, foldDepth: 0.005, hemWave: 0.004 },
      );
      if (id === 'ramen-tee') torsoDecal(m, r, zs, 0, 0.24, 0.24, 0.24, canvasMaterial((c, w, h) => ramenArt(c, w, h, color)));
      else {
        sling(m, r, zs, luminance(color) < 0.27 ? '#d9984e' : '#302b37');
        tube(m.torso, luminance(color) < 0.27 ? cream : dark, [
          [0.068, 0.37, frontZ(r, zs, 0.068, 0.37, 0.01)],
          [0.13, 0.37, frontZ(r, zs, 0.13, 0.37, 0.01)],
        ], 0.009).userData.noOutline = true;
      }
      return;
    }
  }
}

/* ------------------------------------------------------------------- pants */

function legPiece(
  parent: THREE.Group,
  color: string,
  profile: [number, number][],
  o: ShellOptions = {},
): THREE.Mesh {
  return shell(parent, color, profile, { zScale: 0.94, folds: 5, foldDepth: 0.004, foldFade: 0.8, segments: 36, ...o });
}

function pelvisShell(m: OutfitMounts, color: string, ease: number, band: string): (y: number) => number {
  const a = m.a;
  const r = (y: number): number => {
    const base = bodyR(a, Math.max(-0.04, y)) + ease;
    // Narrow toward the crotch where legs take over.
    return y < -0.06 ? base * (1 - ((-0.06 - y) / 0.12) * 0.35) : base;
  };
  const rows: [number, number][] = [-0.17, -0.12, -0.06, 0.0, 0.04, 0.07].map((y) => [y, r(y)]);
  shell(m.pelvis, color, rows, { zScale: a.torsoZ + 0.08, segments: 48 });
  shell(m.pelvis, band, [[0.035, r(0.035) + 0.006], [0.075, r(0.075) + 0.006]], { zScale: a.torsoZ + 0.08, segments: 48 });
  return r;
}

export function buildPants(m: OutfitMounts, id: string, color: string, showWaist = true): PantsResult {
  const a = m.a;
  const dark = shade(color, 0.75);
  const light = shade(color, 1.25);
  const stitch = luminance(color) > 0.55 ? '#7b6a55' : '#c9a25a';
  const legR = a.legR;
  const T = a.thigh;
  const S = a.shin;
  const zs = a.torsoZ + 0.08;

  if (id === 'maxi-skirt' || id === 'pleated-skirt') {
    const maxi = id === 'maxi-skirt';
    const r0 = bodyR(a, 0.0) + 0.016;
    const hem = maxi ? -(a.thigh + a.shin - 0.157) : -0.382;
    const raw: [number, number][] = maxi
      ? [
          [hem, 0.306],
          [hem * 0.75, 0.264],
          [hem * 0.45, 0.217],
          [-0.12, 0.19],
          [0.0, r0],
          [0.07, r0 - 0.012],
        ]
      : [
          [hem, 0.29],
          [-0.27, 0.24],
          [-0.16, 0.186],
          [0.0, r0],
          [0.07, r0 - 0.012],
        ];
    const profile = resample(raw, maxi ? 18 : 10);
    const geo = shellGeometry(profile, {
      zScale: 0.82,
      folds: maxi ? 8 : 16,
      foldDepth: maxi ? 0.016 : 0.013,
      foldFade: 1,
      hemWave: maxi ? 0.01 : 0.004,
      pleats: !maxi,
      segments: maxi ? 40 : 64,
    });
    const skirt = mesh(geo, toon(color, { doubleSide: true }), m.pelvis);
    skirt.name = id;
    shell(
      m.pelvis,
      dark,
      [
        [0.026, r0 + 0.003],
        [0.078, r0 - 0.006],
      ],
      { zScale: 0.82 },
    );
    if (maxi && showWaist) {
      mesh(new RoundedBoxGeometry(0.046, 0.031, 0.012, 1, 0.004), '#e7ac5d', m.pelvis, [0, 0.053, r0 * 0.82]);
      mesh(new THREE.BoxGeometry(0.027, 0.016, 0.008), dark, m.pelvis, [0, 0.053, r0 * 0.82 + 0.006]);
    }
    return {
      skirt: { mesh: skirt, base: (geo.attributes.position.array as Float32Array).slice(), pivotY: -0.02 },
      long: maxi,
    };
  }

  const r = pelvisShell(m, color, id === 'slim-jeans' ? 0.012 : 0.024, dark);
  let long = true;

  for (let i = 0; i < 2; i++) {
    const s = sideOf(i);
    const th = m.thigh[i];
    const sh = m.shin[i];
    switch (id) {
      case 'cargo-pants': {
        const R = legR + 0.042;
        legPiece(th, color, [[-T - 0.02, R * 0.92], [-T * 0.5, R * 0.96], [-0.05, R * 1.04], [0.06, R * 1.12]]);
        ellipsoid(sh, color, [0, 0, 0], [R * 0.93, R * 0.9, R * 0.93]);
        legPiece(sh, color, [[-S + 0.02, legR * 0.85], [-S + 0.06, R * 0.86], [-S * 0.5, R * 0.9], [0.03, R * 0.93]], { folds: 6, foldDepth: 0.005 });
        shell(sh, dark, [[-S - 0.005, legR * 0.82], [-S + 0.035, legR * 0.86]], { zScale: 0.94, folds: 18, foldDepth: 0.002, foldFade: 0, segments: 28 });
        const pocket = mesh(new RoundedBoxGeometry(0.05, 0.13, 0.13, 2, 0.02), toon(color), th, [s * (R + 0.012), -T * 0.55, 0.005]);
        pocket.rotation.z = s * 0.04;
        mesh(new RoundedBoxGeometry(0.056, 0.03, 0.138, 2, 0.01), toon(dark), th, [s * (R + 0.016), -T * 0.55 + 0.07, 0.005]);
        tube(th, dark, [[s * R * 0.4, -0.08, R * 0.94], [s * R * 0.75, -0.22, R * 0.75], [s * R, -0.3, 0.02]], 0.004).userData.noOutline = true;
        break;
      }
      case 'slim-jeans': {
        legPiece(th, color, [[-T - 0.02, legR + 0.006], [-T * 0.5, legR + 0.01], [-0.05, legR + 0.02], [0.06, legR + 0.032]], { folds: 3, foldDepth: 0.002 });
        ellipsoid(sh, color, [0, 0, 0], [legR + 0.006, legR + 0.004, legR + 0.006]);
        legPiece(sh, color, [[-S + 0.04, legR - 0.006], [-S * 0.5, legR - 0.008], [0.03, legR + 0.004]], { folds: 3, foldDepth: 0.002 });
        shell(sh, light, [[-S + 0.015, legR - 0.0], [-S + 0.05, legR + 0.002]], { zScale: 0.94, segments: 28 });
        tube(th, stitch, [[s * (legR + 0.02), 0.04, 0], [s * (legR + 0.01), -T * 0.5, 0], [s * (legR + 0.006), -T, 0]], 0.0025).userData.noOutline = true;
        tube(sh, stitch, [[s * (legR + 0.004), 0.02, 0], [s * (legR - 0.006), -S + 0.05, 0]], 0.0025).userData.noOutline = true;
        break;
      }
      case 'sweatpants': {
        const R = legR + 0.03;
        legPiece(th, color, [[-T - 0.02, R * 0.94], [-T * 0.5, R], [-0.05, R * 1.06], [0.06, R * 1.14]], { folds: 6, foldDepth: 0.005 });
        ellipsoid(sh, color, [0, 0, 0], [R * 0.95, R * 0.92, R * 0.95]);
        legPiece(sh, color, [[-S + 0.035, legR * 0.82], [-S + 0.075, R * 0.9], [-S * 0.5, R * 0.95], [0.03, R * 0.96]], { folds: 7, foldDepth: 0.006 });
        shell(sh, dark, [[-S - 0.005, legR * 0.8], [-S + 0.04, legR * 0.84]], { zScale: 0.94, folds: 18, foldDepth: 0.002, foldFade: 0, segments: 28 });
        for (const off of [-0.012, 0.012]) {
          tube(th, '#f4eee0', [[s * R * 1.12, 0.05, off], [s * R * 1.02, -T * 0.5, off], [s * R * 0.96, -T, off]], 0.0045).userData.noOutline = true;
          tube(sh, '#f4eee0', [[s * R * 0.97, 0.02, off], [s * R * 0.92, -S * 0.6, off], [s * legR * 0.95, -S + 0.07, off]], 0.0045).userData.noOutline = true;
        }
        break;
      }
      case 'baggy-jorts': {
        long = false;
        const R = legR + 0.05;
        legPiece(th, color, [[-T - 0.02, R * 0.98], [-T * 0.5, R], [-0.05, R * 1.04], [0.06, R * 1.08]], { folds: 5, foldDepth: 0.006 });
        legPiece(sh, color, [[-0.12, R * 0.98], [-0.06, R * 0.98], [0.03, R * 0.96]], { folds: 5, foldDepth: 0.007, hemWave: 0.006 });
        ellipsoid(sh, color, [0, 0.0, 0], [R * 0.95, R * 0.7, R * 0.95]);
        shell(sh, light, [[-0.135, R + 0.012], [-0.1, R + 0.014]], { zScale: 0.94, segments: 36 });
        tube(th, stitch, [[s * (R + 0.006), 0.05, 0], [s * (R + 0.004), -T, 0]], 0.0028).userData.noOutline = true;
        break;
      }
      case 'hakama': {
        const R = legR + 0.1;
        legPiece(th, color, [[-T - 0.03, R * 1.04], [-T * 0.5, R * 0.94], [-0.09, R * 0.74], [0.045, R * 0.58]], { folds: 9, foldDepth: 0.012, pleats: true, foldFade: 1 });
        legPiece(sh, color, [[-S + 0.043, R * 1.27], [-S * 0.5, R * 1.22], [0.0, R * 1.1], [0.05, R * 1.06]], { folds: 9, foldDepth: 0.014, pleats: true, foldFade: 0.2, hemWave: 0.005 });
        break;
      }
      case 'wide-pants':
      default: {
        const R = legR + 0.037;
        legPiece(
          th,
          color,
          [
            [-T - 0.023, R],
            [-T * 0.6, R * 1.04],
            [-0.09, R * 1.07],
            [0.042, R],
          ],
          { folds: 4, foldDepth: 0.003 },
        );
        ellipsoid(sh, color, [0, 0, 0], [R, R * 0.96, R]);
        // Cropped, with a turned cuff and an asymmetric break above it.
        const hem = -S + 0.127;
        legPiece(
          sh,
          color,
          [
            [hem, R * 0.89],
            [hem + 0.04, R * 1.07],
            [hem + 0.079, R * 1.1],
            [hem + 0.14, R * 0.99],
            [-0.07, R * 1.04],
            [0.026, R],
          ],
          {
            folds: 4,
            foldDepth: 0.007,
            segments: 16,
            yOffset: (row, th) => (row === 2 ? 0.031 * Math.sin(th * 2 + s) : 0),
            radiusMul: (row, th) => (row === 3 ? 1 + 0.092 * s * Math.sin(th) : 1),
          },
        );
        legPiece(
          sh,
          dark,
          [
            [hem - 0.024, R * 0.89],
            [hem + 0.012, R * 0.95],
          ],
          { foldDepth: 0.002 },
        );
        break;
      }
    }
  }

  // Leave off covered hardware and ties so they cannot pierce an untucked shirt.
  if (!showWaist) return { skirt: null, long };
  if (id === 'hakama') {
    const band = luminance(color) > 0.5 ? '#2c2f36' : '#f2ead4';
    shell(m.pelvis, band, [[0.02, r(0.02) + 0.012], [0.08, r(0.08) + 0.012]], { zScale: zs, segments: 48 });
    for (const s of [-1, 1]) {
      tube(m.pelvis, band, [[s * 0.1, 0.05, r(0.05) * zs + 0.002], [s * 0.04, 0.0, r(0.0) * zs + 0.009], [s * 0.015, -0.08, r(0) * zs + 0.012]], 0.009);
    }
    const plate = mesh(new RoundedBoxGeometry(0.2, 0.09, 0.02, 2, 0.008), toon(color), m.pelvis, [0, 0.11, -(r(0.08) * zs + 0.012)]);
    plate.rotation.x = -0.12;
  } else if (id === 'sweatpants') {
    for (const s of [-1, 1]) {
      tube(m.pelvis, '#f4eee0', [[s * 0.02, 0.05, r(0.05) * zs + 0.012], [s * 0.03, -0.02, r(0) * zs + 0.02], [s * 0.025, -0.07, r(0) * zs + 0.018]], 0.005);
    }
  } else if (id === 'slim-jeans' || id === 'baggy-jorts' || id === 'cargo-pants' || id === 'wide-pants') {
    // Belt loops + button / front pocket curves
    for (let k = 0; k < 6; k++) {
      const th = -Math.PI + (k + 0.5) * (Math.PI * 2 / 6);
      const rad = r(0.055) + 0.004;
      mesh(new RoundedBoxGeometry(0.014, 0.045, 0.006, 1, 0.002), toon(dark), m.pelvis, [Math.sin(th) * rad, 0.055, Math.cos(th) * rad * zs]);
    }
    ellipsoid(m.pelvis, '#c9b48a', [0, 0.05, r(0.05) * zs + 0.006], [0.009, 0.009, 0.004]);
    if (id !== 'wide-pants') {
      for (const s of [-1, 1]) {
        const pts: V3[] = [];
        for (let k = 0; k <= 6; k++) {
          const t = k / 6;
          const x = s * THREE.MathUtils.lerp(0.06, 0.15, Math.sin(t * Math.PI * 0.5));
          const y = THREE.MathUtils.lerp(0.03, -0.05, t * t);
          const rad = r(y);
          pts.push([x, y, rad * zs * Math.sqrt(Math.max(0, 1 - (x / rad) ** 2)) + 0.006]);
        }
        tube(m.pelvis, stitch, pts, 0.0028).userData.noOutline = true;
      }
    }
  }

  return { skirt: null, long };
}

/* -------------------------------------------------------------------- hats */

export interface HatResult {
  coversCrown: boolean;
}

export function buildHat(m: OutfitMounts, id: string, color: string): HatResult {
  const g = m.hat;
  const dark = shade(color, 0.75);
  switch (id) {
    case 'beanie': {
      const beanie = new THREE.Group();
      beanie.position.set(0, 0.031, 0.003);
      beanie.rotation.x = -0.14;
      g.add(beanie);
      shell(beanie, color, [[0.06, 0.322], [0.14, 0.328], [0.22, 0.315], [0.3, 0.275], [0.36, 0.205], [0.395, 0.11], [0.405, 0.0]], {
        zScale: 0.96,
        folds: 32,
        foldDepth: 0.0045,
        foldFade: 0.3,
        segments: 96,
      });
      shell(beanie, color, [[0.0, 0.33], [0.03, 0.338], [0.1, 0.338], [0.125, 0.33]], { zScale: 0.96, folds: 32, foldDepth: 0.005, foldFade: 0, segments: 96 });
      ring(beanie, dark, 0.334, 0.125, 0.96, 0.006).userData.noOutline = true;
      ellipsoid(beanie, shade(color, 1.15), [0, 0.415, 0], [0.05, 0.045, 0.05]);
      return { coversCrown: true };
    }
    case 'bucket-hat': {
      const hat = new THREE.Group();
      hat.position.set(0, 0.075, 0.012);
      hat.rotation.x = -0.08;
      g.add(hat);
      shell(hat, color, [[0.04, 0.318], [0.14, 0.31], [0.24, 0.29], [0.3, 0.255], [0.33, 0.17], [0.338, 0.0]], { zScale: 0.95, segments: 64 });
      shell(hat, color, [[-0.07, 0.52], [-0.035, 0.45], [0.01, 0.37], [0.04, 0.318]], { zScale: 0.95, segments: 72, folds: 5, foldDepth: 0.004 });
      for (const [y, rr] of [[-0.028, 0.43], [-0.048, 0.48]] as [number, number][]) ring(hat, dark, rr, y + 0.006, 0.95, 0.0035).userData.noOutline = true;
      shell(hat, dark, [[0.04, 0.321], [0.09, 0.317]], { zScale: 0.95, segments: 64 });
      return { coversCrown: true };
    }
    case 'beret': {
      const beret = new THREE.Group();
      beret.position.set(0.03, 0.2, -0.02);
      beret.rotation.set(-0.14, 0, -0.24);
      g.add(beret);
      ellipsoid(beret, color, [0.02, 0.08, 0], [0.36, 0.1, 0.34], true);
      shell(beret, dark, [[-0.0, 0.285], [0.04, 0.3], [0.06, 0.3]], { zScale: 0.95, segments: 64 });
      mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.05, 8), toon(dark), beret, [0.02, 0.19, 0]);
      return { coversCrown: true };
    }
    case 'straw-kasa': {
      const straw = color === '#2c2f36' ? '#dcbf7c' : color;
      const kasa = new THREE.Group();
      kasa.position.set(0, 0.16, 0);
      g.add(kasa);
      shell(kasa, straw, [[-0.02, 0.66], [0.04, 0.55], [0.14, 0.37], [0.24, 0.18], [0.29, 0.06], [0.3, 0.0]], { zScale: 1, segments: 72 });
      for (let k = 1; k < 8; k++) {
        const rr = 0.66 - k * 0.08;
        const y = -0.02 + ((0.66 - rr) / 0.66) * 0.31;
        ring(kasa, shade(straw, 0.78), rr, y + 0.006, 1, 0.0035).userData.noOutline = true;
      }
      for (let k = 0; k < 24; k++) {
        const ang = (k / 24) * Math.PI * 2;
        tube(kasa, shade(straw, 0.85), [
          [Math.sin(ang) * 0.64, -0.008, Math.cos(ang) * 0.64],
          [Math.sin(ang) * 0.36, 0.152, Math.cos(ang) * 0.36],
          [Math.sin(ang) * 0.1, 0.275, Math.cos(ang) * 0.1],
        ], 0.003).userData.noOutline = true;
      }
      ring(kasa, '#7a4b33', 0.29, -0.06, 1, 0.012);
      for (const s of [-1, 1]) tube(g, '#c0533f', [[s * 0.27, 0.1, 0.0], [s * 0.25, -0.15, 0.06], [s * 0.1, -0.33, 0.12], [0, -0.36, 0.13]], 0.007);
      return { coversCrown: true };
    }
    case 'cat-ears': {
      const band: V3[] = [];
      for (let k = 0; k <= 16; k++) {
        const phi = -Math.PI * 0.47 + (k / 16) * Math.PI * 0.94;
        band.push([Math.sin(phi) * 0.318, Math.cos(phi) * 0.33 - 0.01, 0.06 * Math.cos(phi)]);
      }
      tube(g, color, band, 0.014, false, 6);
      const inner = '#f5a6bd';
      for (const s of [-1, 1]) {
        const ear = new THREE.Group();
        ear.position.set(s * 0.17, 0.28, 0.06);
        ear.rotation.set(-0.2, 0, -s * 0.38);
        g.add(ear);
        const shape = new THREE.Shape();
        shape.moveTo(-0.085, 0);
        shape.quadraticCurveTo(-0.06, 0.1, -0.01, 0.15);
        shape.quadraticCurveTo(0.012, 0.162, 0.03, 0.14);
        shape.quadraticCurveTo(0.075, 0.08, 0.085, 0);
        shape.closePath();
        extruded(ear, color, shape, 0.035, 0.012);
        const innerShape = new THREE.Shape();
        innerShape.moveTo(-0.05, 0.015);
        innerShape.quadraticCurveTo(-0.035, 0.08, 0.0, 0.115);
        innerShape.quadraticCurveTo(0.04, 0.07, 0.05, 0.015);
        innerShape.closePath();
        extruded(ear, inner, innerShape, 0.01, 0.004, [0, 0.006, 0.026]).userData.noOutline = true;
      }
      return { coversCrown: false };
    }
    case 'kitsune-mask': {
      const white = '#f8f4ea';
      const red = '#d8443a';
      ring(g, red, 0.305, 0.17, 0.98, 0.006);
      const mask = new THREE.Group();
      mask.position.set(0.2, 0.16, 0.17);
      mask.rotation.set(-0.35, 0.55, -0.2);
      g.add(mask);
      ellipsoid(mask, white, [0, 0, 0], [0.12, 0.135, 0.06], true);
      const snout = ellipsoid(mask, white, [0, -0.06, 0.05], [0.042, 0.06, 0.055]);
      snout.rotation.x = -0.35;
      ellipsoid(mask, '#2a2224', [0, -0.098, 0.09], [0.011, 0.008, 0.007]).userData.noOutline = true;
      for (const s of [-1, 1]) {
        const earShape = new THREE.Shape();
        earShape.moveTo(-0.04, 0);
        earShape.lineTo(0.0, 0.1);
        earShape.lineTo(0.04, 0);
        earShape.closePath();
        const ear = extruded(mask, white, earShape, 0.025, 0.008, [s * 0.07, 0.1, -0.005]);
        ear.rotation.z = -s * 0.35;
        const inner = new THREE.Shape();
        inner.moveTo(-0.022, 0.01);
        inner.lineTo(0, 0.07);
        inner.lineTo(0.022, 0.01);
        inner.closePath();
        extruded(ear, red, inner, 0.008, 0.003, [0, 0, 0.018]).userData.noOutline = true;
        tube(mask, '#2a2224', [[s * 0.025, 0.02, 0.058], [s * 0.05, 0.03, 0.054], [s * 0.075, 0.045, 0.045]], 0.006).userData.noOutline = true;
        tube(mask, red, [[s * 0.02, 0.05, 0.056], [s * 0.055, 0.07, 0.048], [s * 0.085, 0.08, 0.035]], 0.006).userData.noOutline = true;
        tube(mask, red, [[s * 0.06, -0.02, 0.05], [s * 0.09, -0.035, 0.035]], 0.005).userData.noOutline = true;
      }
      for (let k = 0; k < 3; k++) ellipsoid(mask, red, [(k - 1) * 0.016, 0.09, 0.04], [0.008, 0.014, 0.004]).userData.noOutline = true;
      return { coversCrown: false };
    }
    case 'sunglasses': {
      const frame = color;
      const glasses = new THREE.Group();
      glasses.position.set(0, 0.287, 0.26);
      glasses.rotation.x = -0.66;
      glasses.scale.setScalar(1.18);
      g.add(glasses);
      for (const s of [-1, 1]) {
        const outer = roundedRectShape(0.13, 0.092, 0.036);
        const hole = roundedRectShape(0.104, 0.068, 0.026);
        outer.holes.push(hole);
        extruded(glasses, frame, outer, 0.012, 0.004, [s * 0.078, 0, 0]);
        const lens = extruded(glasses, '#172739', roundedRectShape(0.106, 0.07, 0.027), 0.004, 0, [s * 0.078, 0, -0.002]);
        lens.userData.noOutline = true;
        tube(glasses, '#86cec9', [[s * 0.06, 0.018, 0.004], [s * 0.09, 0.0, 0.004]], 0.004).userData.noOutline = true;
        tube(g, frame, [
          [s * 0.167, 0.297, 0.246], [s * 0.235, 0.198, 0.151],
          [s * 0.286, 0.072, 0.064], [s * 0.262, -0.018, -0.015],
        ], 0.009);
      }
      tube(glasses, frame, [[-0.014, 0.018, 0.004], [0, 0.026, 0.011], [0.014, 0.018, 0.004]], 0.008);
      return { coversCrown: false };
    }
    case 'none':
    default:
      return { coversCrown: false };
  }
}

export { luminance };
