import * as THREE from 'three';
import type { ComboId, DistrictId } from '../../shared/protocol.ts';
import {
  PLANET_RADIUS,
  alignObjectOnPlanet,
  geodesicDistance,
  latLonToDir,
} from '../math/SphereMath.ts';
import { createToonMaterial, createUnlitMaterial } from '../rendering/ToonMaterial.ts';
import { PlanetTerrain, sampleTerrain } from './PlanetTerrain.ts';

export interface TreasureDef {
  id: string;
  name: string;
  district: DistrictId;
  hint: string;
  blurb: string;
  lat: number;
  lon: number;
  altitudeOffset: number;
  color: string;
  hiddenUntilRevealed?: boolean;
}

export interface TreasureRuntime {
  def: TreasureDef;
  dir: THREE.Vector3;
  radius: number;
  group: THREE.Group;
  revealed: boolean;
  collected: boolean;
}

export interface AchievementDef {
  id: string;
  icon: string;
  title: string;
  desc: string;
}

export interface SavedProgress {
  stamps: string[];
  treasures: string[];
  achievements: string[];
  reactionsSeen: ComboId[];
  propsDestroyed: number;
  monstersDefeated: number;
  kaijuDefeated: boolean;
  trainBoarded: boolean;
  trainRadiansRidden: number;
  bestRingTime: number | null;
  bestArenaScore: number;
  bestDerbyScore: number;
}

const STORAGE_KEY = 'walk:progress:v2';

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'ach-first-stamp', icon: '🎫', title: 'First Stamp!', desc: 'Sit at your first Tourist Attraction spot.' },
  { id: 'ach-five-stamps', icon: '🗺️', title: 'Japan Sightseer', desc: 'Collect 5 Tourist Stamps around the planet.' },
  { id: 'ach-all-stamps', icon: '👑', title: 'Grand Stamp Rally', desc: 'Collect all 10 Tourist Attraction Stamps!' },
  { id: 'ach-first-treasure', icon: '✨', title: 'Curious Explorer', desc: 'Discover your first hidden map treasure.' },
  { id: 'ach-six-treasures', icon: '🧭', title: 'Relic Hunter', desc: 'Find 6 hidden curiosities across Japan.' },
  { id: 'ach-all-treasures', icon: '💎', title: 'Master Treasure Hunter', desc: 'Find all 12 hidden map treasures!' },
  { id: 'ach-smash-10', icon: '💥', title: 'Wrecking Crew', desc: 'Destroy 10 props with superpowers.' },
  { id: 'ach-smash-30', icon: '🔥', title: 'Total Mayhem', desc: 'Obliterate 30 props across the globe!' },
  { id: 'ach-first-reaction', icon: '⚗️', title: 'Elemental Alchemist', desc: 'Trigger your first Elemental Reaction.' },
  { id: 'ach-all-reactions', icon: '🌈', title: 'Master of Elements', desc: 'Trigger all 6 unique Elemental Reactions!' },
  { id: 'ach-yokai-5', icon: '👹', title: 'Yokai Buster', desc: 'Defeat 5 roaming monsters.' },
  { id: 'ach-kaiju', icon: '🦖', title: 'Kaiju Slayer', desc: 'Take down the giant Mini-Kaiju boss!' },
  { id: 'ach-train-board', icon: '🚃', title: 'All Aboard!', desc: 'Hop onto the Enoden coastal train.' },
  { id: 'ach-train-loop', icon: '🌏', title: 'Around Tiny Japan', desc: 'Ride the train a full loop around the planet.' },
  { id: 'ach-sky-ace', icon: '✈️', title: 'Sky Ace', desc: 'Complete the Ring Flight Rush mini-game.' },
  { id: 'ach-arcade-champ', icon: '🏆', title: 'Mini-Game Champion', desc: 'Score 800+ in Yokai Arena or Destruction Derby.' },
];

export const TREASURE_DEFS: TreasureDef[] = [
  {
    id: 'treasure-maneki',
    name: 'Golden Maneki-Neko',
    district: 'neon-yokocho',
    hint: 'Fly onto the roof of the Arcade in Neon Yokocho.',
    blurb: 'A lucky beckoning cat gleaming above the neon alley!',
    lat: 12,
    lon: 14,
    altitudeOffset: 5.2,
    color: '#f5c94c',
  },
  {
    id: 'treasure-melonpan',
    name: 'Secret Melonpan Stash',
    district: 'neon-yokocho',
    hint: 'Check behind the cozy Cafe in Neon Yokocho.',
    blurb: 'Still warm and crispy straight from the bakery oven.',
    lat: -5.5,
    lon: -20.5,
    altitudeOffset: 0.75,
    color: '#f2be6b',
  },
  {
    id: 'treasure-famicom',
    name: 'Retro Famicom Cartridge',
    district: 'neon-yokocho',
    hint: 'Smash the wooden crate behind the Arcade!',
    blurb: 'A classic gold-shell cartridge survived your laser blast.',
    lat: 14.8,
    lon: 19.5,
    altitudeOffset: 0.85,
    color: '#e85d56',
    hiddenUntilRevealed: true,
  },
  {
    id: 'treasure-gachapon',
    name: 'Lucky Gachapon Capsule',
    district: 'neon-yokocho',
    hint: 'Blast or zap the red Vending Machine in Yokocho!',
    blurb: 'Contains a rare miniature Enoden train keychain!',
    lat: 5.5,
    lon: 7.8,
    altitudeOffset: 0.95,
    color: '#75e6ff',
    hiddenUntilRevealed: true,
  },
  {
    id: 'treasure-kitsune-mask',
    name: 'Ancient Kitsune Mask',
    district: 'torii-shrine',
    hint: 'Look directly behind the hilltop Shinto Shrine.',
    blurb: 'Painted with red festival swirls for lucky mischief.',
    lat: 10.2,
    lon: 100.5,
    altitudeOffset: 0.85,
    color: '#faf6eb',
  },
  {
    id: 'treasure-flute',
    name: 'Jade Bamboo Flute',
    district: 'torii-shrine',
    hint: 'Wander deep into the eastern Bamboo Grove.',
    blurb: 'Hums softly whenever elemental wind blows nearby.',
    lat: 19,
    lon: 118,
    altitudeOffset: 0.85,
    color: '#66d9a3',
  },
  {
    id: 'treasure-sky-lantern',
    name: 'Floating Sky Charm',
    district: 'sakura-canal',
    hint: 'Fly high into the sky directly above Sakura Bridge!',
    blurb: 'Drifts weightlessly above the cherry-blossom canal.',
    lat: 2,
    lon: 180,
    altitudeOffset: 9.5,
    color: '#ff9ad5',
  },
  {
    id: 'treasure-origami',
    name: 'Origami Crane Crown',
    district: 'sakura-canal',
    hint: 'Check along the grassy canal bank near Sakura Bridge.',
    blurb: 'Folded from shimmering festival washi paper.',
    lat: -3.5,
    lon: 171,
    altitudeOffset: 0.85,
    color: '#ffb5d0',
  },
  {
    id: 'treasure-polaroid',
    name: 'Theo & Menthy Polaroid',
    district: 'sakura-canal',
    hint: 'Fly onto the roof of the Sakura Tea Pavilion!',
    blurb: 'A snapshots memory from the road trip across Japan ♥',
    lat: 6,
    lon: -162,
    altitudeOffset: 4.5,
    color: '#ffe073',
  },
  {
    id: 'treasure-shinkansen',
    name: 'Golden Train Pass',
    district: 'sakura-canal',
    hint: 'Land on the roof of Sakura-Hama coastal train station.',
    blurb: 'Unlimited first-class rides around the tiny planet!',
    lat: -11.6,
    lon: 180,
    altitudeOffset: 3.9,
    color: '#ffd166',
  },
  {
    id: 'treasure-yuzu',
    name: 'Golden Yuzu Bath Bomb',
    district: 'fuji-onsen',
    hint: 'Search around the rocky edge of Mt. Fuji’s Hot Spring.',
    blurb: 'Smells intensely citrusy and turns bathwater sparkling gold.',
    lat: 55.5,
    lon: 24,
    altitudeOffset: 0.85,
    color: '#ffaa3b',
  },
  {
    id: 'treasure-meteor',
    name: 'Fuji Crater Star Shard',
    district: 'fuji-onsen',
    hint: 'Climb or fly straight into the snowy North Pole crater of Mt. Fuji!',
    blurb: 'A glowing cosmic crystal resting at the roof of the world.',
    lat: 89.2,
    lon: 0,
    altitudeOffset: 1.0,
    color: '#b894ff',
  },
];

function createEmptyProgress(): SavedProgress {
  return {
    stamps: [],
    treasures: [],
    achievements: [],
    reactionsSeen: [],
    propsDestroyed: 0,
    monstersDefeated: 0,
    kaijuDefeated: false,
    trainBoarded: false,
    trainRadiansRidden: 0,
    bestRingTime: null,
    bestArenaScore: 0,
    bestDerbyScore: 0,
  };
}

export class ProgressionSystem {
  readonly root = new THREE.Group();
  readonly treasures: TreasureRuntime[] = [];
  progress: SavedProgress;

  private readonly terrain: PlanetTerrain;
  private time = 0;

  onAchievementUnlocked?: (ach: AchievementDef) => void;
  onStampCollected?: (label: string, blurb: string, total: number, max: number) => void;
  onTreasureCollected?: (def: TreasureDef, total: number, max: number) => void;
  onProgressChanged?: () => void;

  constructor(scene: THREE.Scene, terrain: PlanetTerrain) {
    this.terrain = terrain;
    this.progress = this.loadProgress();
    scene.add(this.root);
    this.buildTreasures();
    this.refreshStampMarkers();
  }

  private loadProgress(): SavedProgress {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createEmptyProgress();
      const parsed = JSON.parse(raw) as Partial<SavedProgress>;
      return { ...createEmptyProgress(), ...parsed };
    } catch {
      return createEmptyProgress();
    }
  }

  private saveProgress(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.progress));
    } catch {
      // Ignore storage errors
    }
    this.onProgressChanged?.();
  }

  private buildTreasures(): void {
    const collectedSet = new Set(this.progress.treasures);
    const haloMat = createUnlitMaterial('#ffe88a', { transparent: true, opacity: 0.42 });

    for (const def of TREASURE_DEFS) {
      const dir = latLonToDir(def.lat, def.lon);
      const baseR = sampleTerrain(dir).radius;
      const radius = baseR + def.altitudeOffset;

      const group = new THREE.Group();
      const bodyMat = createToonMaterial(def.color, {
        emissive: def.color,
        emissiveIntensity: 0.35,
      });

      const gem = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 0), bodyMat);
      gem.castShadow = true;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.06, 6, 18), haloMat);
      ring.rotation.x = Math.PI * 0.5;
      ring.userData.noOutline = true;
      group.add(gem, ring);

      alignObjectOnPlanet(group, dir, radius, 0);
      const collected = collectedSet.has(def.id);
      const revealed = !def.hiddenUntilRevealed;
      group.visible = revealed && !collected;
      this.root.add(group);

      this.treasures.push({ def, dir, radius, group, revealed, collected });
    }
  }

  private refreshStampMarkers(): void {
    const stamped = new Set(this.progress.stamps);
    for (const spot of this.terrain.sitSpots) {
      if (!spot.markerMesh) continue;
      const mat = spot.markerMesh.material as THREE.MeshToonMaterial;
      if (stamped.has(spot.id)) {
        mat.color.set('#5fd99b');
        mat.emissive.set('#38b578');
        spot.markerMesh.scale.set(0.65, 0.65, 0.65);
      } else {
        mat.color.set('#f5c94c');
        mat.emissive.set('#f5b832');
        spot.markerMesh.scale.set(1, 1.25, 1);
      }
    }
  }

  private unlock(id: string): void {
    if (this.progress.achievements.includes(id)) return;
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return;
    this.progress.achievements.push(id);
    this.saveProgress();
    this.onAchievementUnlocked?.(def);
  }

  revealTreasure(treasureId: string): boolean {
    const t = this.treasures.find((tr) => tr.def.id === treasureId);
    if (!t || t.collected || t.revealed) return false;
    t.revealed = true;
    t.group.visible = true;
    return true;
  }

  collectStamp(spotId: string): boolean {
    const spot = this.terrain.sitSpots.find((s) => s.id === spotId);
    if (!spot) return false;
    const isNew = !this.progress.stamps.includes(spotId);
    if (isNew) {
      this.progress.stamps.push(spotId);
      this.refreshStampMarkers();
      this.saveProgress();
      this.onStampCollected?.(
        spot.label,
        spot.blurb,
        this.progress.stamps.length,
        this.terrain.sitSpots.length,
      );
      if (this.progress.stamps.length >= 1) this.unlock('ach-first-stamp');
      if (this.progress.stamps.length >= 5) this.unlock('ach-five-stamps');
      if (this.progress.stamps.length >= this.terrain.sitSpots.length) this.unlock('ach-all-stamps');
    }
    return isNew;
  }

  recordPropDestroyed(count = 1): void {
    if (count <= 0) return;
    this.progress.propsDestroyed += count;
    this.saveProgress();
    if (this.progress.propsDestroyed >= 10) this.unlock('ach-smash-10');
    if (this.progress.propsDestroyed >= 30) this.unlock('ach-smash-30');
  }

  recordReaction(combo: ComboId): void {
    if (!this.progress.reactionsSeen.includes(combo)) {
      this.progress.reactionsSeen.push(combo);
    }
    this.saveProgress();
    this.unlock('ach-first-reaction');
    if (this.progress.reactionsSeen.length >= 6) this.unlock('ach-all-reactions');
  }

  recordMonsterDefeated(isBoss: boolean): void {
    this.progress.monstersDefeated += 1;
    if (isBoss) this.progress.kaijuDefeated = true;
    this.saveProgress();
    if (this.progress.monstersDefeated >= 5) this.unlock('ach-yokai-5');
    if (isBoss) this.unlock('ach-kaiju');
  }

  recordTrainBoarded(): void {
    if (!this.progress.trainBoarded) {
      this.progress.trainBoarded = true;
      this.saveProgress();
    }
    this.unlock('ach-train-board');
  }

  recordTrainTravel(deltaRad: number): void {
    if (deltaRad <= 0) return;
    const prev = this.progress.trainRadiansRidden;
    this.progress.trainRadiansRidden += deltaRad;
    if (prev < Math.PI * 2 && this.progress.trainRadiansRidden >= Math.PI * 2) {
      this.saveProgress();
      this.unlock('ach-train-loop');
    }
  }

  recordMiniGameResult(game: 'rings' | 'arena' | 'derby', score: number, elapsedSec?: number): void {
    if (game === 'rings' && elapsedSec !== undefined) {
      if (this.progress.bestRingTime === null || elapsedSec < this.progress.bestRingTime) {
        this.progress.bestRingTime = Number(elapsedSec.toFixed(1));
      }
      this.saveProgress();
      this.unlock('ach-sky-ace');
    } else if (game === 'arena') {
      if (score > this.progress.bestArenaScore) this.progress.bestArenaScore = score;
      this.saveProgress();
      if (score >= 800) this.unlock('ach-arcade-champ');
    } else if (game === 'derby') {
      if (score > this.progress.bestDerbyScore) this.progress.bestDerbyScore = score;
      this.saveProgress();
      if (score >= 800) this.unlock('ach-arcade-champ');
    }
  }

  update(dt: number, playerWorldPos: THREE.Vector3): void {
    this.time += dt;
    for (const t of this.treasures) {
      if (t.collected || !t.revealed) continue;
      t.group.rotation.y += dt * 1.9;
      const bob = Math.sin(this.time * 3.2 + t.radius) * 0.16;
      const worldPos = t.dir.clone().multiplyScalar(t.radius + bob);
      t.group.position.copy(worldPos);

      if (worldPos.distanceTo(playerWorldPos) < 2.15) {
        t.collected = true;
        t.group.visible = false;
        if (!this.progress.treasures.includes(t.def.id)) {
          this.progress.treasures.push(t.def.id);
          this.saveProgress();
          this.onTreasureCollected?.(t.def, this.progress.treasures.length, this.treasures.length);
          if (this.progress.treasures.length >= 1) this.unlock('ach-first-treasure');
          if (this.progress.treasures.length >= 6) this.unlock('ach-six-treasures');
          if (this.progress.treasures.length >= this.treasures.length) {
            this.unlock('ach-all-treasures');
          }
        }
      }
    }
  }

  getStampSpotById(id: string) {
    return this.terrain.sitSpots.find((s) => s.id === id) ?? null;
  }

  /** Helper to compute distance from player to a tourist spot for compass hints. */
  getDistanceToSpot(playerUp: THREE.Vector3, spotDir: THREE.Vector3): number {
    return Math.round(geodesicDistance(playerUp, spotDir, PLANET_RADIUS));
  }
}
