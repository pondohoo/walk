import * as THREE from 'three';
import type {
  ComboId,
  ElementType,
  PowerCastEvent,
  PowerId,
  SkyMode,
  WorldState,
} from '../../shared/protocol.ts';
import {
  PLANET_RADIUS,
  alignObjectOnPlanet,
  buildSurfaceBasis,
  geodesicDistance,
} from '../math/SphereMath.ts';
import { createToonMaterial, createUnlitMaterial } from '../rendering/ToonMaterial.ts';
import type { SkyDome } from '../rendering/SkyDome.ts';
import type { DestructibleTarget, ReactiveRegistry } from './Districts.ts';
import { EntitiesSystem, resolveElementReaction } from './EntitiesSystem.ts';
import type { MiniGameSystem } from './MiniGameSystem.ts';
import { PlanetTerrain, WATER_RADIUS, sampleTerrain } from './PlanetTerrain.ts';
import type { ProgressionSystem } from './ProgressionSystem.ts';
import type { TrainSystem } from './TrainSystem.ts';

interface BeamVfx {
  group: THREE.Group;
  coreMat: THREE.MeshBasicMaterial;
  outerMat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
}

interface BoltVfx {
  group: THREE.Group;
  mat: THREE.LineBasicMaterial;
  age: number;
  life: number;
}

interface ExpandingRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  maxScale: number;
}

interface DebrisParticle {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  age: number;
  life: number;
  hasGravity: boolean;
}

interface SteamCloud {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
}

interface ElementalZone {
  id: string;
  element: ElementType;
  dir: THREE.Vector3;
  radius: number;
  arcRadius: number;
  group: THREE.Group;
  remaining: number;
  maxLife: number;
  platformId?: string;
}

export const POWER_TO_ELEMENT: Record<PowerId, ElementType> = {
  laser: 'fire',
  aqua: 'water',
  volt: 'volt',
  frost: 'frost',
};

const MAX_ZONES = 14;
const MAX_DEBRIS = 220;

export class WorldReactivity {
  readonly vfxRoot = new THREE.Group();

  private readonly terrain: PlanetTerrain;
  private readonly registry: ReactiveRegistry;
  private readonly sky: SkyDome;
  private readonly entities: EntitiesSystem;
  private readonly train: TrainSystem;
  private readonly progression: ProgressionSystem;
  private miniGames: MiniGameSystem | null = null;

  private readonly zones: ElementalZone[] = [];
  private readonly beams: BeamVfx[] = [];
  private readonly bolts: BoltVfx[] = [];
  private readonly rings: ExpandingRing[] = [];
  private readonly debris: DebrisParticle[] = [];
  private readonly steamClouds: SteamCloud[] = [];

  private readonly debrisGeo = new THREE.BoxGeometry(0.28, 0.24, 0.28);
  private readonly shardGeo = new THREE.OctahedronGeometry(0.24, 0);
  private readonly cloudGeo = new THREE.IcosahedronGeometry(0.95, 1);

  private time = 0;
  private windBoost = 0;
  private bellShake = 0;

  onReactionTriggered?: (combo: ComboId, worldPos: THREE.Vector3) => void;
  onPropDestroyedSound?: () => void;
  onMonsterHitSound?: (killed: boolean) => void;
  onTreasureRevealed?: (label: string) => void;

  constructor(
    scene: THREE.Scene,
    terrain: PlanetTerrain,
    registry: ReactiveRegistry,
    sky: SkyDome,
    entities: EntitiesSystem,
    train: TrainSystem,
    progression: ProgressionSystem,
  ) {
    this.terrain = terrain;
    this.registry = registry;
    this.sky = sky;
    this.entities = entities;
    this.train = train;
    this.progression = progression;
    this.vfxRoot.userData.noOutline = true;
    scene.add(this.vfxRoot);
  }

  attachMiniGames(miniGames: MiniGameSystem): void {
    this.miniGames = miniGames;
  }

  getWindBoost(): number {
    return this.windBoost;
  }

  /** No longer a weak jump-pad gimmick, but steam bursts & updrafts can still lift briefly! */
  getUpdraftLiftAt(dir: THREE.Vector3): number {
    for (const z of this.zones) {
      if (z.element === 'fire' && z.remaining > z.maxLife - 1.2) {
        if (geodesicDistance(dir, z.dir, PLANET_RADIUS) < 3.4) return 6.5;
      }
    }
    return 0;
  }

  /** Raycasts destructible props so laser/powers snap onto crates & vending machines too! */
  raycastDestructible(
    rayOrigin: THREE.Vector3,
    rayDir: THREE.Vector3,
    maxDist = 42,
  ): THREE.Vector3 | null {
    let bestT = maxDist;
    let bestPos: THREE.Vector3 | null = null;
    for (const d of this.registry.destructibles) {
      if (d.destroyed) continue;
      const toCenter = d.worldPos.clone().sub(rayOrigin);
      const proj = toCenter.dot(rayDir);
      if (proj < 1 || proj > bestT) continue;
      const perpSq = toCenter.lengthSq() - proj * proj;
      const r = d.hitRadius + 0.45;
      if (perpSq <= r * r) {
        bestT = proj;
        bestPos = d.worldPos.clone();
      }
    }
    return bestPos;
  }

  /**
   * Executes a local elemental superpower cast from `originWorld` toward `targetWorld`.
   */
  applyLocalCast(
    power: PowerId,
    originWorld: THREE.Vector3,
    targetWorld: THREE.Vector3,
    forwardDir: THREE.Vector3,
  ): Omit<PowerCastEvent, 'caster' | 'timestamp'> {
    const element = POWER_TO_ELEMENT[power];
    const impactDir = targetWorld.clone().normalize();
    const groundR = Math.max(sampleTerrain(impactDir).radius, WATER_RADIUS + 0.06);
    const impactSurfacePos = impactDir.clone().multiplyScalar(Math.max(groundR, targetWorld.length()));

    // 1. Check for Elemental Reaction against existing Ground Zones FIRST
    let triggeredCombo: ComboId | undefined;
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      if (z.element === element) continue;
      if (geodesicDistance(impactDir, z.dir, PLANET_RADIUS) <= z.arcRadius + 3.2) {
        const rx = resolveElementReaction(z.element, element);
        if (rx) {
          triggeredCombo = rx;
          this.removeZoneAt(i);
          break;
        }
      }
    }

    // 2. Spawn main superpower VFX + persistent Elemental Zone
    this.spawnPowerVfx(power, originWorld, impactSurfacePos, impactDir, groundR);
    if (!triggeredCombo) {
      this.spawnElementalZone(element, impactDir, groundR);
    }

    // 3. Environmental reactivity (lanterns, neon signs, sakura trees, train supercharge, NPC panic)
    const targetIds: string[] = [];
    if (power === 'aqua') {
      for (const t of this.registry.trees) {
        if (geodesicDistance(impactDir, t.dir, PLANET_RADIUS) <= 13) {
          t.bloomed = true;
          t.swayStrength = 1.2;
          targetIds.push(t.id);
        }
      }
    }
    if (power === 'volt' || power === 'laser') {
      for (const l of this.registry.lanterns) {
        if (geodesicDistance(impactDir, l.dir, PLANET_RADIUS) <= 14) {
          this.setLanternSparked(l, true);
          targetIds.push(l.id);
        }
      }
      for (const n of this.registry.neons) {
        if (geodesicDistance(impactDir, n.dir, PLANET_RADIUS) <= 14) {
          this.setNeonSparked(n, true);
          targetIds.push(n.id);
        }
      }
    }
    if (power === 'volt') {
      for (let c = 0; c < 3; c++) {
        if (geodesicDistance(impactDir, this.train.getCarWorldInfo(c).dir, PLANET_RADIUS) < 10) {
          this.train.triggerSupercharge();
          break;
        }
      }
    }

    this.entities.notifyPowerImpact(impactDir, 10.5);
    this.bellShake = 1.1;

    // 4. Hit & damage Monsters (may also trigger an Elemental Reaction on monster auras!)
    const isBeam = power === 'laser';
    const baseDmg = power === 'laser' ? 44 : power === 'volt' ? 38 : power === 'frost' ? 34 : 30;
    const splashR = power === 'laser' ? 4.8 : power === 'aqua' ? 5.2 : 4.6;
    const monsterHits = this.entities.applyElementalAttack(
      element,
      originWorld,
      impactSurfacePos,
      splashR,
      baseDmg,
      isBeam,
    );

    let anyMonsterKilled = false;
    for (const h of monsterHits) {
      if (h.reaction && !triggeredCombo) {
        triggeredCombo = h.reaction;
      }
      if (h.killed) {
        anyMonsterKilled = true;
        this.spawnDebrisBurst(h.worldPos, h.monster.debrisColors, h.monster.isBoss ? 24 : 12);
        this.progression.recordMonsterDefeated(h.monster.isBoss);
      } else {
        this.spawnDebrisBurst(h.worldPos, h.monster.debrisColors, 4);
      }
      this.miniGames?.handleMonsterResult(h.killed, Boolean(h.reaction || triggeredCombo));
    }
    if (monsterHits.length > 0) {
      this.onMonsterHitSound?.(anyMonsterKilled);
    }

    // 5. Destroy destructible props along beam / impact!
    const destroyRadius =
      triggeredCombo === 'plasma-overload'
        ? 9.2
        : triggeredCombo
          ? 7.2
          : power === 'laser'
            ? 5.2
            : power === 'volt'
              ? 4.4
              : 3.8;
    const destroyedIds = this.smashDestructibles(
      originWorld,
      impactSurfacePos,
      destroyRadius,
      isBeam,
    );
    if (destroyedIds.length > 0) {
      this.progression.recordPropDestroyed(destroyedIds.length);
      this.onPropDestroyedSound?.();
    }

    // 6. Notify Destruction Derby mini-game targets!
    const derbySmashed =
      this.miniGames?.handlePowerImpact(
        originWorld,
        impactSurfacePos,
        destroyRadius,
        isBeam,
        Boolean(triggeredCombo),
      ) ?? 0;
    if (derbySmashed > 0) {
      this.progression.recordPropDestroyed(derbySmashed);
      this.onPropDestroyedSound?.();
    }

    // 7. Execute big Elemental Reaction spectacle if triggered!
    if (triggeredCombo) {
      this.triggerReactionSpectacle(triggeredCombo, impactDir, impactSurfacePos);
      this.progression.recordReaction(triggeredCombo);
      this.onReactionTriggered?.(triggeredCombo, impactSurfacePos);
    }

    return {
      power,
      origin: [originWorld.x, originWorld.y, originWorld.z],
      target: [impactSurfacePos.x, impactSurfacePos.y, impactSurfacePos.z],
      dir: [impactDir.x, impactDir.y, impactDir.z],
      forward: [forwardDir.x, forwardDir.y, forwardDir.z],
      targetIds,
      destroyedIds,
      combo: triggeredCombo,
    };
  }

  applyRemoteOrComboEvent(event: PowerCastEvent): void {
    const origin = new THREE.Vector3(...event.origin);
    const target = new THREE.Vector3(...event.target);
    const dir = new THREE.Vector3(...event.dir).normalize();
    const groundR = Math.max(sampleTerrain(dir).radius, WATER_RADIUS + 0.06);

    this.spawnPowerVfx(event.power, origin, target, dir, groundR);
    if (!event.combo) {
      this.spawnElementalZone(POWER_TO_ELEMENT[event.power], dir, groundR);
    }
    if (event.power === 'aqua' && event.targetIds) this.applyBloomIds(event.targetIds);
    if ((event.power === 'volt' || event.power === 'laser') && event.targetIds) {
      this.applySparkIds(event.targetIds);
    }
    if (event.destroyedIds) {
      this.applyDestroyedIds(event.destroyedIds, true);
    }
    if (event.combo) {
      this.triggerReactionSpectacle(event.combo, dir, target);
      this.progression.recordReaction(event.combo);
      this.onReactionTriggered?.(event.combo, target);
    }
  }

  private spawnPowerVfx(
    power: PowerId,
    origin: THREE.Vector3,
    target: THREE.Vector3,
    impactDir: THREE.Vector3,
    groundR: number,
  ): void {
    if (power === 'laser') {
      this.spawnLaserBeam(origin, target);
      this.spawnRing(impactDir, groundR + 0.22, '#ff6b35', 6.5);
      this.spawnDebrisBurst(target, ['#ff5533', '#ffd166', '#fff5b8'], 10);
      this.windBoost = Math.min(1.8, this.windBoost + 0.6);
    } else if (power === 'aqua') {
      this.spawnWaterStream(origin, target);
      this.spawnRing(impactDir, groundR + 0.2, '#4cc9f0', 7.5);
      this.spawnDebrisBurst(target, ['#4cc9f0', '#90e0ef', '#ffffff'], 12);
    } else if (power === 'volt') {
      const skyTop = impactDir.clone().multiplyScalar(groundR + 18);
      this.spawnLightningBolt(skyTop, target, '#ffe66d', 12);
      this.spawnLightningBolt(origin, target, '#9bf6ff', 7);
      this.spawnRing(impactDir, groundR + 0.25, '#ffe66d', 7.0);
      this.sky.triggerLightningFlash(0.95);
    } else {
      this.spawnFrostSpikes(impactDir, groundR);
      this.spawnRing(impactDir, groundR + 0.22, '#a8f0ff', 7.2);
      this.spawnDebrisBurst(target, ['#a8f0ff', '#e0fbff', '#62b6cb'], 12, true);
    }
  }

  private spawnLaserBeam(origin: THREE.Vector3, target: THREE.Vector3): void {
    const vec = target.clone().sub(origin);
    const len = Math.max(0.5, vec.length());
    const mid = origin.clone().add(target).multiplyScalar(0.5);
    const group = new THREE.Group();

    const coreMat = createUnlitMaterial('#fff9d6', { transparent: true, opacity: 1 });
    const outerMat = createUnlitMaterial('#ff4824', { transparent: true, opacity: 0.78 });

    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, len, 8), coreMat);
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.56, len, 10), outerMat);
    const impactGlow = new THREE.Mesh(new THREE.SphereGeometry(1.15, 10, 8), outerMat);
    impactGlow.position.y = len * 0.5;

    group.add(core, outer, impactGlow);
    group.position.copy(mid);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vec.normalize());
    this.vfxRoot.add(group);
    this.beams.push({ group, coreMat, outerMat, age: 0, life: 0.42 });
  }

  private spawnWaterStream(origin: THREE.Vector3, target: THREE.Vector3): void {
    const vec = target.clone().sub(origin);
    const len = Math.max(0.5, vec.length());
    const mid = origin.clone().add(target).multiplyScalar(0.5);
    const group = new THREE.Group();

    const coreMat = createUnlitMaterial('#d9f8ff', { transparent: true, opacity: 0.9 });
    const outerMat = createUnlitMaterial('#38b6ff', { transparent: true, opacity: 0.65 });

    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.14, len, 8), coreMat);
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.26, len, 10), outerMat);
    const splash = new THREE.Mesh(new THREE.SphereGeometry(1.25, 10, 8), outerMat);
    splash.position.y = len * 0.5;

    group.add(core, outer, splash);
    group.position.copy(mid);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vec.normalize());
    this.vfxRoot.add(group);
    this.beams.push({ group, coreMat, outerMat, age: 0, life: 0.36 });
  }

  private spawnLightningBolt(
    start: THREE.Vector3,
    end: THREE.Vector3,
    color: string,
    segments: number,
  ): void {
    const group = new THREE.Group();
    const pts: THREE.Vector3[] = [];
    const dir = end.clone().sub(start);
    const perpA = new THREE.Vector3(1, 0, 0).cross(dir);
    if (perpA.lengthSq() < 1e-4) perpA.set(0, 1, 0).cross(dir);
    perpA.normalize();
    const perpB = new THREE.Vector3().crossVectors(dir, perpA).normalize();

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const p = start.clone().lerp(end, t);
      if (i > 0 && i < segments) {
        const jitter = 0.85 * Math.sin(t * Math.PI);
        p.addScaledVector(perpA, (Math.random() * 2 - 1) * jitter);
        p.addScaledVector(perpB, (Math.random() * 2 - 1) * jitter);
      }
      pts.push(p);
    }

    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 1 });
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
    group.add(line);

    // Add thicker glowing segments so lightning pops on desktop & mobile!
    const tubeMat = createUnlitMaterial(color, { transparent: true, opacity: 0.9 });
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const d = b.clone().sub(a);
      const l = d.length();
      if (l < 0.05) continue;
      const segMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, l, 5), tubeMat);
      segMesh.position.copy(a).add(b).multiplyScalar(0.5);
      segMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      group.add(segMesh);
    }

    this.vfxRoot.add(group);
    this.bolts.push({ group, mat, age: 0, life: 0.34 });
  }

  private spawnFrostSpikes(dir: THREE.Vector3, groundR: number): void {
    const group = new THREE.Group();
    const iceMat = createUnlitMaterial('#b8f4ff', { transparent: true, opacity: 0.85 });
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const h = 1.4 + Math.random() * 1.1;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.32, h, 5), iceMat);
      spike.position.set(Math.cos(ang) * 1.2, h * 0.45, Math.sin(ang) * 1.2);
      spike.rotation.z = Math.cos(ang) * -0.25;
      spike.rotation.x = Math.sin(ang) * 0.25;
      group.add(spike);
    }
    alignObjectOnPlanet(group, dir, groundR, Math.random() * Math.PI);
    this.vfxRoot.add(group);
    this.beams.push({
      group,
      coreMat: iceMat,
      outerMat: iceMat,
      age: 0,
      life: 1.4,
    });
  }

  private spawnElementalZone(element: ElementType, dir: THREE.Vector3, groundR: number): void {
    if (this.zones.length >= MAX_ZONES) {
      this.removeZoneAt(0);
    }

    const id = `zone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const group = new THREE.Group();
    const arcRadius = element === 'water' || element === 'frost' ? 4.4 : 3.8;

    if (element === 'fire') {
      const scorch = new THREE.Mesh(
        new THREE.CylinderGeometry(arcRadius * 0.82, arcRadius * 0.88, 0.12, 14),
        createUnlitMaterial('#ff5e2b', { transparent: true, opacity: 0.65 }),
      );
      const core = new THREE.Mesh(
        new THREE.CylinderGeometry(arcRadius * 0.45, arcRadius * 0.5, 0.16, 10),
        createUnlitMaterial('#ffe066', { transparent: true, opacity: 0.78 }),
      );
      group.add(scorch, core);
    } else if (element === 'water') {
      const puddle = new THREE.Mesh(
        new THREE.CylinderGeometry(arcRadius, arcRadius * 1.04, 0.1, 16),
        createUnlitMaterial('#38b6ff', { transparent: true, opacity: 0.65 }),
      );
      const sheen = new THREE.Mesh(
        new THREE.RingGeometry(arcRadius * 0.55, arcRadius * 0.85, 16),
        createUnlitMaterial('#caf0f8', { transparent: true, opacity: 0.7, side: THREE.DoubleSide }),
      );
      sheen.rotation.x = -Math.PI * 0.5;
      sheen.position.y = 0.08;
      group.add(puddle, sheen);
    } else if (element === 'volt') {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(arcRadius * 0.78, 0.14, 6, 20),
        createUnlitMaterial('#ffe66d', { transparent: true, opacity: 0.85 }),
      );
      ring.rotation.x = Math.PI * 0.5;
      ring.position.y = 0.25;
      group.add(ring);
    } else {
      // Walkable Frost ice patch!
      const iceSlab = new THREE.Mesh(
        new THREE.CylinderGeometry(arcRadius, arcRadius * 0.94, 0.24, 10),
        createToonMaterial('#b8f4ff', {
          transparent: true,
          opacity: 0.86,
          emissive: '#6ad8f5',
          emissiveIntensity: 0.28,
        }),
      );
      group.add(iceSlab);
    }

    alignObjectOnPlanet(group, dir, groundR + 0.06, Math.random() * Math.PI * 2);
    this.vfxRoot.add(group);

    let platformId: string | undefined;
    if (element === 'frost') {
      platformId = `ice-plat-${id}`;
      this.terrain.dynamicPlatforms.push({
        id: platformId,
        dir: dir.clone(),
        surfaceRadius: groundR + 0.2,
        diskRadius: arcRadius,
        isIce: true,
      });
    }

    this.zones.push({
      id,
      element,
      dir: dir.clone(),
      radius: groundR,
      arcRadius,
      group,
      remaining: 9.5,
      maxLife: 9.5,
      platformId,
    });
  }

  private removeZoneAt(index: number): void {
    const z = this.zones[index];
    if (!z) return;
    z.group.removeFromParent();
    if (z.platformId) {
      const pi = this.terrain.dynamicPlatforms.findIndex((p) => p.id === z.platformId);
      if (pi !== -1) this.terrain.dynamicPlatforms.splice(pi, 1);
    }
    this.zones.splice(index, 1);
  }

  /** Triggers one of the 6 huge Elemental Reaction spectacles! */
  triggerReactionSpectacle(combo: ComboId, dir: THREE.Vector3, worldPos: THREE.Vector3): void {
    const baseR = Math.max(sampleTerrain(dir).radius, WATER_RADIUS + 0.06);
    this.windBoost = Math.min(2.2, this.windBoost + 1.4);

    if (combo === 'steam-burst') {
      // Billowing white-gold steam detonation + huge shockwave!
      this.spawnRing(dir, baseR + 0.3, '#fff9eb', 14);
      this.spawnRing(dir, baseR + 0.6, '#ffd166', 11);
      for (let i = 0; i < 14; i++) {
        const mat = createUnlitMaterial(i % 2 === 0 ? '#ffffff' : '#e6f7ff', {
          transparent: true,
          opacity: 0.85,
        });
        const mesh = new THREE.Mesh(this.cloudGeo, mat);
        const tangent = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
          .cross(dir)
          .normalize();
        const start = worldPos.clone().addScaledVector(tangent, Math.random() * 2.2);
        mesh.position.copy(start);
        this.vfxRoot.add(mesh);
        this.steamClouds.push({
          mesh,
          mat,
          vel: dir.clone().multiplyScalar(4.2 + Math.random() * 3.5).addScaledVector(tangent, 2.5),
          age: 0,
          life: 2.0 + Math.random() * 0.7,
          startScale: 0.7,
          endScale: 3.1,
        });
      }
      this.spawnDebrisBurst(worldPos, ['#ffffff', '#ffd166', '#90e0ef'], 16);
    } else if (combo === 'plasma-overload') {
      // Blinding magenta-orange plasma shockwave!
      this.sky.triggerLightningFlash(1.3);
      this.spawnRing(dir, baseR + 0.35, '#ff4d94', 16);
      this.spawnRing(dir, baseR + 0.7, '#ffbe0b', 13);
      this.spawnDebrisBurst(worldPos, ['#ff4d94', '#ffbe0b', '#ff5400', '#ffffff'], 26);
    } else if (combo === 'electro-surge') {
      // Crackling cyan lightning chaining across every nearby monster & prop!
      this.sky.triggerLightningFlash(1.0);
      this.spawnRing(dir, baseR + 0.3, '#5ce6ff', 13);
      for (const m of this.entities.monsters) {
        if (!m.alive) continue;
        if (geodesicDistance(dir, m.up, PLANET_RADIUS) < 13) {
          const mPos = m.up.clone().multiplyScalar(m.radius + m.height * 0.5);
          this.spawnLightningBolt(worldPos, mPos, '#66f0ff', 7);
        }
      }
      for (const d of this.registry.destructibles) {
        if (!d.destroyed && geodesicDistance(dir, d.dir, PLANET_RADIUS) < 11) {
          this.spawnLightningBolt(worldPos, d.worldPos, '#ffe66d', 6);
        }
      }
      this.spawnDebrisBurst(worldPos, ['#5ce6ff', '#ffe66d', '#ffffff'], 18);
    } else if (combo === 'deep-freeze') {
      // Giant glacier crystal eruption + walkable ice island!
      this.spawnFrostSpikes(dir, baseR);
      this.spawnElementalZone('frost', dir, baseR);
      this.spawnRing(dir, baseR + 0.3, '#a8f0ff', 13);
      this.spawnDebrisBurst(worldPos, ['#a8f0ff', '#e0fbff', '#5ce6ff'], 20, true);
    } else if (combo === 'thermal-shatter') {
      // Explosive ice + magma shatter!
      this.spawnRing(dir, baseR + 0.35, '#ff6b35', 14);
      this.spawnRing(dir, baseR + 0.55, '#9bf6ff', 12);
      this.spawnDebrisBurst(worldPos, ['#9bf6ff', '#ff5400', '#ffe066', '#ffffff'], 28, true);
    } else if (combo === 'superconduct-nova') {
      // Violet-cyan aurora shockwave lighting up the northern lights!
      this.sky.triggerAurora();
      this.sky.triggerLightningFlash(1.0);
      this.spawnRing(dir, baseR + 0.35, '#c77dff', 15);
      this.spawnRing(dir, baseR + 0.65, '#64dfdf', 12);
      this.spawnDebrisBurst(worldPos, ['#c77dff', '#64dfdf', '#ffe66d', '#ffffff'], 24);
    }
  }

  private smashDestructibles(
    origin: THREE.Vector3,
    impact: THREE.Vector3,
    radius: number,
    isBeam: boolean,
  ): string[] {
    const smashed: string[] = [];
    const seg = impact.clone().sub(origin);
    const segLenSq = Math.max(1e-5, seg.lengthSq());

    for (const d of this.registry.destructibles) {
      if (d.destroyed) continue;
      let hit = false;
      if (isBeam) {
        const t = THREE.MathUtils.clamp(d.worldPos.clone().sub(origin).dot(seg) / segLenSq, 0, 1);
        const closest = origin.clone().addScaledVector(seg, t);
        if (closest.distanceTo(d.worldPos) <= d.hitRadius + 1.15) hit = true;
      }
      if (!hit && d.worldPos.distanceTo(impact) <= radius + d.hitRadius) {
        hit = true;
      }
      if (!hit) continue;

      this.destroyProp(d, true);
      smashed.push(d.id);
    }

    return smashed;
  }

  private destroyProp(d: DestructibleTarget, withVfx: boolean): void {
    d.destroyed = true;
    d.respawnTimer = 42;
    d.group.visible = false;
    this.terrain.disabledDestructibles.add(d.id);

    if (withVfx) {
      const count = d.kind === 'vending' ? 16 : 10;
      this.spawnDebrisBurst(d.worldPos, d.debrisColors, count);
    }

    if (d.revealTreasureId) {
      if (this.progression.revealTreasure(d.revealTreasureId)) {
        this.onTreasureRevealed?.(d.label);
      }
    }
  }

  private restoreProp(d: DestructibleTarget): void {
    d.destroyed = false;
    d.respawnTimer = 0;
    d.group.visible = true;
    this.terrain.disabledDestructibles.delete(d.id);
  }

  spawnDebrisBurst(
    worldPos: THREE.Vector3,
    colors: string[],
    count = 10,
    isShard = false,
  ): void {
    const up = worldPos.clone().normalize();
    for (let i = 0; i < count; i++) {
      if (this.debris.length >= MAX_DEBRIS) {
        const old = this.debris.shift();
        old?.mesh.removeFromParent();
      }
      const col = colors[i % colors.length];
      const mat = createToonMaterial(col);
      const mesh = new THREE.Mesh(isShard ? this.shardGeo : this.debrisGeo, mat);
      const scale = 0.65 + Math.random() * 0.9;
      mesh.scale.setScalar(scale);
      mesh.position.copy(worldPos);
      this.vfxRoot.add(mesh);

      const rand = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      const tangent = rand.clone().addScaledVector(up, -rand.dot(up)).normalize();
      const vel = up
        .clone()
        .multiplyScalar(5.0 + Math.random() * 6.5)
        .addScaledVector(tangent, 3.0 + Math.random() * 6.0);

      this.debris.push({
        mesh,
        pos: worldPos.clone(),
        vel,
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 12,
        ),
        age: 0,
        life: 1.5 + Math.random() * 0.9,
        hasGravity: true,
      });
    }
  }

  private spawnRing(dir: THREE.Vector3, radius: number, color: string, maxScale: number): void {
    const mat = createUnlitMaterial(color, {
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.65, 1.0, 24), mat);
    const basis = buildSurfaceBasis(dir);
    mesh.position.copy(dir).multiplyScalar(radius);
    mesh.quaternion.copy(basis.quaternion);
    mesh.rotateX(-Math.PI * 0.5);
    this.vfxRoot.add(mesh);
    this.rings.push({ mesh, mat, age: 0, life: 0.72, maxScale });
  }

  syncFromWorldState(worldState: WorldState): void {
    this.sky.setSkyMode(worldState.skyMode);

    const bloomSet = new Set(worldState.bloomedIds);
    for (const t of this.registry.trees) {
      t.bloomed = bloomSet.has(t.id);
      if (!t.bloomed) {
        t.bloomProgress = 0;
        t.sakuraAccentGroup.visible = false;
        t.sakuraAccentGroup.scale.setScalar(0.001);
        t.springMaterials[0].color.set('#79b37c');
        t.springMaterials[1].color.set('#93c78d');
      }
    }

    const sparkSet = new Set(worldState.sparkedIds);
    for (const l of this.registry.lanterns) {
      this.setLanternSparked(l, sparkSet.has(l.id));
    }
    for (const n of this.registry.neons) {
      this.setNeonSparked(n, sparkSet.has(n.id));
    }

    const destroyedSet = new Set(worldState.destroyedIds || []);
    for (const d of this.registry.destructibles) {
      if (destroyedSet.has(d.id)) {
        if (!d.destroyed) this.destroyProp(d, false);
      } else if (d.destroyed) {
        this.restoreProp(d);
      }
    }
  }

  resetWorld(): void {
    while (this.zones.length > 0) this.removeZoneAt(0);
    this.syncFromWorldState({
      skyMode: 'golden-afternoon',
      bloomedIds: [],
      sparkedIds: [],
      destroyedIds: [],
      resetEpoch: 0,
    });
  }

  getSummaryCounts(): {
    skyMode: SkyMode;
    bloomedCount: number;
    sparkedCount: number;
    destroyedCount: number;
    activeZones: number;
  } {
    const bloomedCount = this.registry.trees.filter((t) => t.bloomed).length;
    const sparkedCount =
      this.registry.lanterns.filter((l) => l.sparked).length +
      this.registry.neons.filter((n) => n.sparked).length;
    const destroyedCount = this.registry.destructibles.filter((d) => d.destroyed).length;
    return {
      skyMode: this.sky.getSkyMode(),
      bloomedCount,
      sparkedCount,
      destroyedCount,
      activeZones: this.zones.length,
    };
  }

  private applyBloomIds(ids: string[]): void {
    const set = new Set(ids);
    for (const t of this.registry.trees) {
      if (set.has(t.id)) {
        t.bloomed = true;
        t.swayStrength = Math.max(t.swayStrength, 0.9);
      }
    }
  }

  private applySparkIds(ids: string[]): void {
    const set = new Set(ids);
    for (const l of this.registry.lanterns) {
      if (set.has(l.id)) this.setLanternSparked(l, true);
    }
    for (const n of this.registry.neons) {
      if (set.has(n.id)) this.setNeonSparked(n, true);
    }
  }

  private applyDestroyedIds(ids: string[], withVfx: boolean): void {
    const set = new Set(ids);
    for (const d of this.registry.destructibles) {
      if (set.has(d.id) && !d.destroyed) {
        this.destroyProp(d, withVfx);
      }
    }
  }

  private setLanternSparked(l: ReactiveRegistry['lanterns'][number], lit: boolean): void {
    l.sparked = lit;
    if (lit) {
      l.bulbMaterial.color.copy(l.litColor);
      l.bulbMaterial.emissiveIntensity = 0.85;
      l.haloMesh.visible = true;
      (l.haloMesh.material as THREE.MeshBasicMaterial).opacity = 0.24;
    } else {
      l.bulbMaterial.color.copy(l.baseColor);
      l.bulbMaterial.emissiveIntensity = 0.08;
      l.haloMesh.visible = false;
    }
  }

  private setNeonSparked(n: ReactiveRegistry['neons'][number], lit: boolean): void {
    n.sparked = lit;
    n.material.emissiveIntensity = lit ? 0.92 : 0.14;
  }

  update(dt: number): void {
    this.time += dt;
    this.windBoost = Math.max(0, this.windBoost - dt * 0.45);
    this.bellShake = Math.max(0, this.bellShake - dt * 0.9);

    // 1. Trees
    for (const t of this.registry.trees) {
      if (t.bloomed && t.bloomProgress < 1) {
        t.bloomProgress = Math.min(1, t.bloomProgress + dt * 2.2);
        const eased = THREE.MathUtils.smoothstep(t.bloomProgress, 0, 1);
        t.sakuraAccentGroup.visible = true;
        t.sakuraAccentGroup.scale.setScalar(Math.max(0.01, eased * 1.12));
        t.springMaterials[0].color.lerpColors(new THREE.Color('#6ea873'), new THREE.Color('#f4a6c2'), eased);
        t.springMaterials[1].color.lerpColors(new THREE.Color('#86be83'), new THREE.Color('#ffd3e4'), eased);
      }
      t.swayStrength = Math.max(0, t.swayStrength - dt * 0.7);
      t.canopyGroup.rotation.z = Math.sin(this.time * 2.4 + t.swayPhase) * (0.025 + t.swayStrength * 0.14);
    }

    // 2. Windmills & Bamboo & Shrine Bell & Onsen Steam & Koi
    for (const w of this.registry.windTargets) {
      w.spinVel = THREE.MathUtils.lerp(w.spinVel, w.baseSpin + this.windBoost * 3.5, dt * 1.6);
      w.rotor.rotation[w.axis] += dt * w.spinVel;
    }
    for (const b of this.registry.bamboos) {
      const gust = Math.sin(this.time * 2.1 + b.phase) * (0.03 + this.windBoost * 0.18);
      b.swayVel *= Math.exp(-dt * 2.5);
      b.stalkGroup.rotation.z = gust + Math.sin(this.time * 8 + b.phase) * b.swayVel * 0.03;
    }
    this.registry.shrineBellRope.rotation.z =
      Math.sin(this.time * 6.0) * (0.03 + this.bellShake * 0.35);

    for (const puff of this.registry.onsenSteam) {
      const phase = ((this.time * 0.5 + (puff.userData.phase as number)) % 2.4) / 2.4;
      puff.position.y = 0.8 + phase * 2.3;
      puff.scale.setScalar(Math.max(0.05, Math.sin(phase * Math.PI) * 1.05));
    }
    for (const k of this.registry.koiFish) {
      k.pivot.rotation.y = Math.sin(this.time * 0.6 + k.phase) * 0.06;
      k.pivot.rotation.x = Math.cos(this.time * 0.8 + k.phase) * 0.04;
    }

    // 3. Instanced grass
    const dummy = this.registry.grassDummy;
    const count = this.registry.grassInstanced.count;
    for (let i = 0; i < count; i++) {
      dummy.position.copy(this.registry.grassBasePos[i]);
      dummy.quaternion.copy(this.registry.grassBaseQuats[i]);
      dummy.rotateZ(Math.sin(this.time * 3.1 + i * 0.37) * (0.08 + this.windBoost * 0.28));
      dummy.updateMatrix();
      this.registry.grassInstanced.setMatrixAt(i, dummy.matrix);
    }
    this.registry.grassInstanced.instanceMatrix.needsUpdate = true;

    // 4. Auto-respawn smashed destructible props after ~42s
    for (const d of this.registry.destructibles) {
      if (d.destroyed) {
        d.respawnTimer -= dt;
        if (d.respawnTimer <= 0) this.restoreProp(d);
      }
    }

    // 5. Elemental Zones decay & subtle pulse
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      z.remaining -= dt;
      if (z.element === 'volt') z.group.rotateY(dt * 3.5);
      if (z.remaining < 1.5) {
        z.group.scale.setScalar(Math.max(0.01, z.remaining / 1.5));
      }
      if (z.remaining <= 0) this.removeZoneAt(i);
    }

    // 6. Beams
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.age += dt;
      const t = b.age / b.life;
      b.coreMat.opacity = Math.max(0, 1 - t);
      b.outerMat.opacity = Math.max(0, (1 - t) * 0.8);
      if (b.age >= b.life) {
        b.group.removeFromParent();
        this.beams.splice(i, 1);
      }
    }

    // 7. Lightning Bolts
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.age += dt;
      b.mat.opacity = Math.max(0, 1 - b.age / b.life);
      if (b.age >= b.life) {
        b.group.removeFromParent();
        this.bolts.splice(i, 1);
      }
    }

    // 8. Expanding Rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dt;
      const t = r.age / r.life;
      r.mesh.scale.setScalar(1 + t * r.maxScale);
      r.mat.opacity = Math.max(0, (1 - t) * 0.9);
      if (r.age >= r.life) {
        r.mesh.removeFromParent();
        this.rings.splice(i, 1);
      }
    }

    // 9. Spherical-gravity Physics Debris Chunks!
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const p = this.debris[i];
      p.age += dt;
      const up = p.pos.clone().normalize();
      if (p.hasGravity) {
        p.vel.addScaledVector(up, -19.5 * dt);
      }
      p.pos.addScaledVector(p.vel, dt);
      const minR = sampleTerrain(up).radius + 0.14;
      if (p.pos.length() < minR) {
        p.pos.normalize().multiplyScalar(minR);
        const radial = p.vel.dot(up);
        if (radial < 0) {
          p.vel.addScaledVector(up, -radial * 1.45);
          p.vel.multiplyScalar(0.65);
        }
      }
      p.mesh.position.copy(p.pos);
      p.mesh.rotation.x += p.spin.x * dt;
      p.mesh.rotation.y += p.spin.y * dt;
      p.mesh.rotation.z += p.spin.z * dt;
      if (p.age > p.life - 0.35) {
        p.mesh.scale.multiplyScalar(Math.max(0.01, 1 - dt * 4));
      }
      if (p.age >= p.life) {
        p.mesh.removeFromParent();
        this.debris.splice(i, 1);
      }
    }

    // 10. Steam Detonation Clouds
    for (let i = this.steamClouds.length - 1; i >= 0; i--) {
      const c = this.steamClouds[i];
      c.age += dt;
      const t = c.age / c.life;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.vel.multiplyScalar(Math.exp(-dt * 1.5));
      c.mesh.scale.setScalar(THREE.MathUtils.lerp(c.startScale, c.endScale, t));
      c.mat.opacity = Math.max(0, (1 - t) * 0.85);
      if (c.age >= c.life) {
        c.mesh.removeFromParent();
        this.steamClouds.splice(i, 1);
      }
    }
  }
}
