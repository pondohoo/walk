import * as THREE from 'three';
import {
  PLANET_RADIUS,
  alignObjectOnPlanet,
  buildSurfaceBasis,
  latLonToDir,
} from '../math/SphereMath.ts';
import { createToonMaterial, createUnlitMaterial } from '../rendering/ToonMaterial.ts';
import { PlanetTerrain, WATER_RADIUS, sampleTerrain } from './PlanetTerrain.ts';

export interface TreeTarget {
  id: string;
  dir: THREE.Vector3;
  canopyGroup: THREE.Group;
  springMaterials: THREE.MeshToonMaterial[];
  sakuraAccentGroup: THREE.Group;
  bloomed: boolean;
  bloomProgress: number;
  swayPhase: number;
  swayStrength: number;
}

export interface LanternTarget {
  id: string;
  dir: THREE.Vector3;
  bulbMaterial: THREE.MeshToonMaterial;
  haloMesh: THREE.Mesh;
  sparked: boolean;
  baseColor: THREE.Color;
  litColor: THREE.Color;
}

export interface NeonTarget {
  id: string;
  dir: THREE.Vector3;
  material: THREE.MeshToonMaterial;
  sparked: boolean;
  litColor: THREE.Color;
  kind: 'neon' | 'vending';
  group: THREE.Group;
}

export interface WindTarget {
  id: string;
  dir: THREE.Vector3;
  rotor: THREE.Object3D;
  axis: 'x' | 'y' | 'z';
  spinVel: number;
  baseSpin: number;
}

export interface BambooTarget {
  id: string;
  dir: THREE.Vector3;
  stalkGroup: THREE.Group;
  swayVel: number;
  swayAngle: number;
  phase: number;
}

export interface ReactiveRegistry {
  trees: TreeTarget[];
  lanterns: LanternTarget[];
  neons: NeonTarget[];
  windTargets: WindTarget[];
  bamboos: BambooTarget[];
  onsenSteam: THREE.Group[];
  koiFish: { pivot: THREE.Group; baseYaw: number; phase: number; radiusOffset: number }[];
  trainPivot: THREE.Group;
  trainHeadlightMat: THREE.MeshBasicMaterial;
  shrineBellRope: THREE.Group;
  grassInstanced: THREE.InstancedMesh;
  grassDirs: THREE.Vector3[];
  grassDummy: THREE.Object3D;
  grassBaseQuats: THREE.Quaternion[];
  grassBasePos: THREE.Vector3[];
}

function makePaintedSignTexture(
  bgHex: string,
  text: string,
  subText: string,
  accentHex: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 512);

  ctx.strokeStyle = '#1f2a2e';
  ctx.lineWidth = 12;
  ctx.strokeRect(10, 10, 236, 492);

  ctx.fillStyle = accentHex;
  ctx.fillRect(28, 32, 200, 72);

  ctx.fillStyle = '#1f2a2e';
  ctx.font = 'bold 42px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(subText, 128, 68);

  ctx.fillStyle = '#fff9eb';
  ctx.font = 'bold 58px system-ui, sans-serif';
  const chars = text.split('');
  chars.forEach((ch, idx) => {
    ctx.fillText(ch, 128, 165 + idx * 72);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGuestbookTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;

  // Warm cream guestbook pages inspired by road/IMG_0005.jpeg
  ctx.fillStyle = '#f6f0df';
  ctx.fillRect(0, 0, 512, 384);

  // Center spine
  ctx.fillStyle = '#d3c8ad';
  ctx.fillRect(253, 0, 6, 384);

  // Page ruled lines
  ctx.strokeStyle = '#c8bea7';
  ctx.lineWidth = 2;
  for (let y = 74; y < 350; y += 28) {
    ctx.beginPath();
    ctx.moveTo(24, y);
    ctx.lineTo(234, y);
    ctx.moveTo(278, y);
    ctx.lineTo(488, y);
    ctx.stroke();
  }

  ctx.fillStyle = '#242b33';
  ctx.font = 'bold 18px system-ui, sans-serif';
  ctx.fillText('Guests: Theo & Menthy', 28, 48);
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillText('From: Brazil & China', 28, 96);
  ctx.fillText('Tiny Japan Lounge ♥', 28, 152);

  // Box + minimal doodle echoing IMG_0005.jpeg!
  ctx.strokeStyle = '#242b33';
  ctx.lineWidth = 3;
  ctx.strokeRect(284, 52, 198, 130);

  // Menthy doodle (pigtails/long hair + calm smile)
  ctx.beginPath();
  ctx.arc(342, 108, 22, 0, Math.PI * 2);
  ctx.moveTo(320, 102);
  ctx.quadraticCurveTo(306, 132, 314, 148);
  ctx.moveTo(364, 102);
  ctx.quadraticCurveTo(378, 132, 370, 148);
  ctx.moveTo(333, 104);
  ctx.lineTo(338, 104);
  ctx.moveTo(347, 104);
  ctx.lineTo(352, 104);
  ctx.moveTo(337, 117);
  ctx.lineTo(347, 117);
  ctx.stroke();

  // Theo doodle (curly puff top + grin)
  ctx.beginPath();
  ctx.arc(424, 112, 22, 0, Math.PI * 2);
  for (let c = 0; c < 6; c++) {
    ctx.moveTo(405 + c * 8, 90);
    ctx.arc(405 + c * 8, 86, 6, 0, Math.PI * 2);
  }
  ctx.moveTo(415, 108);
  ctx.arc(416, 108, 2.2, 0, Math.PI * 2);
  ctx.moveTo(432, 108);
  ctx.arc(432, 108, 2.2, 0, Math.PI * 2);
  ctx.moveTo(417, 121);
  ctx.quadraticCurveTo(424, 128, 431, 121);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTreeGroup(
  id: string,
  dir: THREE.Vector3,
  isSakuraZone: boolean,
  scale = 1,
): { group: THREE.Group; target: TreeTarget } {
  const group = new THREE.Group();
  const trunkMat = createToonMaterial('#7c5a46');
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 2.1, 7), trunkMat);
  trunk.position.y = 1.0;
  trunk.castShadow = true;
  group.add(trunk);

  const canopyGroup = new THREE.Group();
  canopyGroup.position.y = 2.2;
  group.add(canopyGroup);

  const baseColor = isSakuraZone ? '#79b37c' : '#5e9c67';
  const hiColor = isSakuraZone ? '#93c78d' : '#74b375';
  const mat1 = createToonMaterial(baseColor);
  const mat2 = createToonMaterial(hiColor);
  const puffGeo = new THREE.IcosahedronGeometry(0.95, 1);

  const offsets: [number, number, number, number][] = [
    [0, 0.45, 0, 1.12],
    [-0.78, 0.05, 0.32, 0.84],
    [0.76, 0.1, -0.28, 0.86],
    [0.12, 0.12, 0.72, 0.78],
    [-0.18, 0.15, -0.68, 0.76],
  ];
  offsets.forEach(([ox, oy, oz, s], idx) => {
    const puff = new THREE.Mesh(puffGeo, idx % 2 === 0 ? mat1 : mat2);
    puff.position.set(ox, oy, oz);
    puff.scale.setScalar(s);
    puff.castShadow = true;
    puff.receiveShadow = true;
    canopyGroup.add(puff);
  });

  // Extra sakura blossom puffs that pop open on Bloom
  const sakuraAccentGroup = new THREE.Group();
  const sakuraMat1 = createToonMaterial('#f7b5cc');
  const sakuraMat2 = createToonMaterial('#ffd7e5');
  const sakuraOffsets: [number, number, number, number][] = [
    [0.45, 0.78, 0.45, 0.56],
    [-0.55, 0.65, -0.35, 0.52],
    [0.0, 0.96, -0.25, 0.5],
    [-0.25, 0.45, 0.68, 0.48],
  ];
  sakuraOffsets.forEach(([ox, oy, oz, s], idx) => {
    const sp = new THREE.Mesh(puffGeo, idx % 2 === 0 ? sakuraMat1 : sakuraMat2);
    sp.position.set(ox, oy, oz);
    sp.scale.setScalar(s);
    sp.castShadow = true;
    sakuraAccentGroup.add(sp);
  });
  sakuraAccentGroup.scale.setScalar(0.001);
  sakuraAccentGroup.visible = false;
  canopyGroup.add(sakuraAccentGroup);

  group.scale.setScalar(scale);

  return {
    group,
    target: {
      id,
      dir: dir.clone(),
      canopyGroup,
      springMaterials: [mat1, mat2],
      sakuraAccentGroup,
      bloomed: false,
      bloomProgress: 0,
      swayPhase: Math.random() * Math.PI * 2,
      swayStrength: 0,
    },
  };
}

function createPaperLantern(
  id: string,
  dir: THREE.Vector3,
  isRed = true,
): { group: THREE.Group; target: LanternTarget } {
  const group = new THREE.Group();
  const baseColor = new THREE.Color(isRed ? '#cf4b42' : '#efe3c6');
  const litColor = new THREE.Color(isRed ? '#ff7648' : '#ffe38c');

  const capMat = createToonMaterial('#252a30');
  const bulbMat = createToonMaterial(baseColor, {
    emissive: litColor,
    emissiveIntensity: 0.08,
  });

  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.35, 5), capMat);
  cord.position.y = 0.25;
  const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.06, 8), capMat);
  topCap.position.y = 0.08;
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), bulbMat);
  body.scale.set(1, 1.32, 1);
  body.position.y = -0.18;
  const botCap = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.06, 8), capMat);
  botCap.position.y = -0.45;

  const haloMat = createUnlitMaterial(litColor, { transparent: true, opacity: 0 });
  const halo = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), haloMat);
  halo.position.y = -0.18;
  halo.userData.noOutline = true;
  halo.visible = false;

  group.add(cord, topCap, body, botCap, halo);

  return {
    group,
    target: {
      id,
      dir: dir.clone(),
      bulbMaterial: bulbMat,
      haloMesh: halo,
      sparked: false,
      baseColor,
      litColor,
    },
  };
}

function createToriiGate(scale = 1): THREE.Group {
  const g = new THREE.Group();
  const redMat = createToonMaterial('#dc4b3e');
  const darkMat = createToonMaterial('#23292f');

  const pillarGeo = new THREE.CylinderGeometry(0.16, 0.19, 3.0, 8);
  const pL = new THREE.Mesh(pillarGeo, redMat);
  pL.position.set(-1.15, 1.5, 0);
  pL.castShadow = true;
  const pR = new THREE.Mesh(pillarGeo, redMat);
  pR.position.set(1.15, 1.5, 0);
  pR.castShadow = true;

  const baseGeo = new THREE.CylinderGeometry(0.22, 0.24, 0.42, 8);
  const bL = new THREE.Mesh(baseGeo, darkMat);
  bL.position.set(-1.15, 0.21, 0);
  const bR = new THREE.Mesh(baseGeo, darkMat);
  bR.position.set(1.15, 0.21, 0);

  const nuki = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.22, 0.2), redMat);
  nuki.position.set(0, 2.38, 0);
  nuki.castShadow = true;

  const kasagi = new THREE.Mesh(new THREE.BoxGeometry(3.45, 0.26, 0.34), redMat);
  kasagi.position.set(0, 2.95, 0);
  kasagi.castShadow = true;

  const cap = new THREE.Mesh(new THREE.BoxGeometry(3.62, 0.14, 0.38), darkMat);
  cap.position.set(0, 3.12, 0);
  cap.castShadow = true;

  const tablet = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.48, 0.14), darkMat);
  tablet.position.set(0, 2.66, 0.08);

  g.add(pL, pR, bL, bR, nuki, kasagi, cap, tablet);
  g.scale.setScalar(scale);
  return g;
}

export function buildJapaneseWorld(scene: THREE.Scene, terrain: PlanetTerrain): ReactiveRegistry {
  const worldRoot = new THREE.Group();
  scene.add(worldRoot);

  const registry: ReactiveRegistry = {
    trees: [],
    lanterns: [],
    neons: [],
    windTargets: [],
    bamboos: [],
    onsenSteam: [],
    koiFish: [],
    trainPivot: new THREE.Group(),
    trainHeadlightMat: createUnlitMaterial('#ffe79c'),
    shrineBellRope: new THREE.Group(),
    grassInstanced: null as unknown as THREE.InstancedMesh,
    grassDirs: [],
    grassDummy: new THREE.Object3D(),
    grassBaseQuats: [],
    grassBasePos: [],
  };

  const placeAtLatLon = (
    obj: THREE.Object3D,
    latDeg: number,
    lonDeg: number,
    yawRad = 0,
    radiusOffset = 0,
  ): THREE.Vector3 => {
    const dir = latLonToDir(latDeg, lonDeg);
    const sample = sampleTerrain(dir);
    alignObjectOnPlanet(obj, dir, sample.radius + radiusOffset, yawRad);
    worldRoot.add(obj);
    return dir;
  };

  // =========================================================================
  // 1. NEON YOKOCHO (+Z, lon -28..+28, lat -8..+22)
  // =========================================================================
  const shopSpecs: {
    lat: number;
    lon: number;
    yaw: number;
    w: number;
    h: number;
    d: number;
    wallCol: string;
    roofCol: string;
    signText: string;
    signSub: string;
    signColor: string;
    signAccent: string;
  }[] = [
    {
      lat: 12,
      lon: -14,
      yaw: 0.2,
      w: 3.4,
      h: 4.1,
      d: 3.0,
      wallCol: '#e4dac4',
      roofCol: '#485a68',
      signText: 'RAMEN',
      signSub: '麺',
      signColor: '#df5648',
      signAccent: '#f4c855',
    },
    {
      lat: 12,
      lon: 14,
      yaw: -0.2,
      w: 3.2,
      h: 4.5,
      d: 3.1,
      wallCol: '#d5dfdd',
      roofCol: '#435362',
      signText: 'ARCADE',
      signSub: '遊',
      signColor: '#3f84c4',
      signAccent: '#86e7da',
    },
    {
      lat: -4,
      lon: -15,
      yaw: 0.1,
      w: 3.3,
      h: 3.6,
      d: 2.9,
      wallCol: '#ead2ba',
      roofCol: '#596370',
      signText: 'CAFE',
      signSub: '茶',
      signColor: '#69a279',
      signAccent: '#f5e4b2',
    },
    {
      lat: -4,
      lon: 15,
      yaw: -0.1,
      w: 3.6,
      h: 4.2,
      d: 3.2,
      wallCol: '#dde0d2',
      roofCol: '#485260',
      signText: 'SUSHI',
      signSub: '寿',
      signColor: '#e07a5f',
      signAccent: '#fbe094',
    },
    {
      lat: 21,
      lon: -11,
      yaw: 0.4,
      w: 3.0,
      h: 3.4,
      d: 2.8,
      wallCol: '#e9dec7',
      roofCol: '#5e6b78',
      signText: 'MUSIC',
      signSub: '音',
      signColor: '#9c6ade',
      signAccent: '#f7b2d9',
    },
    {
      lat: 21,
      lon: 12,
      yaw: -0.35,
      w: 3.1,
      h: 3.8,
      d: 2.8,
      wallCol: '#d9e3dc',
      roofCol: '#455462',
      signText: 'BAR',
      signSub: '酒',
      signColor: '#e89846',
      signAccent: '#fff0b3',
    },
  ];

  const woodDark = createToonMaterial('#5c453a');
  const woodWarm = createToonMaterial('#9e6f4e');
  const windowOffMat = createToonMaterial('#82a8b8');
  const awningStripeMat = createToonMaterial('#db5d4e');
  const poleMat = createToonMaterial('#495661');
  const wireMat = new THREE.LineBasicMaterial({ color: '#1f2a2e' });

  shopSpecs.forEach((s, idx) => {
    const bldg = new THREE.Group();
    const wallMat = createToonMaterial(s.wallCol);
    const roofMat = createToonMaterial(s.roofCol);

    const body = new THREE.Mesh(new THREE.BoxGeometry(s.w, s.h, s.d), wallMat);
    body.position.y = s.h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;

    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(Math.max(s.w, s.d) * 0.78, 1.35, 4),
      roofMat,
    );
    roof.rotation.y = Math.PI * 0.25;
    roof.position.y = s.h + 0.65;
    roof.castShadow = true;

    const awning = new THREE.Mesh(new THREE.BoxGeometry(s.w * 0.85, 0.18, 0.85), awningStripeMat);
    awning.position.set(0, 1.55, s.d * 0.5 + 0.38);
    awning.rotation.x = 0.28;
    awning.castShadow = true;

    const win1 = new THREE.Mesh(new THREE.BoxGeometry(s.w * 0.58, 0.72, 0.12), windowOffMat);
    win1.position.set(0, s.h * 0.68, s.d * 0.5 + 0.04);

    // AC outdoor unit detail (very Messenger!)
    const ac = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.42, 0.28), createToonMaterial('#d9d7cc'));
    ac.position.set(s.w * 0.5 + 0.12, s.h * 0.55, 0);

    // Painted vertical Japanese neon sign
    const signTex = makePaintedSignTexture(s.signColor, s.signText, s.signSub, s.signAccent);
    const signMat = createToonMaterial('#ffffff', {
      map: signTex,
      emissive: s.signColor,
      emissiveIntensity: 0.12,
    });
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.65, 0.18), signMat);
    signBoard.position.set(s.w * 0.5 + 0.42, s.h * 0.72, s.d * 0.25);
    signBoard.castShadow = true;

    // Hanging chochin lanterns by doorway
    const lanternDir = latLonToDir(s.lat, s.lon);
    const { group: lanGroup, target: lanTarget } = createPaperLantern(
      `lantern-shop-${idx}`,
      lanternDir,
      idx % 2 === 0,
    );
    lanGroup.position.set(-s.w * 0.34, 1.55, s.d * 0.5 + 0.48);
    registry.lanterns.push(lanTarget);

    bldg.add(body, roof, awning, win1, ac, signBoard, lanGroup);
    const placedDir = placeAtLatLon(bldg, s.lat, s.lon, s.yaw);

    registry.neons.push({
      id: `neon-shop-${idx}`,
      dir: placedDir,
      material: signMat,
      sparked: false,
      litColor: new THREE.Color(s.signAccent),
      kind: 'neon',
      group: bldg,
    });

    terrain.solids.push({
      dir: placedDir,
      arcRadius: Math.max(s.w, s.d) * 0.48,
      topRadius: sampleTerrain(placedDir).radius + s.h + 1.0,
    });
  });

  // Cozy Ramen Yatai Stall right near plaza edge
  {
    const yatai = new THREE.Group();
    const cart = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.05, 1.35), woodWarm);
    cart.position.y = 0.55;
    cart.castShadow = true;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.24, 1.7), createToonMaterial('#c95246'));
    roof.position.y = 2.35;
    roof.castShadow = true;
    const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.3, 6), woodDark);
    p1.position.set(-1.15, 1.7, 0.62);
    const p2 = p1.clone();
    p2.position.set(1.15, 1.7, 0.62);
    const p3 = p1.clone();
    p3.position.set(-1.15, 1.7, -0.62);
    const p4 = p1.clone();
    p4.position.set(1.15, 1.7, -0.62);
    const norenMat = createToonMaterial('#d9463e');
    for (let n = -1; n <= 1; n++) {
      const cloth = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.46, 0.06), norenMat);
      cloth.position.set(n * 0.78, 2.02, 0.76);
      yatai.add(cloth);
    }
    const stoolMat = createToonMaterial('#cf7948');
    [-0.7, 0.0, 0.7].forEach((sx) => {
      const stool = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.48, 8), stoolMat);
      stool.position.set(sx, 0.24, 1.05);
      yatai.add(stool);
    });
    const yataiDir = latLonToDir(4, -7.5);
    const { group: yl, target: ylTarget } = createPaperLantern('lantern-yatai', yataiDir, true);
    yl.position.set(-1.3, 2.0, 0.78);
    registry.lanterns.push(ylTarget);
    yatai.add(cart, roof, p1, p2, p3, p4, yl);
    placeAtLatLon(yatai, 4, -7.5, 0.7);
    terrain.sitSpots.push({
      id: 'sit-ramen',
      label: 'Ramen Yatai',
      dir: latLonToDir(2.6, -6.5),
      radius: sampleTerrain(latLonToDir(2.6, -6.5)).radius + 0.35,
      yawDir: latLonToDir(4, -7.5),
    });
  }

  // Japanese Vending Machines (Spark-reactive!)
  const vendingConfigs = [
    { lat: 5.5, lon: 7.8, yaw: -0.6, color: '#e0584d' },
    { lat: -1.5, lon: 8.4, yaw: -1.1, color: '#70beb8' },
    { lat: 16.5, lon: -6.8, yaw: 0.7, color: '#f0e7cf' },
  ];
  vendingConfigs.forEach((vc, idx) => {
    const vm = new THREE.Group();
    const shellMat = createToonMaterial(vc.color);
    const shell = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.85, 0.7), shellMat);
    shell.position.y = 0.92;
    shell.castShadow = true;

    const glassMat = createToonMaterial('#d9f5f7', {
      emissive: '#9feaf2',
      emissiveIntensity: 0.2,
    });
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.9, 0.08), glassMat);
    glass.position.set(0, 1.2, 0.34);

    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.24, 0.08), createToonMaterial('#252a30'));
    slot.position.set(0, 0.35, 0.34);

    vm.add(shell, glass, slot);
    const placedDir = placeAtLatLon(vm, vc.lat, vc.lon, vc.yaw);
    registry.neons.push({
      id: `vending-${idx}`,
      dir: placedDir,
      material: glassMat,
      sparked: false,
      litColor: new THREE.Color('#8bf2ff'),
      kind: 'vending',
      group: vm,
    });
  });

  // Messenger-style Roadside Guardrails & Utility Poles + Power Wires
  const guardrailMat = createToonMaterial('#ece7d8');
  const guardrailCoords: [number, number, number][] = [
    [-7.5, -5.5, 0],
    [-7.5, 5.5, 0],
    [9.2, -5.8, 0],
    [9.2, 5.8, 0],
    [0.5, 22, 1.5],
    [0.5, -22, 1.5],
  ];
  guardrailCoords.forEach(([lat, lon, yaw]) => {
    const rail = new THREE.Group();
    const bar = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.22, 0.14), guardrailMat);
    bar.position.y = 0.65;
    bar.castShadow = true;
    const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.85, 6), guardrailMat);
    p1.position.set(-1.2, 0.42, -0.05);
    const p2 = p1.clone();
    p2.position.set(1.2, 0.42, -0.05);
    rail.add(bar, p1, p2);
    placeAtLatLon(rail, lat, lon, yaw);
  });

  const poleTips: THREE.Vector3[] = [];
  const poleCoords: [number, number][] = [
    [-8, -10],
    [9, -9],
    [22, -8],
    [22, 10],
    [9, 10],
  ];
  poleCoords.forEach(([lat, lon]) => {
    const pole = new THREE.Group();
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 4.8, 6), poleMat);
    mast.position.y = 2.4;
    mast.castShadow = true;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.08), poleMat);
    bar.position.y = 4.45;
    pole.add(mast, bar);
    const dir = placeAtLatLon(pole, lat, lon, 0);
    const r = sampleTerrain(dir).radius;
    poleTips.push(dir.clone().multiplyScalar(r + 4.45));
  });
  for (let i = 0; i < poleTips.length - 1; i++) {
    const a = poleTips[i];
    const b = poleTips[i + 1];
    const mid = a.clone().add(b).multiplyScalar(0.5);
    mid.normalize().multiplyScalar(mid.length() - 0.55);
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    const lineGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(10));
    const line = new THREE.Line(lineGeo, wireMat);
    line.userData.noOutline = true;
    worldRoot.add(line);
  }

  // Standalone Paper Lantern String along Yokocho center
  for (let i = 0; i < 6; i++) {
    const lat = -2 + i * 4.2;
    const lon = i % 2 === 0 ? -4.2 : 4.2;
    const stand = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.7, 6), poleMat);
    post.position.y = 1.35;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.06, 0.06), poleMat);
    arm.position.set(lon < 0 ? 0.25 : -0.25, 2.65, 0);
    const dir = latLonToDir(lat, lon);
    const { group: lg, target } = createPaperLantern(`lantern-st-${i}`, dir, i % 2 === 0);
    lg.position.set(lon < 0 ? 0.5 : -0.5, 2.38, 0);
    stand.add(post, arm, lg);
    placeAtLatLon(stand, lat, lon, 0);
    registry.lanterns.push(target);
  }

  // =========================================================================
  // 2. TORII SHRINE & BAMBOO MOUNTAIN (+X, lon +58..+126)
  // =========================================================================
  // Winding 9-gate Torii path ascending to shrine
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    const lat = -2 + t * 11;
    const lon = 54 + t * 34;
    const gate = createToriiGate(0.88);
    // Orient gate facing along path toward +X/+Y
    placeAtLatLon(gate, lat, lon, Math.PI * 0.45);
  }

  // Hilltop Shinto Shrine at lat 10, lon 94
  {
    const shrine = new THREE.Group();
    const baseStone = new THREE.Mesh(
      new THREE.CylinderGeometry(3.8, 4.1, 0.55, 8),
      createToonMaterial('#cfc7b4'),
    );
    baseStone.position.y = 0.27;
    baseStone.receiveShadow = true;

    const hall = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.1, 2.8), createToonMaterial('#e7dfd0'));
    hall.position.y = 1.6;
    hall.castShadow = true;
    hall.receiveShadow = true;

    const pillarMat = createToonMaterial('#dc4b3e');
    [
      [-1.55, 1.3],
      [1.55, 1.3],
      [-1.55, -1.3],
      [1.55, -1.3],
    ].forEach(([px, pz]) => {
      const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 2.1, 6), pillarMat);
      pil.position.set(px, 1.6, pz);
      shrine.add(pil);
    });

    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.15, 1.65, 4), createToonMaterial('#3f4c59'));
    roof.rotation.y = Math.PI * 0.25;
    roof.position.y = 3.45;
    roof.castShadow = true;

    // Hanging Bell + Rope (suzu)
    const ropePivot = new THREE.Group();
    ropePivot.position.set(0, 2.55, 1.55);
    const bell = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), createToonMaterial('#ebb949'));
    bell.position.y = -0.35;
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.8, 6), createToonMaterial('#f1ead6'));
    rope.position.y = -0.82;
    ropePivot.add(bell, rope);
    registry.shrineBellRope = ropePivot;

    // Two geometric Kitsune fox statues with red bibs!
    [-1.4, 1.4].forEach((fx) => {
      const fox = new THREE.Group();
      const body = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.85, 5), createToonMaterial('#dcd7ca'));
      body.position.y = 0.42;
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.42, 4), createToonMaterial('#dcd7ca'));
      head.rotation.x = Math.PI * 0.4;
      head.position.set(0, 0.92, 0.08);
      const bib = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.05, 5, 8), pillarMat);
      bib.rotation.x = Math.PI * 0.5;
      bib.position.y = 0.72;
      fox.position.set(fx, 0.55, 2.15);
      fox.add(body, head, bib);
      shrine.add(fox);
    });

    shrine.add(baseStone, hall, roof, ropePivot);
    const shrineDir = placeAtLatLon(shrine, 10, 94, -Math.PI * 0.5);
    terrain.platforms.push({
      id: 'shrine-terrace',
      dir: shrineDir,
      surfaceRadius: sampleTerrain(shrineDir).radius + 0.55,
      diskRadius: 3.9,
    });
    terrain.solids.push({
      dir: shrineDir,
      arcRadius: 1.9,
      topRadius: sampleTerrain(shrineDir).radius + 4.4,
    });
    terrain.sitSpots.push({
      id: 'sit-shrine',
      label: 'Torii Shrine Steps',
      dir: latLonToDir(10, 89),
      radius: sampleTerrain(latLonToDir(10, 89)).radius + 0.3,
      yawDir: shrineDir,
    });
  }

  // Bamboo Grove & Spinning Pinwheel Windmills (+X / +Z-east)
  const bambooMat = createToonMaterial('#5fa862');
  const bambooNodeMat = createToonMaterial('#82c47d');
  for (let b = 0; b < 26; b++) {
    const lat = -4 + ((b * 13) % 30);
    const lon = 98 + ((b * 19) % 34);
    const stalkGroup = new THREE.Group();
    const height = 3.2 + (b % 4) * 0.75;
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, height, 6), bambooMat);
    stalk.position.y = height * 0.5;
    stalk.castShadow = true;
    stalkGroup.add(stalk);

    for (let seg = 1; seg < 4; seg++) {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.06, 6), bambooNodeMat);
      ring.position.y = (height * seg) / 4;
      stalkGroup.add(ring);
    }
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.05, 0.18), bambooNodeMat);
    leaf.position.set(0.28, height - 0.25, 0);
    leaf.rotation.z = -0.3;
    stalkGroup.add(leaf);

    const dir = placeAtLatLon(stalkGroup, lat, lon, b * 0.7);
    registry.bamboos.push({
      id: `bamboo-${b}`,
      dir,
      stalkGroup,
      swayVel: 0,
      swayAngle: 0,
      phase: b * 0.65,
    });
  }

  // Spinning Windmills & Furin Wind Chimes (Gale-reactive!)
  const windmillCoords: [number, number][] = [
    [19, 80],
    [-6, 108],
    [16, 122],
    [28, -32],
  ];
  windmillCoords.forEach(([lat, lon], idx) => {
    const mill = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 3.3, 6), woodDark);
    post.position.y = 1.65;
    post.castShadow = true;
    const rotor = new THREE.Group();
    rotor.position.set(0, 3.15, 0.16);
    const bladeMat = createToonMaterial(idx % 2 === 0 ? '#f4c855' : '#f49cb8');
    for (let k = 0; k < 4; k++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.26, 1.15, 0.06), bladeMat);
      blade.position.set(0, 0.6, 0);
      const arm = new THREE.Group();
      arm.rotation.z = (k * Math.PI) / 2;
      arm.add(blade);
      rotor.add(arm);
    }
    const hub = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), createToonMaterial('#e7dfd0'));
    rotor.add(hub);
    mill.add(post, rotor);
    const dir = placeAtLatLon(mill, lat, lon, 0.4);
    registry.windTargets.push({
      id: `windmill-${idx}`,
      dir,
      rotor,
      axis: 'z',
      spinVel: 0.7,
      baseSpin: 0.7,
    });
  });

  // Stone Lanterns along Torii Shrine & Sakura paths
  [
    [4, 65],
    [8, 78],
    [15, 92],
    [5, 162],
    [-6, 168],
  ].forEach(([lat, lon], idx) => {
    const stoneLantern = new THREE.Group();
    const stMat = createToonMaterial('#cfc8b8');
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 0.9, 6), stMat);
    ped.position.y = 0.45;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.36, 4), stMat);
    cap.rotation.y = Math.PI * 0.25;
    cap.position.y = 1.38;
    const dir = latLonToDir(lat, lon);
    const { group: glowBox, target } = createPaperLantern(`lantern-stone-${idx}`, dir, false);
    glowBox.scale.setScalar(0.68);
    glowBox.position.y = 1.18;
    stoneLantern.add(ped, glowBox, cap);
    placeAtLatLon(stoneLantern, lat, lon, 0);
    registry.lanterns.push(target);
  });

  // =========================================================================
  // 3. SAKURA CANAL & TEA GARDEN (-Z, lon ~180)
  // =========================================================================
  // Arched Vermilion Bridge over Sakura Canal (lat 2, lon 180)
  {
    const bridge = new THREE.Group();
    const deckMat = createToonMaterial('#dc5445');
    const railMat = createToonMaterial('#b93c31');
    const plankMat = createToonMaterial('#a67855');

    // Arched bridge segments
    const deck = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.35, 2.3), plankMat);
    deck.position.y = 1.32;
    deck.castShadow = true;
    deck.receiveShadow = true;

    const archL = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.3, 2.3), deckMat);
    archL.position.set(-3.4, 0.78, 0);
    archL.rotation.z = 0.42;
    const archR = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.3, 2.3), deckMat);
    archR.position.set(3.4, 0.78, 0);
    archR.rotation.z = -0.42;

    [-1.08, 1.08].forEach((rz) => {
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.14, 0.12), deckMat);
      topRail.position.set(0, 2.08, rz);
      bridge.add(topRail);
      [-2.4, -0.8, 0.8, 2.4].forEach((px) => {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 6), railMat);
        post.position.set(px, 1.75, rz);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 6), createToonMaterial('#ebb949'));
        cap.position.set(px, 2.22, rz);
        bridge.add(post, cap);
      });
    });

    bridge.add(deck, archL, archR);
    const bridgeDir = latLonToDir(2, 180);
    alignObjectOnPlanet(bridge, bridgeDir, WATER_RADIUS - 0.1, 0);
    worldRoot.add(bridge);

    terrain.platforms.push({
      id: 'sakura-bridge',
      dir: bridgeDir,
      surfaceRadius: WATER_RADIUS + 1.4,
      diskRadius: 3.1,
    });
    terrain.sitSpots.push({
      id: 'sit-bridge',
      label: 'Sakura Bridge',
      dir: bridgeDir,
      radius: WATER_RADIUS + 1.4,
      yawDir: latLonToDir(12, 180),
    });
  }

  // Animated Koi Fish swimming inside Sakura Canal!
  const koiColors = ['#f06841', '#f7f4e9', '#ebb949', '#e85d56'];
  for (let k = 0; k < 5; k++) {
    const pivot = new THREE.Group();
    const koi = new THREE.Group();
    const koiMat = createToonMaterial(koiColors[k % koiColors.length]);
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.65, 5), koiMat);
    body.rotation.x = Math.PI * 0.5;
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.25, 3), koiMat);
    tail.rotation.x = -Math.PI * 0.5;
    tail.position.z = -0.35;
    koi.add(body, tail);

    const kDir = latLonToDir(-8 + k * 5.5, 180);
    alignObjectOnPlanet(koi, kDir, WATER_RADIUS - 0.12, 0);
    pivot.add(koi);
    worldRoot.add(pivot);
    registry.koiFish.push({
      pivot,
      baseYaw: k * 0.25,
      phase: k * 1.4,
      radiusOffset: k * 0.04,
    });
  }

  // Tatami Tea Pavilion with Theo & Menthy Guestbook Easter Egg (lat 6, lon -162)
  {
    const pav = new THREE.Group();
    const floor = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.45, 4.4), createToonMaterial('#c8bc8c'));
    floor.position.y = 0.22;
    floor.receiveShadow = true;

    const beamMat = createToonMaterial('#6b4d3e');
    [
      [-1.95, -1.95],
      [1.95, -1.95],
      [-1.95, 1.95],
      [1.95, 1.95],
    ].forEach(([px, pz]) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.6, 6), beamMat);
      post.position.set(px, 1.55, pz);
      post.castShadow = true;
      pav.add(post);
    });

    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.65, 1.5, 4), createToonMaterial('#495663'));
    roof.rotation.y = Math.PI * 0.25;
    roof.position.y = 3.55;
    roof.castShadow = true;

    // Low tea table + matcha cups + Guestbook doodle!
    const table = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.35, 1.0), beamMat);
    table.position.set(0, 0.62, 0);
    const cupMat = createToonMaterial('#7fb883');
    const cup1 = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.14, 8), cupMat);
    cup1.position.set(-0.46, 0.86, 0.22);
    const cup2 = cup1.clone();
    cup2.position.set(0.46, 0.86, -0.22);

    const bookTex = makeGuestbookTexture();
    const book = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.05, 0.52),
      createToonMaterial('#ffffff', { map: bookTex }),
    );
    book.position.set(0, 0.82, 0);

    // Floor cushions (Zabuton)
    const cushMat = createToonMaterial('#db5f57');
    const cush1 = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 0.62), cushMat);
    cush1.position.set(-0.95, 0.5, 0.55);
    const cush2 = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 0.62), createToonMaterial('#5f91b8'));
    cush2.position.set(0.95, 0.5, -0.55);

    const pavDir = latLonToDir(6, -162);
    const { group: pavLantern, target: pavLanTarget } = createPaperLantern(
      'lantern-pavilion',
      pavDir,
      false,
    );
    pavLantern.position.set(0, 2.75, 1.9);
    registry.lanterns.push(pavLanTarget);

    pav.add(floor, roof, table, cup1, cup2, book, cush1, cush2, pavLantern);
    placeAtLatLon(pav, 6, -162, 0.35);

    terrain.platforms.push({
      id: 'tea-pavilion',
      dir: pavDir,
      surfaceRadius: sampleTerrain(pavDir).radius + 0.45,
      diskRadius: 2.35,
    });
    terrain.sitSpots.push({
      id: 'sit-tea-pavilion',
      label: 'Tea Pavilion Guestbook',
      dir: pavDir,
      radius: sampleTerrain(pavDir).radius + 0.45,
      yawDir: latLonToDir(2, 180),
    });
  }

  // Stylized Trees across Sakura Canal, Meadows & Foothills (Bloom-reactive!)
  const treeCoords: [number, number, boolean, number][] = [
    [-6, 170, true, 1.1],
    [10, 171, true, 1.05],
    [14, -170, true, 1.15],
    [-10, -168, true, 1.0],
    [18, -155, true, 0.95],
    [-14, 154, true, 1.0],
    [24, 140, true, 0.95],
    [26, -42, true, 1.05],
    [25, 36, true, 1.0],
    [-10, -45, false, 1.05],
    [8, -68, false, 1.1],
    [-4, -108, false, 1.0],
    [18, -110, false, 0.95],
    [32, 74, false, 0.9],
    [40, -15, false, 0.9],
    [42, 120, false, 0.88],
    [44, -125, false, 0.92],
  ];
  treeCoords.forEach(([lat, lon, sakura, scale], idx) => {
    const dir = latLonToDir(lat, lon);
    const { group, target } = createTreeGroup(`tree-${idx}`, dir, sakura, scale);
    placeAtLatLon(group, lat, lon, idx * 0.9);
    registry.trees.push(target);
  });

  // =========================================================================
  // 4. MT. FUJI ONSEN PEAK (+Y, lat 58..90)
  // =========================================================================
  // Small red overlook Torii on Fuji shoulder
  {
    const fujiTorii = createToriiGate(0.72);
    placeAtLatLon(fujiTorii, 66, 8, 0);
  }

  // Steaming Onsen Hot Spring Pool at lat 58, lon 16
  {
    const onsen = new THREE.Group();
    const rockMat = createToonMaterial('#7c828a');
    const woodDeck = createToonMaterial('#a77d56');
    const hotWaterMat = createToonMaterial('#76d9e3', {
      emissive: '#3da8b8',
      emissiveIntensity: 0.22,
    });

    const deck = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.4, 0.35, 10), woodDeck);
    deck.position.y = 0.18;
    deck.receiveShadow = true;

    const rim = new THREE.Mesh(new THREE.TorusGeometry(2.15, 0.42, 7, 12), rockMat);
    rim.rotation.x = Math.PI * 0.5;
    rim.position.y = 0.5;
    rim.castShadow = true;

    const poolWater = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.05, 0.25, 12), hotWaterMat);
    poolWater.position.y = 0.42;

    // Bamboo water spout
    const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.1, 6), bambooMat);
    spout.position.set(-1.8, 0.95, 0);
    spout.rotation.z = -0.8;

    // Stylized rising cel-shaded steam puffs
    const steamMat = createToonMaterial('#f7f9fa', { transparent: true, opacity: 0.85 });
    for (let s = 0; s < 5; s++) {
      const puffGroup = new THREE.Group();
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32 + (s % 2) * 0.1, 1), steamMat);
      puffGroup.add(puff);
      puffGroup.position.set(Math.cos(s * 1.4) * 0.85, 0.9 + s * 0.45, Math.sin(s * 1.4) * 0.85);
      puffGroup.userData.phase = s * 1.25;
      onsen.add(puffGroup);
      registry.onsenSteam.push(puffGroup);
    }

    const onsenDir = latLonToDir(58, 16);
    const { group: onsenLan, target: onsenLanTarget } = createPaperLantern(
      'lantern-onsen',
      onsenDir,
      false,
    );
    onsenLan.position.set(2.3, 1.4, 0.8);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.6, 6), woodDark);
    post.position.set(2.3, 0.8, 0.8);

    onsen.add(deck, rim, poolWater, spout, post, onsenLan);
    placeAtLatLon(onsen, 58, 16, 0.3);
    registry.lanterns.push(onsenLanTarget);

    terrain.platforms.push({
      id: 'onsen-deck',
      dir: onsenDir,
      surfaceRadius: sampleTerrain(onsenDir).radius + 0.4,
      diskRadius: 3.1,
    });
    terrain.sitSpots.push({
      id: 'sit-onsen',
      label: 'Fuji Hot Spring',
      dir: onsenDir,
      radius: sampleTerrain(onsenDir).radius + 0.35,
      yawDir: latLonToDir(0, 0),
    });
  }

  // =========================================================================
  // 5. EQUATOR COASTAL TRAIN (Enoden-style loop around lat -17.5°)
  // =========================================================================
  {
    const railRadius = PLANET_RADIUS + 0.34;
    const latRad = THREE.MathUtils.degToRad(-17.5);
    const ringRadius = Math.cos(latRad) * railRadius;
    const ringY = Math.sin(latRad) * railRadius;

    // Twin sleek rails
    const railMat = createToonMaterial('#49545e');
    const railRing = new THREE.Mesh(new THREE.TorusGeometry(ringRadius, 0.06, 6, 96), railMat);
    railRing.rotation.x = Math.PI * 0.5;
    railRing.position.y = ringY;
    worldRoot.add(railRing);

    // Animated two-car Enoden green-and-cream train
    const trainPivot = new THREE.Group();
    const carBodyMat = createToonMaterial('#508f62');
    const carTopMat = createToonMaterial('#f2ead1');
    const carWinMat = createToonMaterial('#90d2e8', {
      emissive: '#ffe9a6',
      emissiveIntensity: 0.25,
    });

    for (let c = 0; c < 2; c++) {
      const car = new THREE.Group();
      const lower = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.65, 2.35), carBodyMat);
      lower.position.y = 0.42;
      lower.castShadow = true;
      const upper = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.48, 2.3), carTopMat);
      upper.position.y = 0.96;
      upper.castShadow = true;
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.32, 1.85), carWinMat);
      win.position.y = 0.95;
      car.add(lower, upper, win);

      if (c === 0) {
        const hl = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 6), registry.trainHeadlightMat);
        hl.position.set(0, 0.55, 1.2);
        car.add(hl);
      }

      const angle = c * 0.088;
      const dir = new THREE.Vector3(
        Math.cos(latRad) * Math.sin(angle),
        Math.sin(latRad),
        Math.cos(latRad) * Math.cos(angle),
      ).normalize();
      const tangent = new THREE.Vector3(Math.cos(angle), 0, -Math.sin(angle)).normalize();
      const basis = buildSurfaceBasis(dir, tangent);
      car.position.copy(dir).multiplyScalar(railRadius);
      car.quaternion.copy(basis.quaternion);
      trainPivot.add(car);
    }

    worldRoot.add(trainPivot);
    registry.trainPivot = trainPivot;
  }

  // =========================================================================
  // 6. INSTANCED SWAYING GRASS TUFTS (420 blades across meadows & hills)
  // =========================================================================
  {
    const bladeGeo = new THREE.ConeGeometry(0.11, 0.45, 3);
    bladeGeo.translate(0, 0.22, 0);
    const bladeMat = createToonMaterial('#82c27e');
    const maxCount = 420;
    const grassMesh = new THREE.InstancedMesh(bladeGeo, bladeMat, maxCount);
    grassMesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    let placed = 0;
    for (let i = 0; i < 900 && placed < maxCount; i++) {
      const lat = ((i * 73) % 100) - 22;
      const lon = ((i * 137) % 360) - 180;
      const dir = latLonToDir(lat, lon);
      const sample = sampleTerrain(dir);
      if (sample.isWater || sample.isRoad || sample.isSnow || lat > 64) continue;

      alignObjectOnPlanet(dummy, dir, sample.radius - 0.02, i * 1.7);
      const sc = 0.75 + (i % 5) * 0.14;
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      grassMesh.setMatrixAt(placed, dummy.matrix);
      registry.grassDirs.push(dir);
      registry.grassBaseQuats.push(dummy.quaternion.clone());
      registry.grassBasePos.push(dummy.position.clone());
      placed++;
    }
    grassMesh.count = placed;
    grassMesh.instanceMatrix.needsUpdate = true;
    worldRoot.add(grassMesh);
    registry.grassInstanced = grassMesh;
  }

  return registry;
}
