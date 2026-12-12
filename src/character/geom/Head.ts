import * as THREE from 'three';
import type { CharacterId } from '../../../shared/protocol.ts';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { ellipsoid, gridGeometry, mesh, toon, type V3 } from './Shapes.ts';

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
      skin: '#f7b5a3',
      skinShade: '#ce786f',
      hipY: 0.995,
      hipX: 0.092,
      thigh: 0.45,
      shin: 0.435,
      shoulderX: 0.183,
      shoulderY: 0.46,
      upperArm: 0.286,
      forearm: 0.26,
      neckY: 0.53,
      headPivotY: 0.606,
      headCenter: 0.142,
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
      armR: 0.046,
      legR: 0.066,
      scale: 1.06,
    };
  }
  return {
    character,
    skin: '#ffbfba',
    skinShade: '#de7f80',
    hipY: 0.98,
    hipX: 0.088,
    thigh: 0.445,
    shin: 0.43,
    shoulderX: 0.166,
    shoulderY: 0.445,
    upperArm: 0.275,
    forearm: 0.25,
    neckY: 0.52,
    headPivotY: 0.596,
    headCenter: 0.142,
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
    armR: 0.042,
    legR: 0.061,
    scale: 0.98,
  };
}

// Rows from chin to crown. Moving the lower rings forward defines the jaw
// in profile while leaving room behind the chin for the neck pivot.
const profile: [y: number, width: number, front: number, back: number][] = [
  [-0.31, 0, 0.146, 0.146],
  [-0.294, 0.073, 0.191, 0.053],
  [-0.252, 0.139, 0.22, -0.062],
  [-0.174, 0.223, 0.235, -0.177],
  [-0.102, 0.262, 0.248, -0.247],
  [-0.04, 0.274, 0.247, -0.282],
  [0.049, 0.281, 0.258, -0.296],
  [0.155, 0.25, 0.226, -0.265],
  [0.24, 0.181, 0.162, -0.2],
  [0.292, 0.097, 0.082, -0.112],
  [0.31, 0, -0.014, -0.014],
];

function makeHead(): THREE.BufferGeometry {
  const g = gridGeometry(profile.length - 1, 40, (u, v) => {
    const [y, width, front, back] = profile[Math.round(v * (profile.length - 1))];
    const a = (u - 0.5) * 2 * Math.PI;
    const x = Math.sin(a) * width;
    const z = Math.cos(a);
    // Slightly flatten the eye plane and break the cheek into the temples.
    const depth = z > 0 ? z * (1 + 0.24 * (1 - z)) : z;
    return [x, y, (front + back + (front - back) * depth) / 2];
  });
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const head = mergeVertices(g);
  head.computeVertexNormals();
  head.userData.shared = true;
  return head;
}

const headGeometry = makeHead();
type Point = [number, number];

/** Thin, filled strokes laid over the face. Each eye has its own blink pivot. */
function paint(parent: THREE.Group, project: (x: number, y: number, lift: number) => V3) {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const fill = (tint: string, layer: number, points: Point[]): void => {
    const offset = positions.length / 3;
    const color = new THREE.Color(tint);
    for (const [x, y] of points) {
      positions.push(...project(x, y, 0.007 + layer * 0.002));
      colors.push(color.r, color.g, color.b);
    }
    for (const tri of THREE.ShapeUtils.triangulateShape(
      points.map(([x, y]) => new THREE.Vector2(x, y)),
      [],
    )) {
      indices.push(...tri.map((i) => offset + i));
    }
  };
  const finish = (): void => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    const detail = mesh(g, toon('#ffffff', { vertexColors: true, doubleSide: true }), parent);
    detail.userData.noOutline = true;
    detail.castShadow = false;
  };
  return { fill, finish };
}

export function buildHead(a: Anatomy) {
  const group = new THREE.Group();
  group.name = 'head';
  // Keep hats, hair and features in the same local modelling units.
  group.scale.set(0.53, 0.55, 0.55);
  const skin = toon(a.skin);
  const head = mesh(headGeometry, skin, group);
  head.name = 'sculpted-head';
  const theo = a.character === 'theo';
  const eyes: THREE.Group[] = [];
  const ray = new THREE.Raycaster();
  const depth = (x: number, y: number): number => {
    ray.set(new THREE.Vector3(x, y, 1), new THREE.Vector3(0, 0, -1));
    return ray.intersectObject(head, false)[0].point.z;
  };
  const ink = '#261e2b';
  const face = paint(group, (x, y, lift) => [x, y, depth(x, y) + lift]);
  for (const s of [-1, 1]) {
    ellipsoid(group, skin, [s * 0.278, -0.068, 0.004], [0.047, 0.068, 0.04]);
    ellipsoid(group, a.skinShade, [s * 0.297, -0.069, 0.028], [0.019, 0.035, 0.014]);
    const eye = new THREE.Group();
    const ex = s * 0.113;
    const ey = -0.062;
    eye.position.set(ex, ey, depth(ex, ey));
    group.add(eye);
    eyes.push(eye);
    const brush = paint(eye, (x, y, lift) => [s * x, y, depth(ex + s * x, ey + y) - eye.position.z + lift]);
    // Shared outer corners keep the iris tucked under the tapered upper lid.
    brush.fill('#fff5e9', 0, [
      [-0.062, -0.008],
      [-0.026, 0.023],
      [0.021, 0.029],
      [0.059, 0.021],
      [0.028, -0.022],
      [-0.023, -0.027],
    ]);
    brush.fill(ink, 1, [
      [-0.033, 0.021],
      [0.027, 0.026],
      [0.023, -0.012],
      [0.009, -0.026],
      [-0.016, -0.027],
      [-0.031, -0.012],
    ]);
    brush.fill(theo ? '#477175' : '#97514c', 2, [
      [-0.026, -0.011],
      [0.019, -0.008],
      [0.008, -0.022],
      [-0.014, -0.022],
    ]);
    brush.fill('#ffffff', 3, [
      [-0.019, 0.012],
      [-0.006, 0.014],
      [-0.005, 0.002],
      [-0.018, 0],
    ]);
    brush.fill(ink, 4, [
      [-0.069, -0.013],
      [-0.037, 0.024],
      [0.008, 0.042],
      [0.053, 0.036],
      [theo ? 0.071 : 0.086, theo ? 0.036 : 0.053],
      [0.047, 0.003],
      [0.042, 0.015],
      [0.009, 0.02],
      [-0.032, 0.012],
    ]);
    brush.finish();
    const mirror = (pts: Point[]): Point[] => pts.map(([x, y]) => [s * x, y]);
    face.fill(
      theo ? '#76442e' : ink,
      2,
      mirror([
        [0.047, 0.015],
        [0.128, 0.048],
        [0.194, 0.037],
        [0.135, theo ? 0.075 : 0.066],
        [0.057, 0.039],
      ]),
    );
    face.fill(
      theo ? '#f4988b' : '#ff9f9d',
      1,
      mirror([
        [0.131, -0.12],
        [0.165, -0.106],
        [0.207, -0.111],
        [0.183, -0.135],
        [0.155, -0.136],
      ]),
    );
  }

  // A small wedge, continuous with the bridge in profile.
  const nose = new THREE.BufferGeometry();
  nose.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [0, -0.046, 0.245, -0.028, -0.132, 0.239, 0, -0.128, 0.289, 0.028, -0.132, 0.239, 0, -0.15, 0.237],
      3,
    ),
  );
  nose.setIndex([0, 1, 2, 0, 2, 3, 1, 4, 2, 2, 4, 3]);
  nose.computeVertexNormals();
  mesh(nose, skin, group).userData.noOutline = true;
  face.fill('#b66162', 1, [
    [-0.021, -0.132],
    [0.018, -0.14],
    [-0.004, -0.149],
  ]);
  face.fill(theo ? '#804045' : '#9c354a', 2, [
    [-0.054, -0.187],
    [-0.015, -0.194],
    [0.024, -0.193],
    [0.052, -0.18],
    [0.034, -0.201],
    [-0.007, -0.207],
  ]);
  face.finish();
  return { group, head, eyes };
}
