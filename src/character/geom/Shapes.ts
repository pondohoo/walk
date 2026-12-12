import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Shared procedural modelling helpers for the character rig.
 * Techniques follow projects/room: cloth is lathed with folds in the silhouette,
 * hair and trims are swept tapered tubes, and everything shares cached cel materials.
 */

export type V3 = [number, number, number];

// Stepped cel shadows for the figures only. Scenery keeps its own ramp.
const bands = new THREE.DataTexture(new Uint8Array([78, 148, 240, 255]), 4, 1, THREE.RedFormat);
bands.magFilter = bands.minFilter = THREE.NearestFilter;
bands.needsUpdate = true;

const palette = new Map<string, THREE.MeshToonMaterial>();

export interface ToonOpts {
  doubleSide?: boolean;
  vertexColors?: boolean;
  transparent?: boolean;
  opacity?: number;
}

/** Cached cel material. Never mutate the returned material — it is shared across rigs. */
export function toon(color: THREE.ColorRepresentation, opts: ToonOpts = {}): THREE.MeshToonMaterial {
  const hex = new THREE.Color(color).getHexString();
  const key = `${hex}|${opts.doubleSide ? 1 : 0}|${opts.vertexColors ? 1 : 0}|${opts.transparent ? opts.opacity ?? 1 : 'o'}`;
  let mat = palette.get(key);
  if (!mat) {
    mat = new THREE.MeshToonMaterial({
      color: new THREE.Color(color),
      gradientMap: bands,
      side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
      vertexColors: opts.vertexColors ?? false,
      transparent: opts.transparent ?? false,
      opacity: opts.opacity ?? 1,
      depthWrite: !(opts.transparent ?? false),
    });
    palette.set(key, mat);
  }
  return mat;
}

/** Darken (f < 1) or lighten (f > 1) a color, keeping hue. */
export function shade(color: THREE.ColorRepresentation, f: number): string {
  const c = new THREE.Color(color);
  if (f <= 1) c.multiplyScalar(f);
  else c.lerp(new THREE.Color('#ffffff'), Math.min(1, f - 1));
  return `#${c.getHexString()}`;
}

/** Perceived luminance 0..1 */
export function luminance(color: THREE.ColorRepresentation): number {
  const c = new THREE.Color(color);
  return c.r * 0.299 + c.g * 0.587 + c.b * 0.114;
}

export function mesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material | THREE.ColorRepresentation,
  parent?: THREE.Object3D,
  pos?: V3,
): THREE.Mesh {
  const mat = material instanceof THREE.Material ? material : toon(material);
  const m = new THREE.Mesh(geometry, mat);
  if (pos) m.position.set(pos[0], pos[1], pos[2]);
  m.castShadow = true;
  m.receiveShadow = false;
  parent?.add(m);
  return m;
}

const unitSphere = new THREE.SphereGeometry(1, 14, 10);
unitSphere.userData.shared = true;
const unitSphereHi = new THREE.SphereGeometry(1, 24, 16);
unitSphereHi.userData.shared = true;

/** Ellipsoid using a shared unit sphere (never disposed). */
export function ellipsoid(
  parent: THREE.Object3D,
  color: THREE.ColorRepresentation | THREE.Material,
  pos: V3,
  radii: V3,
  hi = false,
): THREE.Mesh {
  const m = mesh(hi ? unitSphereHi : unitSphere, color, parent, pos);
  m.scale.set(radii[0], radii[1], radii[2]);
  return m;
}

export interface ShellOptions {
  /** Depth relative to width (elliptical cross-section). */
  zScale?: number;
  /** Number of folds around the circumference. */
  folds?: number;
  /** Fold amplitude at the hem; fades toward the top row. */
  foldDepth?: number;
  /** How much the folds fade from bottom (0) to top (1). */
  foldFade?: number;
  /** Vertical wave along the hem row. */
  hemWave?: number;
  segments?: number;
  /** Angle range; 0 is front (+Z). Default full ring with the seam at the back. */
  thetaStart?: number;
  thetaEnd?: number;
  /** Optional per-vertex y offset (row index, theta). */
  yOffset?: (row: number, theta: number) => number;
  /** Optional per-vertex radius multiplier (row index, theta). */
  radiusMul?: (row: number, theta: number) => number;
  /** Sharp pleats (|sin|) instead of soft folds. */
  pleats?: boolean;
  /** Produce UVs (u around, v up). Disables seam welding. */
  uv?: boolean;
  /** Center offset in x/z. */
  cx?: number;
  cz?: number;
}

/**
 * Lathed cloth shell. profile rows are [y, radius] ordered bottom → top.
 * Folds live in the silhouette rather than painted stripes.
 */
export function shellGeometry(profile: [number, number][], o: ShellOptions = {}): THREE.BufferGeometry {
  const zScale = o.zScale ?? 0.72;
  const folds = o.folds ?? 0;
  const foldDepth = o.foldDepth ?? 0;
  const foldFade = o.foldFade ?? 0.7;
  const hemWave = o.hemWave ?? 0;
  const segments = o.segments ?? Math.max(24, folds * 2);
  const full = o.thetaStart === undefined && o.thetaEnd === undefined;
  const t0 = o.thetaStart ?? -Math.PI;
  const t1 = o.thetaEnd ?? Math.PI;
  const cx = o.cx ?? 0;
  const cz = o.cz ?? 0;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const rows = profile.length;
  for (let row = 0; row < rows; row++) {
    const [y, radius] = profile[row];
    const fade = 1 - (row / Math.max(1, rows - 1)) * foldFade;
    for (let i = 0; i <= segments; i++) {
      const theta = t0 + (i / segments) * (t1 - t0);
      const wave = o.pleats ? Math.abs(Math.sin(theta * folds * 0.5)) * 2 - 1 : Math.cos(theta * folds);
      let r = radius + foldDepth * fade * wave;
      if (o.radiusMul) r *= o.radiusMul(row, theta);
      const yy = y + (row === 0 ? Math.sin(theta * Math.max(1, folds) + 0.7) * hemWave : 0) + (o.yOffset ? o.yOffset(row, theta) : 0);
      positions.push(cx + Math.sin(theta) * r, yy, cz + Math.cos(theta) * r * zScale);
      uvs.push(i / segments, row / Math.max(1, rows - 1));
      if (row < rows - 1 && i < segments) {
        const a = row * (segments + 1) + i;
        const b = a + segments + 1;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (o.uv) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  if (full && !o.uv) geometry = mergeVertices(geometry, 1e-5);
  geometry.computeVertexNormals();
  return geometry;
}

/** Shell mesh; double-sided so open hems read from below. */
export function shell(
  parent: THREE.Object3D,
  color: THREE.ColorRepresentation,
  profile: [number, number][],
  o: ShellOptions = {},
): THREE.Mesh {
  return mesh(shellGeometry(profile, o), toon(color, { doubleSide: true }), parent);
}

/** Closed lathe (solid of revolution) for limbs. Profile [y, r], ends should taper to ~0. */
export function limb(
  parent: THREE.Object3D,
  color: THREE.ColorRepresentation | THREE.Material,
  profile: [number, number][],
  zScale = 1,
  segments = 20,
): THREE.Mesh {
  return mesh(shellGeometry(profile, { zScale, segments }), color, parent);
}

export function curve(points: V3[], closed = false): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])), closed, 'centripetal');
}

export function tube(
  parent: THREE.Object3D,
  color: THREE.ColorRepresentation | THREE.Material,
  points: V3[],
  radius = 0.01,
  closed = false,
  radial = 6,
): THREE.Mesh {
  const c = curve(points, closed);
  const g = new THREE.TubeGeometry(c, Math.max(10, points.length * 2), radius, radial, closed);
  return mesh(g, color, parent);
}

/** Ring tube (elliptical) at height y. */
export function ring(
  parent: THREE.Object3D,
  color: THREE.ColorRepresentation,
  rx: number,
  y: number,
  zScale: number,
  thickness: number,
  cx = 0,
  cz = 0,
): THREE.Mesh {
  const pts: V3[] = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    pts.push([cx + Math.sin(a) * rx, y, cz + Math.cos(a) * rx * zScale]);
  }
  return tube(parent, color, pts, thickness, true, 6);
}

/**
 * Tapered sweep along a curve with an elliptical cross-section.
 * radius(t) gives the half-width; flatten scales the depth axis.
 * colorAt(t) optionally writes vertex colors (for gradient hair).
 */
export function sweepGeometry(
  path: THREE.Curve<THREE.Vector3>,
  radius: (t: number) => number,
  opts: { rows?: number; sides?: number; flatten?: number; colorAt?: (t: number) => THREE.Color; up?: THREE.Vector3 } = {},
): THREE.BufferGeometry {
  const rows = opts.rows ?? 16;
  const sides = opts.sides ?? 8;
  const flatten = opts.flatten ?? 1;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tangent = new THREE.Vector3();
  const across = new THREE.Vector3();
  const depth = new THREE.Vector3();
  const upRef = opts.up ?? new THREE.Vector3(0, 0, 1);
  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const p = path.getPoint(t);
    path.getTangent(t, tangent);
    across.crossVectors(upRef, tangent);
    if (across.lengthSq() < 1e-6) across.set(1, 0, 0);
    across.normalize();
    depth.crossVectors(tangent, across).normalize();
    const rad = radius(t);
    const col = opts.colorAt?.(t);
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const x = p.x + across.x * Math.cos(a) * rad + depth.x * Math.sin(a) * rad * flatten;
      const y = p.y + across.y * Math.cos(a) * rad + depth.y * Math.sin(a) * rad * flatten;
      const z = p.z + across.z * Math.cos(a) * rad + depth.z * Math.sin(a) * rad * flatten;
      positions.push(x, y, z);
      if (col) colors.push(col.r, col.g, col.b);
      if (r < rows && s < sides) {
        const k = r * (sides + 1) + s;
        const n = k + sides + 1;
        indices.push(k, k + 1, n, k + 1, n + 1, n);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (colors.length) g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** Grid surface: fn(u, v) → point, u across columns, v along rows. */
export function gridGeometry(rows: number, cols: number, fn: (u: number, v: number) => V3, flip = false): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const v = r / rows;
      positions.push(...fn(u, v));
      uvs.push(u, v);
      if (r < rows && c < cols) {
        const a = r * (cols + 1) + c;
        const b = a + cols + 1;
        if (flip) indices.push(a, b, a + 1, a + 1, b, b + 1);
        else indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

export function extruded(
  parent: THREE.Object3D,
  color: THREE.ColorRepresentation | THREE.Material,
  shape: THREE.Shape,
  depth: number,
  bevel = 0.01,
  pos?: V3,
): THREE.Mesh {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 3,
    steps: 1,
    curveSegments: 10,
  });
  g.translate(0, 0, -depth / 2);
  return mesh(g, color, parent, pos);
}

export function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** Recursively dispose non-shared geometries and owned materials/textures. */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      if (!m.geometry.userData.shared) m.geometry.dispose();
      if (m.userData.ownedMaterial) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          (mat as THREE.MeshToonMaterial).map?.dispose();
          mat.dispose();
        }
      }
    }
  });
}

export function smoothstep(x: number, a: number, b: number): number {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Bakes static descendant meshes of `group` into one mesh per material/flags,
 * cutting draw calls. `skip` subtrees are left alone;
 * `bucket` lets callers keep separately-toggled sets apart.
 */
export function mergeStatic(group: THREE.Group, skip: THREE.Object3D[] = [], bucket: (m: THREE.Mesh, local: THREE.Vector3) => string = () => ''): void {
  group.updateMatrixWorld(true);
  const inv = group.matrixWorld.clone().invert();
  const buckets = new Map<string, { mat: THREE.Material; layers: number; noOutline: boolean; tag: string; geos: THREE.BufferGeometry[] }>();
  const remove: THREE.Object3D[] = [];
  const visit = (o: THREE.Object3D): void => {
    if (skip.includes(o)) return;
    const m = o as THREE.Mesh;
    if (m.isMesh && !Array.isArray(m.material) && !m.userData.ownedMaterial) {
      const attrs = Object.keys(m.geometry.attributes).sort().join(',') + (m.geometry.index ? '|i' : '');
      const local = new THREE.Vector3().setFromMatrixPosition(m.matrixWorld).applyMatrix4(inv);
      const tag = bucket(m, local);
      const key = `${m.material.uuid}|${m.layers.mask}|${m.userData.noOutline ? 1 : 0}|${attrs}|${tag}`;
      let b = buckets.get(key);
      if (!b) {
        b = { mat: m.material, layers: m.layers.mask, noOutline: !!m.userData.noOutline, tag, geos: [] };
        buckets.set(key, b);
      }
      const g = m.geometry.clone();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      b.geos.push(g);
      remove.push(m);
    }
    for (const c of o.children) visit(c);
  };
  for (const c of group.children) visit(c);
  for (const m of remove) {
    const geo = (m as THREE.Mesh).geometry;
    m.parent?.remove(m);
    if (!geo.userData.shared) geo.dispose();
  }
  for (const b of buckets.values()) {
    const merged = mergeGeometries(b.geos, false);
    for (const g of b.geos) g.dispose();
    if (!merged) continue;
    const mm = new THREE.Mesh(merged, b.mat);
    mm.layers.mask = b.layers;
    mm.userData.noOutline = b.noOutline;
    mm.userData.bucket = b.tag;
    mm.castShadow = true;
    group.add(mm);
  }
  // Drop now-empty helper groups.
  for (const c of [...group.children]) if (!(c as THREE.Mesh).isMesh && !skip.includes(c) && c.children.length === 0) group.remove(c);
}
