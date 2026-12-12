import './style.css';
import * as THREE from 'three';
import {
  SKY_MODE_ORDER,
  type CharacterId,
  type DistrictId,
  type OutfitState,
  type PowerId,
  type SkyMode,
} from '../shared/protocol.ts';
import { SoundEngine } from './audio/SoundEngine.ts';
import { CharacterRig } from './character/CharacterRig.ts';
import { PlayerController } from './character/PlayerController.ts';
import { DEFAULT_OUTFITS, cloneOutfit } from './character/WardrobeCatalog.ts';
import { RoomClient } from './net/RoomClient.ts';
import { PowerSystem } from './powers/PowerSystem.ts';
import { SkyDome } from './rendering/SkyDome.ts';
import { ToonPipeline } from './rendering/ToonPipeline.ts';
import { HudController } from './ui/HudController.ts';
import { buildJapaneseWorld } from './world/Districts.ts';
import { EntitiesSystem } from './world/EntitiesSystem.ts';
import { MiniGameSystem, type MiniGameId } from './world/MiniGameSystem.ts';
import { PlanetTerrain } from './world/PlanetTerrain.ts';
import { ProgressionSystem } from './world/ProgressionSystem.ts';
import { TrainSystem } from './world/TrainSystem.ts';
import { WorldReactivity } from './world/WorldReactivity.ts';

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
const train = new TrainSystem(scene, terrain);
const entities = new EntitiesSystem(scene, terrain);
const progression = new ProgressionSystem(scene, terrain);
const reactivity = new WorldReactivity(scene, terrain, registry, sky, entities, train, progression);
const miniGames = new MiniGameSystem(scene, entities);
reactivity.attachMiniGames(miniGames);

const audio = new SoundEngine();
const powers = new PowerSystem(reactivity, audio);
const room = new RoomClient(scene);

let localChar: CharacterId = 'theo';
let localOutfit: OutfitState = cloneOutfit(DEFAULT_OUTFITS[localChar]);

const playerRig = new CharacterRig(localChar, localOutfit, false);
scene.add(playerRig.root);

const player = new PlayerController(
  playerRig,
  terrain,
  reactivity,
  entities,
  train,
  camera,
  canvas,
);
player.setCharacter(localChar);

const initialRoom = RoomClient.readRoomCodeFromUrl();

const cycleSky = (): void => {
  const cur = sky.getSkyMode();
  const next: SkyMode = SKY_MODE_ORDER[(SKY_MODE_ORDER.indexOf(cur) + 1) % SKY_MODE_ORDER.length];
  sky.setSkyMode(next);
  hud.setSkyMode(next);
  audio.setSkyAmbience(next);
  room.sendSkyChange(next);
  audio.playSwap();
};

const launchMiniGame = (game: MiniGameId): void => {
  audio.unlock();
  if (player.ridingTrain) player.exitTrain(false);
  if (game === 'rings') {
    player.teleportToDir(new THREE.Vector3(0, 0.05, 1).normalize(), 6.5);
    player.toggleFlight(true);
  }
  miniGames.start(game, player.up);
  audio.playCollect();
  hud.showToast(
    game === 'rings'
      ? '✈️ Ring Flight Rush! Follow the golden arrow through 12 sky hoops!'
      : game === 'arena'
        ? '👹 Yokai Arena! Chain Elemental Reactions for +200 bonus!'
        : '💥 Destruction Derby! Blast every golden crate & barrel!',
  );
};

const handleContextInteract = (): void => {
  audio.unlock();
  if (player.ridingTrain) {
    player.exitTrain(false);
    return;
  }
  if (train.isNearTrain(player.up, player.radius)) {
    if (player.boardTrain()) return;
  }
  const pillar = miniGames.findNearestPillar(player.up);
  if (pillar) {
    launchMiniGame(pillar.game);
    return;
  }
  const spot = terrain.findNearestSitSpot(player.up, player.radius);
  if (spot && player.grounded && !player.flying) {
    player.toggleSit();
  }
};

const hud = new HudController(uiRoot, initialRoom, audio.isMuted(), {
  onSelectTitleCharacter: (char) => {
    localChar = char;
    localOutfit = cloneOutfit(DEFAULT_OUTFITS[char]);
    player.setCharacter(char);
    playerRig.setCharacter(char, localOutfit);
  },
  onStartGame: (char, enteredCode) => {
    audio.unlock();
    localChar = char;
    localOutfit = cloneOutfit(DEFAULT_OUTFITS[char]);
    player.setCharacter(char);
    playerRig.setCharacter(char, localOutfit);
    player.setCameraMode('play');
    const code = enteredCode || RoomClient.generateRoomCode();
    room.connect(code, char, localOutfit);
    hud.setProgress(progression.progress, terrain.sitSpots);
  },
  onSelectPower: (power) => {
    powers.setActivePower(power);
  },
  onCastPower: () => {
    audio.unlock();
    const castEvent = powers.cast(player, player.computeAimTarget());
    if (castEvent) room.sendPowerCast(castEvent);
  },
  onCycleSky: () => {
    audio.unlock();
    cycleSky();
  },
  onToggleFlight: () => {
    audio.unlock();
    player.toggleFlight();
  },
  onToggleSit: () => {
    audio.unlock();
    player.toggleSit();
  },
  onContextInteract: () => handleContextInteract(),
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
    player.setCharacter(nextChar);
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
  onStartMiniGame: (game) => launchMiniGame(game),
  onStopMiniGame: () => {
    miniGames.stop(false);
    hud.showToast('Mini-game ended');
  },
  onTeleportToSpot: (spotId) => {
    const spot = progression.getStampSpotById(spotId);
    if (!spot) return;
    player.teleportToDir(spot.dir, 0.25);
    hud.showToast(`Fast-traveled to ${spot.label}`);
  },
});

hud.setProgress(progression.progress, terrain.sitSpots);

// Wire Progression callbacks
progression.onProgressChanged = () => {
  hud.setProgress(progression.progress, terrain.sitSpots);
};
progression.onAchievementUnlocked = (ach) => {
  audio.playAchievement();
  hud.showAchievement(ach);
};
progression.onStampCollected = (label, _blurb, total, max) => {
  audio.playCollect();
  hud.showToast(`🎫 Stamp Collected: ${label} (${total}/${max})`);
};
progression.onTreasureCollected = (def, total, max) => {
  audio.playCollect();
  hud.showToast(`💎 Found ${def.name}! (${total}/${max})`);
};

// Wire Reactivity sound & discovery hooks
reactivity.onPropDestroyedSound = () => audio.playSmash();
reactivity.onMonsterHitSound = (killed) => audio.playMonsterHit(killed);
reactivity.onTreasureRevealed = (label) => {
  audio.playCollect();
  hud.showToast(`✨ Something shiny popped out of the ${label}!`);
};

// Wire MiniGame callbacks
miniGames.onStateChanged = (st) => hud.setMiniGameState(st);
miniGames.onRingPassed = (idx, total) => {
  audio.playRingChime(idx);
  player.grantSpeedBoost(1.5);
  hud.showToast(`Ring ${idx}/${total}! ✈️`);
};
miniGames.onSpawnDebris = (pos, colors) => reactivity.spawnDebrisBurst(pos, colors, 10);
miniGames.onFinished = (game, score, elapsedSec, completed) => {
  if (game === 'rings') {
    if (completed) {
      progression.recordMiniGameResult('rings', score, elapsedSec);
      audio.playAchievement();
      hud.showToast(`✈️ Ring Rush Complete in ${elapsedSec.toFixed(1)}s! Score: ${score}`);
    } else {
      hud.showToast(`⏱️ Time’s up! Ring Rush score: ${score}`);
    }
  } else {
    progression.recordMiniGameResult(game, score);
    audio.playAchievement();
    hud.showToast(
      `${game === 'arena' ? '👹 Yokai Arena' : '💥 Destruction Derby'} Finished! Score: ${score}`,
    );
  }
};

// Wire PlayerController events
player.onFlightToggled = (flying) => {
  hud.setFlightState(flying);
  audio.playFlightToggle(flying);
};
player.onJump = () => audio.playJump();
player.onCannotSit = () => {
  hud.showToast('Land on solid ground before sitting!');
};
player.onSitToggled = (sitting, label, spotId) => {
  hud.setSitState(sitting);
  if (sitting && spotId) {
    const isNew = progression.collectStamp(spotId);
    if (!isNew && label) hud.showToast(`Relaxing at ${label} ✓`);
  }
};
player.onTrainToggled = (riding) => {
  hud.setTrainState(riding);
  hud.setSitState(riding);
  if (riding) {
    audio.playTrainChime();
    progression.recordTrainBoarded();
    hud.showToast('🚃 All aboard the Enoden Coastal Express! (R to exit)');
  } else {
    audio.playJump();
  }
};
player.onTrainTravel = (deltaRad) => {
  progression.recordTrainTravel(deltaRad);
};
player.onCastRequested = (aimTargetWorld) => {
  audio.unlock();
  const castEvent = powers.cast(player, aimTargetWorld);
  if (castEvent) room.sendPowerCast(castEvent);
};
player.onHotkey = (action) => {
  if (action === 'wardrobe') hud.toggleWardrobe();
  else if (action === 'emote') hud.toggleEmoteMenu();
  else if (action === 'journal') hud.toggleJournal();
  else if (action === 'minigames') hud.toggleMiniGames();
  else if (action === 'sky') {
    audio.unlock();
    cycleSky();
  } else if (action === 'interact') {
    handleContextInteract();
  } else if (action === 'escape') {
    if (!hud.closeAllDrawers() && miniGames.activeGame) {
      miniGames.stop(false);
      hud.showToast('Mini-game stopped');
    }
  } else if (action.startsWith('power:')) {
    const p = action.split(':')[1] as PowerId;
    powers.setActivePower(p);
    hud.setActivePower(p);
  }
};

powers.onComboTriggered = (label) => hud.showToast(label);

// Wire Room multiplayer events
room.onAssignedCharacter = (assigned) => {
  if (assigned !== localChar) {
    localChar = assigned;
    localOutfit = cloneOutfit(DEFAULT_OUTFITS[assigned]);
    player.setCharacter(assigned);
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
};

// Resize handling
window.addEventListener('resize', () => {
  const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  pipeline.resize(window.innerWidth, window.innerHeight, nextDpr);
});

// Lightweight inspection handle for verification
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
        ridingTrain: boolean;
        grounded: boolean;
        altitude: number;
        outfit: OutfitState;
        world: ReturnType<WorldReactivity['getSummaryCounts']>;
        progress: typeof progression.progress;
        npcsCount: number;
        aliveMonstersCount: number;
        activeMiniGame: MiniGameId | null;
      };
      teleportToDistrict: (district: DistrictId) => void;
      setSkyMode: (mode: SkyMode) => void;
      startMiniGame: (game: MiniGameId) => void;
      boardTrainNow: () => void;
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
    ridingTrain: player.ridingTrain,
    grounded: player.grounded,
    altitude: player.radius,
    outfit: localOutfit,
    world: reactivity.getSummaryCounts(),
    progress: progression.progress,
    npcsCount: entities.npcs.length,
    aliveMonstersCount: entities.monsters.filter((m) => m.alive).length,
    activeMiniGame: miniGames.activeGame,
  }),
  teleportToDistrict: (district) => player.teleportToDistrict(district),
  setSkyMode: (mode) => {
    sky.setSkyMode(mode, true);
    hud.setSkyMode(mode);
  },
  startMiniGame: (game) => launchMiniGame(game),
  boardTrainNow: () => {
    const car = train.getCarWorldInfo(0);
    player.teleportToDir(car.dir, 0);
    player.boardTrain();
  },
  bringNearPartner: () => {
    const p = room.getPartnerSummary();
    if (!p.pos) return;
    const pDir = new THREE.Vector3(...p.pos).normalize();
    const tangent = new THREE.Vector3(0, 1, 0).cross(pDir).normalize();
    if (tangent.lengthSq() < 0.01) tangent.set(1, 0, 0);
    const nearDir = pDir.clone().addScaledVector(tangent, 0.075).normalize();
    player.teleportToDir(nearDir, 0);
  },
};

// Main animation loop
let lastTime = performance.now();
let lastDistrict: DistrictId = player.currentDistrict;
let lastPrompt: string | null = null;

function computeContextPrompt(): string | null {
  if (player.ridingTrain) {
    return '[R] 🚃 Exit Enoden Train (or F to fly off)';
  }
  if (train.isNearTrain(player.up, player.radius)) {
    return '[R] 🚃 Board Enoden Train';
  }
  const pillar = miniGames.findNearestPillar(player.up);
  if (pillar) {
    return `[R] 🎮 Start ${pillar.label}`;
  }
  if (player.grounded && !player.flying && !player.sitting) {
    const spot = terrain.findNearestSitSpot(player.up, player.radius);
    if (spot) {
      const collected = progression.progress.stamps.includes(spot.id);
      return collected
        ? `[G] 🪑 Sit at ${spot.label}`
        : `[G] 🎫 Sit & Collect Stamp: ${spot.label}`;
    }
  }
  return null;
}

function tick(now: number): void {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  const isNight = sky.getSkyMode() === 'neon-night' || sky.getSkyMode() === 'snowy-twilight';
  train.update(dt, isNight);

  player.update(dt);
  if (player.currentDistrict !== lastDistrict) {
    lastDistrict = player.currentDistrict;
    hud.setDistrict(lastDistrict);
  }

  const pos = player.getWorldPosition();
  entities.update(dt, player.up);
  progression.update(dt, pos);
  miniGames.update(dt, pos, player.up);

  const prompt = computeContextPrompt();
  if (prompt !== lastPrompt) {
    lastPrompt = prompt;
    hud.setContextPrompt(prompt);
  }

  room.sendSnapshot(
    pos,
    playerRig.root.quaternion,
    player.planarSpeed,
    player.flying,
    player.sitting,
    localOutfit,
    player.ridingTrain,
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
