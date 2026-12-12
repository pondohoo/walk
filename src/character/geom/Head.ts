import * as THREE from 'three';
import type { CharacterId } from '../../../shared/protocol.ts';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { ellipsoid, mesh, toon, tube, type V3 } from './Shapes.ts';

/** Shared proportions for the rig (units ≈ metres before per-character scale). */
export interface Anatomy {
  character: CharacterId;
  skin: string;
  skinShade: string;
  hipY: number;
  hipX: number;
  thigh: number;
  shin: number;
  shoulderX: number;
  shoulderY: number;
  upperArm: number;
  forearm: number;
  neckY: number;
  headPivotY: number;
  /** Head centre above the head pivot. */
  headCenter: number;
  /** Torso skin lathe profile [y, rx] in spine space. */
  torso: [number, number][];
  torsoZ: number;
  armR: number;
  legR: number;
  scale: number;
}

export function anatomyFor(character: CharacterId): Anatomy {
  if (character === 'theo') {
    return {
      character,
      skin: '#f2cfb2',
      skinShade: '#d9a58a',
      hipY: 0.9,
      hipX: 0.092,
      thigh: 0.4,
      shin: 0.39,
      shoulderX: 0.205,
      shoulderY: 0.46,
      upperArm: 0.27,
      forearm: 0.24,
      neckY: 0.53,
      headPivotY: 0.63,
      headCenter: 0.27,
      torso: [
        [-0.1, 0.0],
        [-0.09, 0.12],
        [-0.04, 0.165],
        [0.06, 0.168],
        [0.17, 0.162],
        [0.3, 0.178],
        [0.4, 0.19],
        [0.46, 0.182],
        [0.51, 0.13],
        [0.55, 0.06],
        [0.58, 0.0],
      ],
      torsoZ: 0.66,
      armR: 0.057,
      legR: 0.07,
      scale: 1.06,
    };
  }
  return {
    character,
    skin: '#f4d4bd',
    skinShade: '#dfab92',
    hipY: 0.88,
    hipX: 0.088,
    thigh: 0.395,
    shin: 0.38,
    shoulderX: 0.19,
    shoulderY: 0.445,
    upperArm: 0.26,
    forearm: 0.23,
    neckY: 0.52,
    headPivotY: 0.615,
    headCenter: 0.265,
    torso: [
      [-0.1, 0.0],
      [-0.09, 0.125],
      [-0.04, 0.172],
      [0.05, 0.166],
      [0.15, 0.138],
      [0.26, 0.152],
      [0.34, 0.16],
      [0.42, 0.162],
      [0.48, 0.128],
      [0.53, 0.058],
      [0.56, 0.0],
    ],
    torsoZ: 0.68,
    armR: 0.048,
    legR: 0.064,
    scale: 0.95,
  };
}

/** Head shape as a deformation of the unit sphere. Front is +Z. */
export function headSurface(d: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
  let x = d.x * 0.3;
  let y = d.y * 0.315;
  let z = d.z * 0.285;
  if (d.z < 0) z *= 1.08; // fuller cranium at the back
  if (d.y < 0) {
    const t = -d.y;
    // Soft jaw tapering into a small rounded chin.
    x *= 1 - 0.24 * t * t;
    if (d.z > 0) {
      z *= 1 - 0.04 * t;
      y -= 0.018 * t * t * d.z;
    } else {
      z *= 1 - 0.18 * t * t;
    }
  }
  // Slightly flatter face plane, rounder cheeks.
  if (d.z > 0.5) z = 0.5 * 0.285 + (z - 0.5 * 0.285) * 0.78;
  const cheek = Math.exp(-Math.pow((d.y + 0.32) / 0.28, 2)) * Math.max(0, d.z) * Math.abs(d.x);
  x *= 1 + 0.07 * cheek;
  return out.set(x, y, z);
}

export interface HeadParts {
  group: THREE.Group;
  head: THREE.Mesh;
  eyes: THREE.Group[];
}


let headTemplate: THREE.BufferGeometry | null = null;
function headGeometry(): THREE.BufferGeometry {
  if (headTemplate) return headTemplate;
  let g: THREE.BufferGeometry = new THREE.SphereGeometry(1, 56, 40);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  const o = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    headSurface(v, o);
    p.setXYZ(i, o.x, o.y, o.z);
  }
  g.computeVertexNormals();
  g.userData.shared = true;
  headTemplate = g;
  return g;
}

const raycaster = new THREE.Raycaster();
/** Surface point + normal on the face for a given x/y (front projection). */
function facePoint(head: THREE.Mesh, x: number, y: number, lift = 0): { p: THREE.Vector3; n: THREE.Vector3 } {
  raycaster.set(new THREE.Vector3(x, y, 1), new THREE.Vector3(0, 0, -1));
  const hit = raycaster.intersectObject(head, false)[0];
  const p = hit ? hit.point.clone() : new THREE.Vector3(x, y, 0.25);
  // Analytic ellipsoid normal is smoother than the triangle normal.
  const n = new THREE.Vector3(p.x / 0.09, p.y / 0.1, p.z / 0.08).normalize();
  p.addScaledVector(n, lift);
  return { p, n };
}

function onFace(head: THREE.Mesh, pts: [number, number][], lift: number): V3[] {
  return pts.map(([x, y]) => facePoint(head, x, y, lift).p.toArray() as V3);
}

/**
 * Builds a sculpted head (local origin = head centre) with geometric eyes, brows,
 * nose, mouth, ears and blush, styled after the reference photos.
 */
export function buildHead(a: Anatomy): HeadParts {
  const group = new THREE.Group();
  group.name = 'head';
  const skin = toon(a.skin);
  const head = mesh(headGeometry(), skin, group);
  head.name = 'sculpted-head';
  head.updateMatrixWorld(true);

  const theo = a.character === 'theo';
  const browColor = theo ? '#9a7445' : '#3b2b25';
  const lashColor = '#231c1e';
  const irisColor = theo ? '#4a3a2c' : '#2a1d1a';

  // Ears
  for (const side of [-1, 1]) {
    const ear = ellipsoid(group, skin, [side * 0.292, -0.035, -0.015], [0.042, 0.068, 0.032]);
    ear.rotation.y = side * 0.35;
    ellipsoid(group, a.skinShade, [side * 0.304, -0.035, 0.0], [0.022, 0.042, 0.016]);
  }

  // Eyes: soft vertical ovals with a highlight, like painted cels.
  const eyes: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const ex = side * 0.102;
    const ey = -0.03;
    const { p, n } = facePoint(head, ex, ey, 0.002);
    const eye = new THREE.Group();
    eye.position.copy(p);
    eye.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    group.add(eye);
    const white = ellipsoid(eye, '#fbf6ee', [0, 0, 0], [0.037, 0.043, 0.008]);
    white.userData.noOutline = true;
    const iris = ellipsoid(eye, irisColor, [side * 0.004, -0.004, 0.005], [0.027, 0.036, 0.008]);
    iris.userData.noOutline = true;
    const pupil = ellipsoid(eye, '#120d0e', [side * 0.004, -0.006, 0.009], [0.014, 0.019, 0.006]);
    pupil.userData.noOutline = true;
    const glint = ellipsoid(eye, '#ffffff', [side * -0.008, 0.012, 0.014], [0.0085, 0.0105, 0.004]);
    glint.userData.noOutline = true;
    const glint2 = ellipsoid(eye, '#ffffff', [side * 0.01, -0.017, 0.013], [0.004, 0.004, 0.003]);
    glint2.userData.noOutline = true;
    // Upper lash line
    const lash: V3[] = theo
      ? [
          [-side * 0.04, 0.012, 0.008],
          [-side * 0.012, 0.042, 0.012],
          [side * 0.022, 0.04, 0.012],
          [side * 0.042, 0.018, 0.008],
        ]
      : [
          [-side * 0.04, 0.008, 0.008],
          [-side * 0.012, 0.042, 0.012],
          [side * 0.024, 0.04, 0.012],
          [side * 0.046, 0.022, 0.008],
          [side * 0.062, 0.036, 0.004],
        ];
    const lashMesh = tube(eye, lashColor, lash, theo ? 0.0065 : 0.0075, false, 5);
    lashMesh.userData.noOutline = true;
    eyes.push(eye);

    // Brows
    const brow = onFace(
      head,
      [
        [side * 0.055, 0.058],
        [side * 0.1, 0.072],
        [side * 0.148, 0.062],
      ],
      0.004,
    );
    tube(group, browColor, brow, theo ? 0.0085 : 0.0068, false, 5).userData.noOutline = true;

    // Blush
    const cheek = facePoint(head, side * 0.165, -0.1, 0.001);
    const blush = ellipsoid(group, toon('#f2a39b', { transparent: true, opacity: 0.55 }), cheek.p.toArray() as V3, [0.045, 0.026, 0.01]);
    blush.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), cheek.n);
    blush.userData.noOutline = true;
  }

  // Nose: a tiny soft bump with a shaded underside.
  const nose = facePoint(head, 0, -0.085, -0.004);
  const noseMesh = ellipsoid(group, skin, nose.p.toArray() as V3, [0.022, 0.026, 0.022]);
  noseMesh.userData.noOutline = true;
  const nostril = facePoint(head, 0, -0.103, 0.006);
  ellipsoid(group, a.skinShade, nostril.p.toArray() as V3, [0.014, 0.006, 0.006]).userData.noOutline = true;

  // Mouth
  const mouth = onFace(
    head,
    theo
      ? [
          [-0.036, -0.148],
          [0, -0.158],
          [0.036, -0.146],
        ]
      : [
          [-0.03, -0.146],
          [0, -0.155],
          [0.03, -0.146],
        ],
    0.003,
  );
  tube(group, theo ? '#7b4a40' : '#b2505a', mouth, 0.0055, false, 5).userData.noOutline = true;
  if (!theo) {
    const lip = facePoint(head, 0, -0.163, 0.0);
    ellipsoid(group, '#e8908f', lip.p.toArray() as V3, [0.02, 0.008, 0.006]).userData.noOutline = true;
  }

  return { group, head, eyes };
}
