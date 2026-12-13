import * as THREE from 'three';
import type { CharacterId } from '../../../shared/protocol.ts';
import { curve, gridGeometry, mesh, smoothstep, sweepGeometry, toon, type V3 } from './Shapes.ts';

const sand = '#d89a58';
const chestnut = '#342432';

/** One continuous mass behind the part and ear line, including the nape. */
function cap(root: THREE.Group, theo: boolean): void {
  const g = gridGeometry(
    12,
    48,
    (u, v) => {
      const a = (u - 0.5) * Math.PI * 2;
      const side = smoothstep(Math.abs(a), 0.52, 1.55);
      const back = smoothstep(Math.abs(a), 1.42, 2.45);
      const edge = 1.26 + side * 0.32 + back * 0.95 + 0.06 * Math.sin(7 * a);
      const theta = v * edge;
      const wave = theo ? 0.033 * Math.cos(9 * a + 3 * v) + 0.028 * Math.cos(17 * a - v) : 0;
      const r = Math.sin(theta) * (1 + wave);
      return [0.314 * r * Math.sin(a), 0.355 * Math.cos(theta), 0.329 * r * Math.cos(a) - 0.026];
    },
    true,
  );
  mesh(g, toon(theo ? sand : chestnut, { doubleSide: true }), root);
}

/** Broad ribbon-like locks taper to a point. Keep the cross-section facing out. */
function lock(
  parent: THREE.Group,
  points: V3[],
  width: number,
  color: string,
  out: V3 = [0, 0, 1],
  tip?: string,
  crown = false,
): void {
  const start = new THREE.Color(color);
  const end = new THREE.Color(tip ?? color);
  const g = sweepGeometry(curve(points), (t) => width * (0.64 + 0.42 * Math.sin(Math.PI * t)) * (1 - t ** 3), {
    rows: points.length * 3,
    sides: 8,
    flatten: 0.48,
    up: new THREE.Vector3(...out),
    colorAt: (t) => start.clone().lerp(end, smoothstep(t, 0.36, 0.87)),
  });
  const piece = mesh(g, toon('#ffffff', { vertexColors: true }), parent);
  piece.userData.crown = crown;
}

function theoHair(root: THREE.Group): void {
  const gold = '#edb562';
  const light = '#ffcb78';
  // Stagger the waves so they read as a tousled silhouette from above, too.
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const h = 0.344 + 0.039 * Math.cos(i * 2.8);
    const p = (r: number, y: number, twist: number): V3 => [r * Math.sin(a + twist), y, r * Math.cos(a + twist) - 0.023];
    lock(
      root,
      [p(0.024, 0.322, -0.35), p(0.139, h, -0.32), p(0.272, 0.238, 0), p(0.325, 0.134, 0.02), p(0.33, 0.066, 0.25)],
      0.104,
      i % 3 ? gold : '#e5a75d',
      [Math.sin(a), 0.7, Math.cos(a)],
      undefined,
      true,
    );
    if (i >= 3 && i <= 9) {
      const y = -0.03 - 0.19 * Math.sin(((i - 3) * Math.PI) / 6);
      lock(
        root,
        [p(0.267, 0.158, -0.26), p(0.316, 0.084, -0.16), p(0.305, y + 0.054, 0.09), p(0.332, y + 0.022, 0.29)],
        0.099,
        i % 2 ? sand : '#df9f55',
        [Math.sin(a), 0, Math.cos(a)],
      );
    }
  }
  for (const s of [-1, 1]) {
    lock(
      root,
      [
        [s * 0.18, 0.209, 0.183],
        [s * 0.276, 0.157, 0.157],
        [s * 0.318, 0.056, 0.117],
        [s * 0.292, 0.012, 0.118],
        [s * 0.268, 0.041, 0.125],
      ],
      0.064,
      gold,
      [s, 0, 0.8],
    );
  }
  lock(
    root,
    [
      [-0.075, 0.29, 0.159],
      [-0.187, 0.224, 0.225],
      [-0.255, 0.099, 0.183],
      [-0.229, -0.043, 0.171],
    ],
    0.083,
    sand,
  );
  lock(
    root,
    [
      [0.079, 0.314, 0.14],
      [-0.039, 0.25, 0.26],
      [-0.183, 0.127, 0.281],
      [-0.275, 0.074, 0.213],
      [-0.345, 0.102, 0.151],
    ],
    0.106,
    gold,
  );
  lock(
    root,
    [
      [0.16, 0.271, 0.16],
      [0.082, 0.203, 0.292],
      [-0.028, 0.148, 0.321],
      [-0.091, 0.055, 0.302],
      [-0.156, 0.024, 0.254],
    ],
    0.092,
    light,
  );
  lock(
    root,
    [
      [0.115, 0.278, 0.175],
      [0.209, 0.208, 0.225],
      [0.25, 0.086, 0.19],
      [0.311, 0.064, 0.144],
      [0.362, 0.136, 0.09],
    ],
    0.094,
    gold,
  );
  lock(
    root,
    [
      [0.14, 0.24, 0.23],
      [0.147, 0.15, 0.271],
      [0.07, 0.056, 0.294],
      [0.028, 0.045, 0.268],
    ],
    0.054,
    '#e7a453',
  );
  // Hooked ends break up the fringe and crown.
  lock(
    root,
    [
      [-0.245, 0.155, 0.228],
      [-0.216, 0.095, 0.272],
      [-0.152, 0.051, 0.314],
      [-0.106, 0.081, 0.323],
      [-0.126, 0.118, 0.326],
      [-0.158, 0.105, 0.328],
    ],
    0.037,
    '#f6c373',
  );
  lock(
    root,
    [
      [0.073, 0.183, 0.303],
      [0.099, 0.115, 0.31],
      [0.061, 0.051, 0.322],
      [0.008, 0.058, 0.322],
      [-0.001, 0.095, 0.322],
      [0.019, 0.106, 0.318],
    ],
    0.04,
    gold,
  );
  lock(
    root,
    [
      [-0.104, 0.331, 0.021],
      [-0.082, 0.389, 0.078],
      [-0.014, 0.414, 0.081],
      [0.044, 0.385, 0.078],
      [0.076, 0.342, 0.101],
    ],
    0.042,
    light,
    [0, 0, 1],
    undefined,
    true,
  );
  lock(
    root,
    [
      [0.127, 0.285, 0.123],
      [0.218, 0.344, 0.103],
      [0.272, 0.305, 0.117],
      [0.234, 0.269, 0.155],
    ],
    0.053,
    gold,
    [0, 0, 1],
    undefined,
    true,
  );
}

function menthyHair(root: THREE.Group, back: THREE.Group): void {
  // A continuous underlayer prevents gaps between the moving lengths.
  const curtain = gridGeometry(
    16,
    32,
    (u, t) => {
      const a = u * Math.PI * 2;
      const wave = Math.cos(5 * a + 3 * t);
      const w = 0.295 + 0.019 * Math.sin(8 * t) - 0.026 * t;
      return [
        Math.sin(a) * w,
        0.084 - t * (1.02 + 0.047 * wave),
        -0.18 - 0.23 * smoothstep(t, 0.1, 0.64) + Math.cos(a) * (0.168 - t * 0.097) + 0.03 * wave * t,
      ];
    },
    true,
  );
  const colors: number[] = [];
  for (let i = 0; i < curtain.attributes.uv.count; i++) {
    const t = curtain.attributes.uv.getY(i);
    const c = new THREE.Color(chestnut).lerp(new THREE.Color('#c28655'), smoothstep(t, 0.33, 0.91));
    colors.push(c.r, c.g, c.b);
  }
  curtain.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  mesh(curtain, toon('#ffffff', { vertexColors: true, doubleSide: true }), back);
  for (let i = -3; i <= 3; i++) {
    const x = i * 0.087;
    const z = 0.096 * (i / 3) ** 2;
    lock(
      back,
      [
        [x * 0.64, 0.179, -0.264 + z],
        [x, -0.087, -0.345 + z],
        [x * 0.91, -0.405, -0.425 + z],
        [x + 0.025, -0.74, -0.493 + z],
        [x * 1.11 - 0.025, -1.045 + 0.065 * Math.sin(i * 3.8), -0.44 + z],
      ],
      0.088,
      chestnut,
      [0, 0, -1],
      i % 2 ? '#eab876' : '#f0c78d',
    );
  }
  for (const s of [-1, 1]) {
    lock(
      back,
      [
        [s * 0.176, 0.196, -0.141],
        [s * 0.296, 0.008, -0.117],
        [s * 0.285, -0.252, -0.19],
        [s * 0.326, -0.615, -0.344],
        [s * 0.27, -0.906, -0.37],
        [s * 0.325, -0.995, -0.324],
      ],
      0.094,
      chestnut,
      [s, 0, 0],
      '#f6cc8c',
    );
    lock(
      root,
      [
        [0.076, 0.285, 0.142],
        [s * 0.207, 0.205, 0.169],
        [s * 0.284, 0.005, 0.104],
        [s * 0.25, -0.219, 0.16],
        [s * 0.206, -0.43, 0.226],
        [s * 0.239, -0.631, 0.293],
        [s * 0.17, -0.783, 0.282],
      ],
      0.062,
      chestnut,
      [s * 0.45, 0, 1],
      '#efbf7e',
    );
  }
  // Side part with a stepped fringe, leaving both brows partly visible.
  lock(
    root,
    [
      [0.106, 0.259, 0.159],
      [0.023, 0.259, 0.226],
      [-0.135, 0.145, 0.269],
      [-0.229, 0.076, 0.18],
      [-0.293, -0.061, 0.105],
    ],
    0.115,
    '#402d3b',
  );
  lock(
    root,
    [
      [0.104, 0.234, 0.19],
      [0.052, 0.153, 0.293],
      [-0.044, 0.083, 0.303],
      [-0.168, 0.008, 0.244],
    ],
    0.056,
    '#402d3b',
  );
  lock(
    root,
    [
      [0.089, 0.271, 0.144],
      [0.171, 0.205, 0.226],
      [0.225, 0.096, 0.205],
      [0.297, 0.017, 0.127],
    ],
    0.086,
    '#402d3b',
  );
}

export function buildHair(character: CharacterId, root: THREE.Group, back: THREE.Group): void {
  cap(root, character === 'theo');
  if (character === 'theo') theoHair(root);
  else menthyHair(root, back);
  for (const s of character === 'theo' ? [-1] : [-1, 1]) {
    const hoop = mesh(new THREE.TorusGeometry(0.031, 0.007, 6, 14), toon('#ffdf96'), root, [s * 0.296, -0.144, 0.025]);
    hoop.rotation.y = s * 0.78;
  }
}
