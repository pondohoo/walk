import * as THREE from 'three';
import type { ComboId, ElementType } from '../../shared/protocol.ts';
import {
  PLANET_RADIUS,
  alignObjectOnPlanet,
  buildSurfaceBasis,
  geodesicDistance,
  latLonToDir,
  parallelTransport,
} from '../math/SphereMath.ts';
import { createToonMaterial, createUnlitMaterial } from '../rendering/ToonMaterial.ts';
import { PlanetTerrain, WATER_RADIUS, sampleTerrain } from './PlanetTerrain.ts';

export type MonsterKind = 'oni' | 'lantern-ghost' | 'slime' | 'kaiju';

export interface NpcEntity {
  id: string;
  name: string;
  line: string;
  panicLine: string;
  kind: 'human' | 'shiba' | 'cat' | 'deer' | 'capybara';
  group: THREE.Group;
  up: THREE.Vector3;
  homeDir: THREE.Vector3;
  forward: THREE.Vector3;
  radius: number;
  wanderRadius: number;
  wanderSpeed: number;
  phase: number;
  panicTimer: number;
  bubbleSprite: THREE.Sprite;
  bubbleVisible: boolean;
}

export interface MonsterEntity {
  id: string;
  name: string;
  kind: MonsterKind;
  isBoss: boolean;
  isTemporary: boolean;
  group: THREE.Group;
  bodyGroup: THREE.Group;
  iceBlock: THREE.Mesh;
  hpSprite: THREE.Sprite;
  up: THREE.Vector3;
  homeDir: THREE.Vector3;
  forward: THREE.Vector3;
  radius: number;
  radialVel: number;
  knockbackDir: THREE.Vector3;
  knockbackSpeed: number;
  hitRadius: number;
  height: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnTimer: number;
  aura: ElementType | null;
  auraTimer: number;
  frozenTimer: number;
  stunTimer: number;
  flashTimer: number;
  phase: number;
  moveSpeed: number;
  debrisColors: string[];
}

export interface MonsterDamageResult {
  monster: MonsterEntity;
  damage: number;
  killed: boolean;
  reaction?: ComboId;
  worldPos: THREE.Vector3;
}

const AURA_ICON: Record<ElementType, string> = {
  fire: '🔥',
  water: '💧',
  volt: '⚡',
  frost: '❄️',
};

function makeSpeechTexture(title: string, text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 148;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 148);

  ctx.fillStyle = '#fbf7ec';
  ctx.strokeStyle = '#1f2a2e';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.roundRect(14, 10, 484, 104, 24);
  ctx.fill();
  ctx.stroke();

  // Speech pointer
  ctx.beginPath();
  ctx.moveTo(234, 112);
  ctx.lineTo(256, 140);
  ctx.lineTo(278, 112);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#d9534f';
  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, 40);

  ctx.fillStyle = '#1f2a2e';
  ctx.font = 'bold 21px system-ui, sans-serif';
  ctx.fillText(text.slice(0, 44), 256, 80);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeHpBarTexture(
  name: string,
  hp: number,
  maxHp: number,
  aura: ElementType | null,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 76;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 76);

  ctx.fillStyle = 'rgba(31,42,46,0.88)';
  ctx.beginPath();
  ctx.roundRect(12, 6, 232, 62, 14);
  ctx.fill();

  const label = aura ? `${AURA_ICON[aura]} ${name}` : name;
  ctx.fillStyle = '#faf6eb';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 25);

  // Bar background
  ctx.fillStyle = '#2d3740';
  ctx.beginPath();
  ctx.roundRect(26, 42, 204, 16, 8);
  ctx.fill();

  const pct = THREE.MathUtils.clamp(hp / Math.max(1, maxHp), 0, 1);
  ctx.fillStyle = pct > 0.5 ? '#59d185' : pct > 0.25 ? '#f5c342' : '#f25757';
  if (pct > 0) {
    ctx.beginPath();
    ctx.roundRect(26, 42, Math.max(12, 204 * pct), 16, 8);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildHumanNpcMesh(
  shirtHex: string,
  pantsHex: string,
  hairHex: string,
  hatKind: 'headband' | 'cap' | 'none' | 'bun',
): THREE.Group {
  const g = new THREE.Group();
  const skinMat = createToonMaterial('#f4d2b6');
  const shirtMat = createToonMaterial(shirtHex);
  const pantsMat = createToonMaterial(pantsHex);
  const hairMat = createToonMaterial(hairHex);
  const eyeMat = createToonMaterial('#1f2a2e');

  const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.72, 8), pantsMat);
  legs.position.y = 0.36;
  legs.castShadow = true;

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.22, 0.68, 8), shirtMat);
  torso.position.y = 1.02;
  torso.castShadow = true;

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 12, 10), skinMat);
  head.position.y = 1.62;
  head.castShadow = true;

  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.285, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat);
  hair.position.y = 1.66;

  for (const ex of [-0.09, 0.09]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), eyeMat);
    eye.position.set(ex, 1.62, 0.24);
    g.add(eye);
  }

  for (const sx of [-0.3, 0.3]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.36, 4, 6), shirtMat);
    arm.position.set(sx, 1.02, 0);
    arm.rotation.z = sx > 0 ? 0.16 : -0.16;
    g.add(arm);
  }

  if (hatKind === 'headband') {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.045, 6, 12), createToonMaterial('#f7f4e9'));
    band.rotation.x = Math.PI * 0.5;
    band.position.y = 1.74;
    g.add(band);
  } else if (hatKind === 'cap') {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.26, 0.14, 10), createToonMaterial('#2a3e5c'));
    cap.position.y = 1.88;
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.24), createToonMaterial('#1f2a2e'));
    brim.position.set(0, 1.82, 0.24);
    g.add(cap, brim);
  } else if (hatKind === 'bun') {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), hairMat);
    bun.position.set(0, 1.86, -0.14);
    g.add(bun);
  }

  g.add(legs, torso, head, hair);
  return g;
}

function buildAnimalMesh(kind: 'shiba' | 'cat' | 'deer' | 'capybara'): THREE.Group {
  const g = new THREE.Group();
  const eyeMat = createToonMaterial('#1f2a2e');

  if (kind === 'capybara') {
    const fur = createToonMaterial('#9c704c');
    const nose = createToonMaterial('#5c4132');
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.46, 10, 8), fur);
    body.scale.set(0.95, 0.8, 1.35);
    body.position.y = 0.38;
    body.castShadow = true;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.36, 0.52), fur);
    head.position.set(0, 0.72, 0.42);
    head.castShadow = true;
    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.22, 0.22), nose);
    snout.position.set(0, 0.66, 0.68);
    // Iconic Japanese onsen yuzu orange balanced on head!
    const yuzu = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), createToonMaterial('#f5a623'));
    yuzu.position.set(0, 1.0, 0.42);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, 0.14), createToonMaterial('#5fa862'));
    leaf.position.set(0.05, 1.12, 0.42);
    for (const ex of [-0.14, 0.14]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.025, 0.04), eyeMat);
      eye.position.set(ex, 0.78, 0.68);
      g.add(eye);
    }
    g.add(body, head, snout, yuzu, leaf);
    return g;
  }

  if (kind === 'deer') {
    const coat = createToonMaterial('#b88352');
    const belly = createToonMaterial('#efe4cd');
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.44, 0.92), coat);
    body.position.y = 0.78;
    body.castShadow = true;
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.56, 6), coat);
    neck.position.set(0, 1.15, 0.36);
    neck.rotation.x = 0.25;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.4), coat);
    head.position.set(0, 1.44, 0.5);
    const tail = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 6), belly);
    tail.position.set(0, 0.88, -0.48);
    for (const [lx, lz] of [[-0.14, 0.32], [0.14, 0.32], [-0.14, -0.32], [0.14, -0.32]]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.62, 6), coat);
      leg.position.set(lx, 0.31, lz);
      g.add(leg);
    }
    for (const ex of [-0.1, 0.1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.18, 4), coat);
      ear.position.set(ex * 1.4, 1.6, 0.4);
      ear.rotation.z = ex > 0 ? -0.45 : 0.45;
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 6), eyeMat);
      eye.position.set(ex, 1.47, 0.68);
      g.add(ear, eye);
    }
    g.add(body, neck, head, tail);
    return g;
  }

  // Shiba Inu or Calico Cat
  const mainCol = kind === 'shiba' ? '#e39d4b' : '#f2ede0';
  const accentCol = kind === 'shiba' ? '#f8f0dc' : '#e08543';
  const mainMat = createToonMaterial(mainCol);
  const accentMat = createToonMaterial(accentCol);
  const scale = kind === 'shiba' ? 1.0 : 0.78;

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.34, 0.66), mainMat);
  body.position.y = 0.4;
  body.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), mainMat);
  head.position.set(0, 0.66, 0.34);
  head.castShadow = true;
  const snout = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), accentMat);
  snout.position.set(0, 0.6, 0.54);
  const tail = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.055, 6, 8, Math.PI * 1.3), accentMat);
  tail.position.set(0, 0.56, -0.35);

  for (const [lx, lz] of [[-0.12, 0.22], [0.12, 0.22], [-0.12, -0.22], [0.12, -0.22]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.28, 6), accentMat);
    leg.position.set(lx, 0.14, lz);
    g.add(leg);
  }
  for (const ex of [-0.11, 0.11]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.18, 4), mainMat);
    ear.position.set(ex * 1.2, 0.9, 0.3);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), eyeMat);
    eye.position.set(ex, 0.69, 0.55);
    g.add(ear, eye);
  }
  g.add(body, head, snout, tail);
  g.scale.setScalar(scale);
  return g;
}

function buildMonsterMesh(kind: MonsterKind, variant = 0): {
  bodyGroup: THREE.Group;
  hitRadius: number;
  height: number;
  debrisColors: string[];
} {
  const bodyGroup = new THREE.Group();
  const eyeWhite = createUnlitMaterial('#fffdf5');
  const pupilMat = createToonMaterial('#1c2026');

  if (kind === 'oni') {
    const skinCol = variant % 2 === 0 ? '#de4c42' : '#4a7cc7';
    const skinMat = createToonMaterial(skinCol);
    const hornMat = createToonMaterial('#f5e5b8');
    const clothMat = createToonMaterial('#f0c34e');
    const clubMat = createToonMaterial('#495059');

    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.68, 10, 8), skinMat);
    torso.scale.set(1.05, 1.15, 0.9);
    torso.position.y = 1.15;
    torso.castShadow = true;

    const loin = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.66, 0.42, 10), clothMat);
    loin.position.y = 0.65;

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), skinMat);
    head.position.y = 2.02;
    head.castShadow = true;

    for (const sx of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.38, 6), hornMat);
      horn.position.set(sx * 0.22, 2.42, 0.1);
      horn.rotation.z = -sx * 0.25;
      bodyGroup.add(horn);

      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 6, 6), eyeWhite);
      eye.position.set(sx * 0.16, 2.06, 0.38);
      const pup = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), pupilMat);
      pup.position.set(sx * 0.16, 2.06, 0.45);
      bodyGroup.add(eye, pup);

      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.56, 6), skinMat);
      leg.position.set(sx * 0.28, 0.28, 0);
      bodyGroup.add(leg);

      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.52, 4, 6), skinMat);
      arm.position.set(sx * 0.8, 1.25, 0.15);
      arm.rotation.z = sx * 0.35;
      bodyGroup.add(arm);
    }

    // Spiked kanabo club
    const club = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.08, 1.35, 7), clubMat);
    club.position.set(0.95, 1.55, 0.55);
    club.rotation.x = 0.55;
    club.castShadow = true;

    bodyGroup.add(torso, loin, head, club);
    return { bodyGroup, hitRadius: 1.35, height: 2.6, debrisColors: [skinCol, '#f0c34e', '#f5e5b8'] };
  }

  if (kind === 'lantern-ghost') {
    const bodyMat = createToonMaterial('#f06449', { emissive: '#ff8a5b', emissiveIntensity: 0.25 });
    const capMat = createToonMaterial('#232830');
    const tongueMat = createToonMaterial('#ff7aa2');

    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.58, 10, 8), bodyMat);
    lantern.scale.set(1, 1.38, 1);
    lantern.position.y = 1.25;
    lantern.castShadow = true;

    const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.16, 8), capMat);
    topCap.position.y = 2.02;
    const botCap = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.3, 0.16, 8), capMat);
    botCap.position.y = 0.48;

    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), eyeWhite);
    eye.position.set(0, 1.48, 0.46);
    const pup = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), pupilMat);
    pup.position.set(0, 1.48, 0.66);

    const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.58, 0.1), tongueMat);
    tongue.position.set(0, 0.85, 0.56);
    tongue.rotation.x = -0.35;

    bodyGroup.add(lantern, topCap, botCap, eye, pup, tongue);
    return { bodyGroup, hitRadius: 1.15, height: 2.2, debrisColors: ['#f06449', '#ffe38c', '#ff7aa2'] };
  }

  if (kind === 'slime') {
    const iceMat = createToonMaterial('#8be5f5', { emissive: '#5ac8e8', emissiveIntensity: 0.18 });
    const blob = new THREE.Mesh(new THREE.SphereGeometry(0.68, 12, 10), iceMat);
    blob.scale.set(1.15, 0.88, 1.15);
    blob.position.y = 0.56;
    blob.castShadow = true;

    for (const ex of [-0.22, 0.22]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), pupilMat);
      eye.position.set(ex, 0.68, 0.64);
      bodyGroup.add(eye);
    }
    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.42, 5), createToonMaterial('#e8fbff'));
    crown.position.y = 1.22;

    bodyGroup.add(blob, crown);
    return { bodyGroup, hitRadius: 1.15, height: 1.5, debrisColors: ['#8be5f5', '#e8fbff', '#62b6cb'] };
  }

  // MINI-KAIJU BOSS (4.4m spiky adorable-menacing Godzilla-jr!)
  const kaijuMat = createToonMaterial('#3a7d6c');
  const bellyMat = createToonMaterial('#d9d6a3');
  const spikeMat = createToonMaterial('#5ce6ff', { emissive: '#3cd0ff', emissiveIntensity: 0.5 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(1.35, 12, 10), kaijuMat);
  body.scale.set(1.05, 1.32, 1.0);
  body.position.y = 1.95;
  body.castShadow = true;

  const belly = new THREE.Mesh(new THREE.SphereGeometry(1.02, 10, 8), bellyMat);
  belly.scale.set(0.9, 1.15, 0.55);
  belly.position.set(0, 1.85, 0.82);

  const head = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.05, 1.48), kaijuMat);
  head.position.set(0, 3.68, 0.35);
  head.castShadow = true;

  const jaw = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.36, 1.25), bellyMat);
  jaw.position.set(0, 3.12, 0.45);

  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.72, 2.6, 7), kaijuMat);
  tail.rotation.x = -Math.PI * 0.42;
  tail.position.set(0, 1.15, -1.85);
  tail.castShadow = true;

  // Glowing dorsal energy spikes down back & tail!
  for (let s = 0; s < 5; s++) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.78 - s * 0.06, 4), spikeMat);
    spike.position.set(0, 3.7 - s * 0.58, -0.58 - s * 0.38);
    spike.rotation.x = -0.65;
    bodyGroup.add(spike);
  }

  for (const sx of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.46, 1.05, 8), kaijuMat);
    leg.position.set(sx * 0.72, 0.52, 0.1);
    leg.castShadow = true;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.85), kaijuMat);
    arm.position.set(sx * 1.15, 2.45, 0.75);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), createUnlitMaterial('#ffe066'));
    eye.position.set(sx * 0.46, 3.85, 1.05);
    const pup = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), pupilMat);
    pup.position.set(sx * 0.46, 3.85, 1.18);
    bodyGroup.add(leg, arm, eye, pup);
  }

  bodyGroup.add(body, belly, head, jaw, tail);
  return {
    bodyGroup,
    hitRadius: 2.35,
    height: 4.5,
    debrisColors: ['#3a7d6c', '#5ce6ff', '#ffe066', '#d9d6a3'],
  };
}

export function resolveElementReaction(
  existing: ElementType,
  incoming: ElementType,
): ComboId | undefined {
  if (existing === incoming) return undefined;
  const pair = new Set<ElementType>([existing, incoming]);
  if (pair.has('fire') && pair.has('water')) return 'steam-burst';
  if (pair.has('fire') && pair.has('volt')) return 'plasma-overload';
  if (pair.has('water') && pair.has('volt')) return 'electro-surge';
  if (pair.has('water') && pair.has('frost')) return 'deep-freeze';
  if (pair.has('fire') && pair.has('frost')) return 'thermal-shatter';
  if (pair.has('volt') && pair.has('frost')) return 'superconduct-nova';
  return undefined;
}

export class EntitiesSystem {
  readonly root = new THREE.Group();
  readonly npcs: NpcEntity[] = [];
  readonly monsters: MonsterEntity[] = [];

  private readonly terrain: PlanetTerrain;
  private time = 0;
  private tempCounter = 0;

  constructor(scene: THREE.Scene, terrain: PlanetTerrain) {
    this.terrain = terrain;
    scene.add(this.root);
    this.spawnInitialNpcs();
    this.spawnInitialMonsters();
  }

  private spawnInitialNpcs(): void {
    const specs: {
      id: string;
      name: string;
      line: string;
      panicLine: string;
      kind: NpcEntity['kind'];
      lat: number;
      lon: number;
      wanderRadius: number;
      wanderSpeed: number;
      shirt?: string;
      pants?: string;
      hair?: string;
      hat?: 'headband' | 'cap' | 'none' | 'bun';
    }[] = [
      {
        id: 'npc-kenji',
        name: 'Chef Kenji',
        line: 'Sit on a ramen stool to stamp your log!',
        panicLine: 'HEY!! Watch my broth!!',
        kind: 'human',
        lat: 4.9,
        lon: -8.6,
        wanderRadius: 0.4,
        wanderSpeed: 0,
        shirt: '#f7f4e9',
        pants: '#2f3a45',
        hair: '#22262c',
        hat: 'headband',
      },
      {
        id: 'npc-taro',
        name: 'Stationmaster Taro',
        line: 'Press R near the Enoden train to ride!',
        panicLine: 'Mind the yellow safety line!!',
        kind: 'human',
        lat: -10.8,
        lon: 16.8,
        wanderRadius: 0.8,
        wanderSpeed: 0.35,
        shirt: '#324b73',
        pants: '#243145',
        hair: '#3a3532',
        hat: 'cap',
      },
      {
        id: 'npc-hana',
        name: 'Miko Hana',
        line: 'Mix Fire + Water or Volt + Frost on yokai!',
        panicLine: 'The kami spirits are awakening!',
        kind: 'human',
        lat: 9.2,
        lon: 89.2,
        wanderRadius: 1.2,
        wanderSpeed: 0.45,
        shirt: '#faf6eb',
        pants: '#dc4b3e',
        hair: '#1e2128',
        hat: 'bun',
      },
      {
        id: 'npc-mei',
        name: 'Tea Master Mei',
        line: 'Theo & Menthy drew the cutest guestbook!',
        panicLine: 'Oh my, elemental tea party!!',
        kind: 'human',
        lat: 8.8,
        lon: -162.5,
        wanderRadius: 1.0,
        wanderSpeed: 0.35,
        shirt: '#7ca880',
        pants: '#4b6b52',
        hair: '#252328',
        hat: 'bun',
      },
      {
        id: 'npc-commuter-1',
        name: 'Yuki',
        line: 'There’s a lucky cat on the Arcade roof!',
        panicLine: 'WHOA!! SUPERPOWERS?!',
        kind: 'human',
        lat: 1.5,
        lon: 4.5,
        wanderRadius: 4.5,
        wanderSpeed: 1.25,
        shirt: '#e8a855',
        pants: '#34414f',
        hair: '#2a2420',
        hat: 'none',
      },
      {
        id: 'npc-commuter-2',
        name: 'Ren',
        line: 'Try pressing M for mini-games!',
        panicLine: 'SUGOI!! Do that combo again!',
        kind: 'human',
        lat: 14.5,
        lon: -2.0,
        wanderRadius: 4.0,
        wanderSpeed: 1.15,
        shirt: '#6ea8cf',
        pants: '#2c333d',
        hair: '#3b2d26',
        hat: 'none',
      },
      {
        id: 'npc-tourist',
        name: 'Aoi',
        line: 'Collect all 10 tourist benches on the globe!',
        panicLine: 'Wait let me get a photo!!',
        kind: 'human',
        lat: -4.0,
        lon: 174.0,
        wanderRadius: 3.5,
        wanderSpeed: 1.05,
        shirt: '#f29eb9',
        pants: '#465466',
        hair: '#2a2224',
        hat: 'bun',
      },
      {
        id: 'npc-capybara',
        name: 'Yuzu Capybara',
        line: '♪ warm volcanic steam vibes ♪',
        panicLine: '*unbothered yuzu splash*',
        kind: 'capybara',
        lat: 58.6,
        lon: 17.5,
        wanderRadius: 0.2,
        wanderSpeed: 0,
      },
      {
        id: 'npc-shiba',
        name: 'Mochi the Shiba',
        line: 'Bork! Smash crates for hidden loot!',
        panicLine: 'BORK BORK!! ✨',
        kind: 'shiba',
        lat: -1.5,
        lon: -3.2,
        wanderRadius: 4.2,
        wanderSpeed: 1.65,
      },
      {
        id: 'npc-cat',
        name: 'Mikan the Cat',
        line: 'Mrrrow~ zap that red vending machine!',
        panicLine: 'HISSSS! *zoomies*',
        kind: 'cat',
        lat: -5.2,
        lon: -11.0,
        wanderRadius: 2.5,
        wanderSpeed: 1.1,
      },
      {
        id: 'npc-deer-1',
        name: 'Nara Deer',
        line: '*polite bow for crackers*',
        panicLine: '*graceful leap!*',
        kind: 'deer',
        lat: 4.0,
        lon: 108.0,
        wanderRadius: 3.6,
        wanderSpeed: 1.0,
      },
      {
        id: 'npc-deer-2',
        name: 'Fawn',
        line: '*happy ear wiggle*',
        panicLine: '*boing boing!*',
        kind: 'deer',
        lat: 16.0,
        lon: 105.0,
        wanderRadius: 3.6,
        wanderSpeed: 1.1,
      },
    ];

    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      const group = new THREE.Group();
      const visual =
        s.kind === 'human'
          ? buildHumanNpcMesh(s.shirt!, s.pants!, s.hair!, s.hat!)
          : buildAnimalMesh(s.kind);
      group.add(visual);

      const bubbleMat = new THREE.SpriteMaterial({
        map: makeSpeechTexture(s.name, s.line),
        transparent: true,
        depthTest: true,
        depthWrite: false,
      });
      const bubbleSprite = new THREE.Sprite(bubbleMat);
      bubbleSprite.position.set(0, s.kind === 'human' ? 2.48 : 1.82, 0);
      bubbleSprite.scale.set(2.15, 0.62, 1);
      bubbleSprite.visible = false;
      bubbleSprite.userData.noOutline = true;
      group.add(bubbleSprite);

      const dir = latLonToDir(s.lat, s.lon);
      const r = Math.max(sampleTerrain(dir).radius, WATER_RADIUS + 0.06);
      const basis = buildSurfaceBasis(dir);
      alignObjectOnPlanet(group, dir, r, i * 0.9);
      this.root.add(group);

      this.npcs.push({
        id: s.id,
        name: s.name,
        line: s.line,
        panicLine: s.panicLine,
        kind: s.kind,
        group,
        up: dir.clone(),
        homeDir: dir.clone(),
        forward: basis.forward.clone(),
        radius: r,
        wanderRadius: s.wanderRadius,
        wanderSpeed: s.wanderSpeed,
        phase: i * 1.37,
        panicTimer: 0,
        bubbleSprite,
        bubbleVisible: false,
      });
    }
  }

  private spawnInitialMonsters(): void {
    const configs: {
      id: string;
      name: string;
      kind: MonsterKind;
      lat: number;
      lon: number;
      hp: number;
      speed: number;
      variant: number;
    }[] = [
      { id: 'mon-oni-0', name: 'Crimson Oni', kind: 'oni', lat: 18, lon: 34, hp: 110, speed: 2.3, variant: 0 },
      { id: 'mon-oni-1', name: 'Indigo Oni', kind: 'oni', lat: 24, lon: 70, hp: 110, speed: 2.3, variant: 1 },
      { id: 'mon-oni-2', name: 'Shrine Oni', kind: 'oni', lat: -8, lon: 84, hp: 110, speed: 2.2, variant: 0 },
      { id: 'mon-ghost-0', name: 'Chochin Yokai', kind: 'lantern-ghost', lat: 14, lon: -32, hp: 80, speed: 2.6, variant: 0 },
      { id: 'mon-ghost-1', name: 'Canal Yokai', kind: 'lantern-ghost', lat: -4, lon: 152, hp: 80, speed: 2.6, variant: 1 },
      { id: 'mon-ghost-2', name: 'Bamboo Yokai', kind: 'lantern-ghost', lat: 20, lon: 128, hp: 80, speed: 2.5, variant: 0 },
      { id: 'mon-slime-0', name: 'Yuki Slime', kind: 'slime', lat: 52, lon: -24, hp: 85, speed: 2.1, variant: 0 },
      { id: 'mon-slime-1', name: 'Frost Slime', kind: 'slime', lat: 54, lon: 55, hp: 85, speed: 2.1, variant: 1 },
      { id: 'mon-kaiju-boss', name: 'MINI-KAIJU', kind: 'kaiju', lat: 14, lon: -62, hp: 320, speed: 1.95, variant: 0 },
    ];

    for (const cfg of configs) {
      this.createMonster(cfg.id, cfg.name, cfg.kind, latLonToDir(cfg.lat, cfg.lon), cfg.hp, cfg.speed, cfg.variant, false);
    }
  }

  /** Spawns a temporary monster near `centerDir` for the Yokai Elemental Arena mini-game. */
  spawnTemporaryMonster(kind: MonsterKind, dir: THREE.Vector3): MonsterEntity {
    this.tempCounter++;
    const name =
      kind === 'oni'
        ? 'Arena Oni'
        : kind === 'lantern-ghost'
          ? 'Arena Yokai'
          : kind === 'slime'
            ? 'Arena Slime'
            : 'MINI-KAIJU';
    const hp = kind === 'kaiju' ? 240 : kind === 'oni' ? 95 : 70;
    const speed = kind === 'lantern-ghost' ? 2.8 : 2.3;
    return this.createMonster(
      `arena-mon-${this.tempCounter}`,
      name,
      kind,
      dir,
      hp,
      speed,
      this.tempCounter,
      true,
    );
  }

  clearTemporaryMonsters(): void {
    for (let i = this.monsters.length - 1; i >= 0; i--) {
      if (this.monsters[i].isTemporary) {
        this.monsters[i].group.removeFromParent();
        this.monsters.splice(i, 1);
      }
    }
  }

  private createMonster(
    id: string,
    name: string,
    kind: MonsterKind,
    dir: THREE.Vector3,
    hp: number,
    speed: number,
    variant: number,
    isTemporary: boolean,
  ): MonsterEntity {
    const group = new THREE.Group();
    const { bodyGroup, hitRadius, height, debrisColors } = buildMonsterMesh(kind, variant);
    group.add(bodyGroup);

    // Translucent frozen ice block shown when Frozen!
    const iceMat = createToonMaterial('#a6f0ff', {
      transparent: true,
      opacity: 0.58,
      emissive: '#6ad8f5',
      emissiveIntensity: 0.3,
    });
    const iceBlock = new THREE.Mesh(
      new THREE.BoxGeometry(hitRadius * 1.45, height * 1.05, hitRadius * 1.45),
      iceMat,
    );
    iceBlock.position.y = height * 0.52;
    iceBlock.visible = false;
    group.add(iceBlock);

    const hpMat = new THREE.SpriteMaterial({
      map: makeHpBarTexture(name, hp, hp, null),
      transparent: true,
      depthTest: false,
    });
    const hpSprite = new THREE.Sprite(hpMat);
    hpSprite.position.set(0, height + 0.7, 0);
    hpSprite.scale.set(kind === 'kaiju' ? 3.2 : 2.1, kind === 'kaiju' ? 0.95 : 0.62, 1);
    hpSprite.visible = kind === 'kaiju' || isTemporary;
    hpSprite.userData.noOutline = true;
    group.add(hpSprite);

    const up = dir.clone().normalize();
    const r = Math.max(sampleTerrain(up).radius, WATER_RADIUS + 0.08);
    const basis = buildSurfaceBasis(up);
    alignObjectOnPlanet(group, up, r, 0);
    this.root.add(group);

    const monster: MonsterEntity = {
      id,
      name,
      kind,
      isBoss: kind === 'kaiju',
      isTemporary,
      group,
      bodyGroup,
      iceBlock,
      hpSprite,
      up,
      homeDir: up.clone(),
      forward: basis.forward.clone(),
      radius: r,
      radialVel: 0,
      knockbackDir: new THREE.Vector3(),
      knockbackSpeed: 0,
      hitRadius,
      height,
      hp,
      maxHp: hp,
      alive: true,
      respawnTimer: 0,
      aura: null,
      auraTimer: 0,
      frozenTimer: 0,
      stunTimer: 0,
      flashTimer: 0,
      phase: Math.random() * Math.PI * 2,
      moveSpeed: speed,
      debrisColors,
    };
    this.monsters.push(monster);
    return monster;
  }

  private refreshMonsterHpSprite(m: MonsterEntity): void {
    const mat = m.hpSprite.material as THREE.SpriteMaterial;
    mat.map?.dispose();
    mat.map = makeHpBarTexture(m.name, m.hp, m.maxHp, m.aura);
    mat.needsUpdate = true;
    m.hpSprite.visible = m.alive && (m.hp < m.maxHp || m.aura !== null || m.isBoss || m.isTemporary);
  }

  /** Triggers panic reactions on nearby NPCs when a superpower explodes near them. */
  notifyPowerImpact(impactDir: THREE.Vector3, radiusArc = 9.5): void {
    for (const npc of this.npcs) {
      if (geodesicDistance(impactDir, npc.up, PLANET_RADIUS) <= radiusArc) {
        npc.panicTimer = 3.2;
        const mat = npc.bubbleSprite.material as THREE.SpriteMaterial;
        mat.map?.dispose();
        mat.map = makeSpeechTexture(npc.name, npc.panicLine);
        mat.needsUpdate = true;
      }
    }
  }

  /**
   * Damages all alive monsters near `impactWorldPos` (or along a beam segment from `origin` to `impactWorldPos`),
   * applying Elemental Auras and triggering Elemental Reactions!
   */
  applyElementalAttack(
    element: ElementType,
    originWorldPos: THREE.Vector3,
    impactWorldPos: THREE.Vector3,
    splashRadius: number,
    baseDamage: number,
    isBeam: boolean,
  ): MonsterDamageResult[] {
    const results: MonsterDamageResult[] = [];
    const seg = impactWorldPos.clone().sub(originWorldPos);
    const segLenSq = Math.max(1e-5, seg.lengthSq());

    for (const m of this.monsters) {
      if (!m.alive) continue;
      const mPos = m.up.clone().multiplyScalar(m.radius + m.height * 0.45);
      let hit = false;
      if (isBeam) {
        const t = THREE.MathUtils.clamp(mPos.clone().sub(originWorldPos).dot(seg) / segLenSq, 0, 1);
        const closest = originWorldPos.clone().addScaledVector(seg, t);
        if (closest.distanceTo(mPos) <= m.hitRadius + 1.35) hit = true;
      }
      if (!hit && mPos.distanceTo(impactWorldPos) <= splashRadius + m.hitRadius) {
        hit = true;
      }
      if (!hit) continue;

      let damage = baseDamage;
      let reaction: ComboId | undefined;
      if (m.aura && m.aura !== element) {
        reaction = resolveElementReaction(m.aura, element);
        if (reaction) {
          // Huge elemental reaction bonus!
          damage = Math.round(
            baseDamage * (reaction === 'thermal-shatter' || reaction === 'plasma-overload' ? 2.5 : 2.0),
          );
          m.aura = null;
          m.auraTimer = 0;
          if (reaction === 'deep-freeze') {
            m.frozenTimer = 4.8;
          } else if (reaction === 'thermal-shatter') {
            m.frozenTimer = 0;
            m.radialVel = Math.max(m.radialVel, 10.5);
          } else if (reaction === 'steam-burst' || reaction === 'plasma-overload') {
            m.radialVel = Math.max(m.radialVel, 12.5);
          } else if (reaction === 'electro-surge' || reaction === 'superconduct-nova') {
            m.stunTimer = 2.6;
          }
        }
      } else {
        m.aura = element;
        m.auraTimer = 9.0;
        if (element === 'frost') {
          m.frozenTimer = Math.max(m.frozenTimer, 3.0);
        } else if (element === 'volt') {
          m.stunTimer = Math.max(m.stunTimer, 1.2);
        }
      }

      // Knockback tangent away from impact/origin
      const push = mPos.clone().sub(originWorldPos);
      push.addScaledVector(m.up, -push.dot(m.up));
      if (push.lengthSq() > 1e-4) {
        m.knockbackDir.copy(push.normalize());
        m.knockbackSpeed = element === 'water' || reaction ? 11.5 : 6.2;
      }
      if (element === 'water') {
        m.radialVel = Math.max(m.radialVel, 6.0);
      }

      m.hp = Math.max(0, m.hp - damage);
      m.flashTimer = 0.2;
      const killed = m.hp <= 0;
      if (killed) {
        m.alive = false;
        m.group.visible = false;
        m.aura = null;
        m.frozenTimer = 0;
        m.respawnTimer = m.isTemporary ? 9999 : m.isBoss ? 42 : 22;
      } else {
        this.refreshMonsterHpSprite(m);
      }

      results.push({ monster: m, damage, killed, reaction, worldPos: mPos });
    }

    return results;
  }

  /** Finds nearest alive monster intersected by a camera ray (for crisp aiming!). */
  raycastMonster(rayOrigin: THREE.Vector3, rayDir: THREE.Vector3, maxDist = 42): THREE.Vector3 | null {
    let bestT = maxDist;
    let bestPos: THREE.Vector3 | null = null;
    for (const m of this.monsters) {
      if (!m.alive) continue;
      const center = m.up.clone().multiplyScalar(m.radius + m.height * 0.5);
      const toCenter = center.clone().sub(rayOrigin);
      const proj = toCenter.dot(rayDir);
      if (proj < 1 || proj > bestT) continue;
      const perpSq = toCenter.lengthSq() - proj * proj;
      const r = m.hitRadius + 0.65;
      if (perpSq <= r * r) {
        bestT = proj;
        bestPos = center;
      }
    }
    return bestPos;
  }

  /** Returns the nearest NPC within `maxArc` for HUD prompts. */
  findNearestNpc(playerUp: THREE.Vector3, maxArc = 4.6): NpcEntity | null {
    let best: NpcEntity | null = null;
    let bestD = maxArc;
    for (const npc of this.npcs) {
      const d = geodesicDistance(playerUp, npc.up, PLANET_RADIUS);
      if (d < bestD) {
        bestD = d;
        best = npc;
      }
    }
    return best;
  }

  update(dt: number, playerUp: THREE.Vector3): void {
    this.time += dt;

    // 1. Update Friendly NPCs (only show the single closest NPC bubble so screen never clutters!)
    let closestTalkNpc: NpcEntity | null = null;
    let closestTalkDist = 5.0;
    for (const npc of this.npcs) {
      const d = geodesicDistance(playerUp, npc.up, PLANET_RADIUS);
      const maxD = npc.panicTimer > 0 ? 7.2 : 4.8;
      if (d < maxD && d < closestTalkDist) {
        closestTalkDist = d;
        closestTalkNpc = npc;
      }
    }

    for (const npc of this.npcs) {
      if (npc.panicTimer > 0) {
        npc.panicTimer -= dt;
        if (npc.panicTimer <= 0) {
          const mat = npc.bubbleSprite.material as THREE.SpriteMaterial;
          mat.map?.dispose();
          mat.map = makeSpeechTexture(npc.name, npc.line);
          mat.needsUpdate = true;
        }
      }

      const showBubble = npc === closestTalkNpc;
      if (showBubble !== npc.bubbleVisible) {
        npc.bubbleVisible = showBubble;
        npc.bubbleSprite.visible = showBubble;
      }

      // Gentle wandering around homeDir
      if (npc.wanderSpeed > 0) {
        const oldUp = npc.up.clone();
        const turnAngle = Math.sin(this.time * 0.65 + npc.phase) * 0.8 * dt;
        npc.forward.applyAxisAngle(npc.up, turnAngle).normalize();

        // Steer gently back toward homeDir if far
        const homeDist = geodesicDistance(npc.up, npc.homeDir, PLANET_RADIUS);
        if (homeDist > npc.wanderRadius) {
          const toHome = npc.homeDir
            .clone()
            .sub(npc.up.clone().multiplyScalar(npc.homeDir.dot(npc.up)));
          if (toHome.lengthSq() > 1e-5) {
            npc.forward.lerp(toHome.normalize(), dt * 2.5).normalize();
          }
        }

        const speed = npc.panicTimer > 0 ? npc.wanderSpeed * 1.9 : npc.wanderSpeed;
        const axis = new THREE.Vector3().crossVectors(npc.up, npc.forward).normalize();
        const ang = (speed * dt) / PLANET_RADIUS;
        npc.up.applyAxisAngle(axis, ang).normalize();
        parallelTransport(oldUp, npc.up, npc.forward, npc.forward);
        npc.forward.addScaledVector(npc.up, -npc.forward.dot(npc.up)).normalize();
        this.terrain.resolveSolids(npc.up, npc.radius, 0.35);
        npc.radius = Math.max(sampleTerrain(npc.up).radius, WATER_RADIUS + 0.06);
      }

      const hop =
        npc.panicTimer > 0
          ? Math.abs(Math.sin(this.time * 14 + npc.phase)) * 0.42
          : npc.wanderSpeed > 0
            ? Math.abs(Math.sin(this.time * 6.5 + npc.phase)) * 0.08
            : Math.sin(this.time * 2.4 + npc.phase) * 0.03;
      const basis = buildSurfaceBasis(npc.up, npc.forward);
      npc.group.position.copy(npc.up).multiplyScalar(npc.radius + hop);
      npc.group.quaternion.copy(basis.quaternion);
    }

    // 2. Update Roaming Monsters & Mini-Kaiju
    for (let i = this.monsters.length - 1; i >= 0; i--) {
      const m = this.monsters[i];
      if (!m.alive) {
        if (m.isTemporary) {
          m.group.removeFromParent();
          this.monsters.splice(i, 1);
          continue;
        }
        m.respawnTimer -= dt;
        if (m.respawnTimer <= 0) {
          m.alive = true;
          m.hp = m.maxHp;
          m.up.copy(m.homeDir);
          m.radius = Math.max(sampleTerrain(m.up).radius, WATER_RADIUS + 0.08);
          m.radialVel = 0;
          m.knockbackSpeed = 0;
          m.aura = null;
          m.frozenTimer = 0;
          m.stunTimer = 0;
          m.group.visible = true;
          this.refreshMonsterHpSprite(m);
        }
        continue;
      }

      // Status timers
      if (m.auraTimer > 0) {
        m.auraTimer -= dt;
        if (m.auraTimer <= 0) {
          m.aura = null;
          this.refreshMonsterHpSprite(m);
        }
      }
      if (m.frozenTimer > 0) {
        m.frozenTimer = Math.max(0, m.frozenTimer - dt);
      }
      m.iceBlock.visible = m.frozenTimer > 0;
      if (m.stunTimer > 0) {
        m.stunTimer = Math.max(0, m.stunTimer - dt);
      }
      if (m.flashTimer > 0) {
        m.flashTimer = Math.max(0, m.flashTimer - dt);
        m.bodyGroup.scale.setScalar(1 + m.flashTimer * 0.65);
      } else {
        m.bodyGroup.scale.setScalar(1);
      }

      // Knockback motion
      if (m.knockbackSpeed > 0.1) {
        const oldUp = m.up.clone();
        const axis = new THREE.Vector3().crossVectors(m.up, m.knockbackDir).normalize();
        if (axis.lengthSq() > 1e-4) {
          m.up.applyAxisAngle(axis, (m.knockbackSpeed * dt) / PLANET_RADIUS).normalize();
          parallelTransport(oldUp, m.up, m.forward, m.forward);
          m.forward.addScaledVector(m.up, -m.forward.dot(m.up)).normalize();
          parallelTransport(oldUp, m.up, m.knockbackDir, m.knockbackDir);
          m.knockbackDir.addScaledVector(m.up, -m.knockbackDir.dot(m.up)).normalize();
        }
        m.knockbackSpeed *= Math.exp(-dt * 5.2);
      } else if (m.frozenTimer <= 0 && m.stunTimer <= 0) {
        // Patrol or playfully pursue player when nearby!
        const oldUp = m.up.clone();
        const distPlayer = geodesicDistance(playerUp, m.up, PLANET_RADIUS);
        const homeDist = geodesicDistance(m.homeDir, m.up, PLANET_RADIUS);

        if (distPlayer < 13 && distPlayer > m.hitRadius + 1.4 && (m.isTemporary || homeDist < 16)) {
          const toP = playerUp.clone().sub(m.up.clone().multiplyScalar(playerUp.dot(m.up)));
          if (toP.lengthSq() > 1e-5) {
            m.forward.lerp(toP.normalize(), Math.min(1, dt * 3.5)).normalize();
          }
        } else if (homeDist > 8.5 && !m.isTemporary) {
          const toHome = m.homeDir.clone().sub(m.up.clone().multiplyScalar(m.homeDir.dot(m.up)));
          if (toHome.lengthSq() > 1e-5) {
            m.forward.lerp(toHome.normalize(), Math.min(1, dt * 2.5)).normalize();
          }
        } else {
          m.forward.applyAxisAngle(m.up, Math.sin(this.time * 0.8 + m.phase) * 0.9 * dt).normalize();
        }

        const axis = new THREE.Vector3().crossVectors(m.up, m.forward).normalize();
        m.up.applyAxisAngle(axis, (m.moveSpeed * dt) / PLANET_RADIUS).normalize();
        parallelTransport(oldUp, m.up, m.forward, m.forward);
        m.forward.addScaledVector(m.up, -m.forward.dot(m.up)).normalize();
      }

      this.terrain.resolveSolids(m.up, m.radius, m.hitRadius * 0.55);

      // Radial gravity & bounce
      const groundR = Math.max(sampleTerrain(m.up).radius, WATER_RADIUS + 0.08);
      m.radialVel -= 20 * dt;
      m.radius += m.radialVel * dt;
      if (m.radius <= groundR) {
        m.radius = groundR;
        m.radialVel = 0;
      }

      // Expressive hop / stomp animation
      const hop =
        m.frozenTimer > 0
          ? 0
          : m.kind === 'lantern-ghost'
            ? 0.25 + Math.abs(Math.sin(this.time * 5.2 + m.phase)) * 0.55
            : m.kind === 'slime'
              ? Math.abs(Math.sin(this.time * 4.5 + m.phase)) * 0.4
              : Math.abs(Math.sin(this.time * 4.0 + m.phase)) * (m.isBoss ? 0.14 : 0.12);

      const basis = buildSurfaceBasis(m.up, m.forward);
      m.group.position.copy(m.up).multiplyScalar(m.radius + hop);
      m.group.quaternion.copy(basis.quaternion);
    }
  }
}
