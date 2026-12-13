import * as THREE from 'three';
import type { CharacterId, OutfitState } from '../shared/protocol.ts';
import { CharacterRig, type CharacterAnimationState } from './character/CharacterRig.ts';
import { DEFAULT_OUTFITS, GARMENTS_BY_SLOT } from './character/WardrobeCatalog.ts';
import { ToonPipeline } from './rendering/ToonPipeline.ts';

/**
 * Character lab: renders Theo & Menthy in isolation for look-dev.
 * Query params:
 *   ?view=front|back|side|three   camera angle (default three-quarter)
 *   &pose=fit|idle|walk|run|fly|sit|cast|jump
 *   &zoom=1.0                     camera distance multiplier
 *   &grid=hat|shirt|pants         lineup of every garment in a slot
 *   &theo=hat,shirt,pants&menthy=…  override outfits (ids), colors via &tc=#hex,#hex,#hex
 */
const params = new URLSearchParams(location.search);
const canvas = document.getElementById('lab') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor('#f3e6cf');

const scene = new THREE.Scene();
scene.background = new THREE.Color('#f3e6cf');
const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.3, 300);
const pipeline = new ToonPipeline(renderer, window.innerWidth, window.innerHeight, 1);

scene.add(new THREE.HemisphereLight('#fff3dc', '#b9a58a', 1.55));
const sun = new THREE.DirectionalLight('#fff5dd', 2.1);
sun.position.set(4, 9, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -8;
sun.shadow.camera.right = 8;
sun.shadow.camera.top = 8;
sun.shadow.camera.bottom = -8;
sun.shadow.bias = -0.0005;
scene.add(sun);

const ground = new THREE.Mesh(
  new THREE.CircleGeometry(30, 64),
  new THREE.MeshToonMaterial({ color: '#e8d5b3' }),
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const pose = params.get('pose') ?? 'idle';
const anim: CharacterAnimationState = {
  fitting: pose === 'fit',
  speed: pose === 'walk' ? 4.8 : pose === 'run' ? 7.5 : pose === 'fly' ? 12 : 0,
  flying: pose === 'fly',
  sitting: pose === 'sit',
  grounded: pose !== 'jump' && pose !== 'fly',
  castingTimer: pose === 'cast' ? 10 : 0,
  tiltForward: 0,
  tiltSide: 0,
};

function outfitFor(char: CharacterId): OutfitState {
  const o = { ...DEFAULT_OUTFITS[char] };
  const ids = params.get(char)?.split(',');
  if (ids) [o.hat, o.shirt, o.pants] = [ids[0] || o.hat, ids[1] || o.shirt, ids[2] || o.pants];
  const cols = params.get(char === 'theo' ? 'tc' : 'mc')?.split(',');
  if (cols) [o.hatColor, o.shirtColor, o.pantsColor] = [cols[0] || o.hatColor, cols[1] || o.shirtColor, cols[2] || o.pantsColor];
  return o;
}

const rigs: CharacterRig[] = [];
const grid = params.get('grid') as 'hat' | 'shirt' | 'pants' | null;
const swatches = ['#2c2f36', '#f29eb9', '#6ca875', '#384b7a', '#dc5445', '#eab749', '#6fb6e0', '#f2ead4'];
const spacing = pose === 'fit' ? 1.38 : 1.05;
let span = spacing * 2;
if (grid) {
  const items = GARMENTS_BY_SLOT[grid];
  items.forEach((item, i) => {
    const char: CharacterId = i % 2 === 0 ? 'theo' : 'menthy';
    const o = outfitFor(char);
    (o as unknown as Record<string, string>)[grid] = item.id;
    (o as unknown as Record<string, string>)[`${grid}Color`] = swatches[i % swatches.length];
    const rig = new CharacterRig(char, o, false);
    rig.root.position.x = (i - (items.length - 1) / 2) * spacing;
    scene.add(rig.root);
    rigs.push(rig);
  });
  span = items.length * spacing;
} else {
  (['theo', 'menthy'] as CharacterId[]).forEach((char, i) => {
    const rig = new CharacterRig(char, outfitFor(char), false);
    rig.root.position.x = (i - 0.5) * spacing;
    scene.add(rig.root);
    rigs.push(rig);
  });
}

const view = params.get('view') ?? 'three';
const zoom = Number(params.get('zoom') ?? '1');
const yaw = { front: 0, back: Math.PI, side: Math.PI / 2, three: 0.55 }[view] ?? 0.55;
// Rotate each character in place so profiles never line up behind one another.
for (const rig of rigs) rig.root.rotation.y = -yaw;
const targetY = Number(params.get('ty') ?? (pose === 'sit' ? '0.8' : '1.15'));
function frameLineup(): void {
  const dist = Math.max(4.65, span / (2 * camera.aspect * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))) * zoom;
  camera.position.set(0, targetY + (pose === 'fit' ? 0.14 : 0.35 * zoom + 0.3), dist);
  camera.lookAt(0, targetY, 0);
}
frameLineup();

let last = performance.now();
let frames = 0;
function tick(): void {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  for (const r of rigs) {
    r.update(dt, anim);
    if (params.get('spin')) r.root.rotation.y += dt * 0.6;
  }
  pipeline.render(scene, camera);
  frames++;
  if (frames === 40) document.title = 'ready';
  requestAnimationFrame(tick);
}
tick();

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  pipeline.resize(window.innerWidth, window.innerHeight, 1);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  frameLineup();
});
