import './style.css';
import * as THREE from 'three';
import type { CharacterId, DistrictId, OutfitState, PowerId } from '../shared/protocol.ts';
import { SoundEngine } from './audio/SoundEngine.ts';
import { CharacterRig } from './character/CharacterRig.ts';
import { PlayerController } from './character/PlayerController.ts';
import { DEFAULT_OUTFITS, cloneOutfit } from './character/WardrobeCatalog.ts';
import { RoomClient } from './net/RoomClient.ts';
import { PowerSystem } from './powers/PowerSystem.ts';
import { SkyDome } from './rendering/SkyDome.ts';
import { ToonPipeline } from './rendering/ToonPipeline.ts';
import { buildJapaneseWorld } from './world/Districts.ts';
import { PlanetTerrain } from './world/PlanetTerrain.ts';
import { WorldReactivity } from './world/WorldReactivity.ts';
import { HudController } from './ui/HudController.ts';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLDivElement;

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  powerPreference: 'high-performance',
});
const dpr = Math.min(window.devicePixelRatio || 1, 2);
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  42,
  window.innerWidth / window.innerHeight,
  0.3,
  300,
);

const pipeline = new ToonPipeline(renderer, window.innerWidth, window.innerHeight, dpr);
const sky = new SkyDome(scene);
const terrain = new PlanetTerrain(scene);
const registry = buildJapaneseWorld(scene, terrain);
const reactivity = new WorldReactivity(scene, terrain, registry, sky);
const audio = new SoundEngine();
const powers = new PowerSystem(reactivity, audio);
const room = new RoomClient(scene);

let localChar: CharacterId = 'theo';
let localOutfit: OutfitState = cloneOutfit(DEFAULT_OUTFITS[localChar]);

const playerRig = new CharacterRig(localChar, localOutfit, false);
scene.add(playerRig.root);

const player = new PlayerController(playerRig, terrain, reactivity, camera, canvas);

const initialRoom = RoomClient.readRoomCodeFromUrl();

const hud = new HudController(uiRoot, initialRoom, audio.isMuted(), {
  onSelectTitleCharacter: (char) => {
    localChar = char;
    localOutfit = cloneOutfit(DEFAULT_OUTFITS[char]);
    playerRig.setCharacter(char, localOutfit);
  },
  onStartGame: (char, enteredCode) => {
    audio.unlock();
    localChar = char;
    localOutfit = cloneOutfit(DEFAULT_OUTFITS[char]);
    playerRig.setCharacter(char, localOutfit);
    player.setCameraMode('play');
    const code = enteredCode || RoomClient.generateRoomCode();
    room.connect(code, char, localOutfit);
  },
  onSelectPower: (power) => {
    powers.setActivePower(power);
  },
  onCastPower: () => {
    audio.unlock();
    const castEvent = powers.cast(player);
    if (castEvent) {
      room.sendPowerCast(castEvent);
      hud.setSkyMode(reactivity.getSummaryCounts().skyMode);
      audio.setSkyAmbience(reactivity.getSummaryCounts().skyMode);
    }
  },
  onToggleFlight: () => {
    audio.unlock();
    player.toggleFlight();
  },
  onToggleSit: () => {
    audio.unlock();
    player.toggleSit();
  },
  onToggleWardrobe: (open) => {
    player.setCameraMode(open ? 'wardrobe' : 'play');
  },
  onChangeOutfit: (outfit) => {
    localOutfit = cloneOutfit(outfit);
    playerRig.applyOutfit(localOutfit);
    room.sendOutfit(localOutfit);
    audio.playSwap();
  },
  onSwapCharacter: () => {
    const nextChar: CharacterId = localChar === 'theo' ? 'menthy' : 'theo';
    localChar = nextChar;
    localOutfit = cloneOutfit(DEFAULT_OUTFITS[nextChar]);
    playerRig.setCharacter(nextChar, localOutfit);
    hud.setCharacter(nextChar, localOutfit);
    room.sendSwapCharacter(nextChar, localOutfit);
    audio.playSwap();
    hud.showToast(`Playing as ${nextChar === 'theo' ? 'Theo' : 'Menthy'}`);
  },
  onSendEmote: (emoji) => {
    audio.unlock();
    playerRig.triggerEmote(emoji);
    room.sendEmote(emoji);
    audio.playEmote();
  },
  onToggleMute: () => audio.toggleMute(),
  onResetPlanet: () => {
    reactivity.resetWorld();
    room.sendWorldReset();
    hud.setSkyMode('golden-afternoon');
    audio.setSkyAmbience('golden-afternoon');
  },
});

// Wire controller events
player.onFlightToggled = (flying) => {
  hud.setFlightState(flying);
  audio.playFlightToggle(flying);
};
player.onJump = () => audio.playJump();
player.onSitToggled = (sitting, label) => {
  hud.setSitState(sitting);
  if (sitting && label) hud.showToast(`Chilling at ${label}`);
};
player.onCanvasClickCast = () => {
  audio.unlock();
  const castEvent = powers.cast(player);
  if (castEvent) {
    room.sendPowerCast(castEvent);
    hud.setSkyMode(reactivity.getSummaryCounts().skyMode);
    audio.setSkyAmbience(reactivity.getSummaryCounts().skyMode);
  }
};
player.onHotkey = (action) => {
  if (action === 'wardrobe') hud.toggleWardrobe();
  else if (action === 'emote') hud.toggleEmoteMenu();
  else if (action.startsWith('power:')) {
    const p = action.split(':')[1] as PowerId;
    powers.setActivePower(p);
    hud.setActivePower(p);
  }
};

powers.onComboTriggered = (label) => hud.showToast(label);

// Wire Room events
room.onAssignedCharacter = (assigned) => {
  if (assigned !== localChar) {
    localChar = assigned;
    localOutfit = cloneOutfit(DEFAULT_OUTFITS[assigned]);
    playerRig.setCharacter(assigned, localOutfit);
    hud.setCharacter(assigned, localOutfit);
    hud.showToast(`Joined as ${assigned === 'theo' ? 'Theo' : 'Menthy'}!`);
  }
};
room.onStatusChanged = (status, code, partnerChar) => {
  hud.setRoomStatus(status, code, partnerChar);
};
room.onWorldSync = (ws) => {
  reactivity.syncFromWorldState(ws);
  hud.setSkyMode(ws.skyMode);
  audio.setSkyAmbience(ws.skyMode);
};
room.onPartnerPowerCast = (event) => {
  reactivity.applyRemoteOrComboEvent(event);
  powers.recordPartnerCast(event);
  hud.setSkyMode(reactivity.getSummaryCounts().skyMode);
};

// Resize handling
window.addEventListener('resize', () => {
  const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  pipeline.resize(window.innerWidth, window.innerHeight, nextDpr);
});

// Expose lightweight inspection & verification handle
declare global {
  interface Window {
    __WALK__?: {
      getState: () => {
        roomStatus: string;
        roomCode: string;
        localCharacter: CharacterId;
        partner: ReturnType<RoomClient['getPartnerSummary']>;
        district: DistrictId;
        flying: boolean;
        sitting: boolean;
        altitude: number;
        outfit: OutfitState;
        world: ReturnType<WorldReactivity['getSummaryCounts']>;
      };
      teleportToDistrict: (district: DistrictId) => void;
      bringNearPartner: () => void;
    };
  }
}

window.__WALK__ = {
  getState: () => ({
    roomStatus: room.status,
    roomCode: room.roomCode,
    localCharacter: localChar,
    partner: room.getPartnerSummary(),
    district: player.currentDistrict,
    flying: player.flying,
    sitting: player.sitting,
    altitude: player.radius,
    outfit: localOutfit,
    world: reactivity.getSummaryCounts(),
  }),
  teleportToDistrict: (district) => {
    player.teleportToDistrict(district);
  },
  bringNearPartner: () => {
    const p = room.getPartnerSummary();
    if (!p.pos) return;
    const pDir = new THREE.Vector3(...p.pos).normalize();
    const tangent = new THREE.Vector3(0, 1, 0).cross(pDir).normalize();
    if (tangent.lengthSq() < 0.01) tangent.set(1, 0, 0);
    const nearDir = pDir.clone().addScaledVector(tangent, 0.075).normalize();
    player.up.copy(nearDir);
    player.forward.copy(pDir.clone().sub(nearDir).normalize());
    player.radius = terrain.getGroundHeight(player.up, 42, 0).groundRadius;
    player.flying = false;
    player.sitting = false;
    player.grounded = true;
  },
};

// Main animation loop
let lastTime = performance.now();
let lastDistrict: DistrictId = player.currentDistrict;

function tick(now: number): void {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  player.update(dt);
  if (player.currentDistrict !== lastDistrict) {
    lastDistrict = player.currentDistrict;
    hud.setDistrict(lastDistrict);
  }

  const pos = player.getWorldPosition();
  room.sendSnapshot(
    pos,
    playerRig.root.quaternion,
    player.planarSpeed,
    player.flying,
    player.sitting,
    localOutfit,
  );
  room.update(dt);

  reactivity.update(dt);
  terrain.update(dt, reactivity.getSummaryCounts().sparkedCount > 0);
  sky.update(dt, reactivity.getWindBoost());
  pipeline.setInkColor(sky.currentInkColor, 0.84);
  audio.update(dt);
  hud.update(dt);

  pipeline.render(scene, camera);
}

requestAnimationFrame(tick);
