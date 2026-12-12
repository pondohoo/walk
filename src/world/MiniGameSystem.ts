import * as THREE from 'three';
import {
  PLANET_RADIUS,
  alignObjectOnPlanet,
  buildSurfaceBasis,
  geodesicDistance,
  latLonToDir,
} from '../math/SphereMath.ts';
import { createToonMaterial, createUnlitMaterial } from '../rendering/ToonMaterial.ts';
import { sampleTerrain } from './PlanetTerrain.ts';
import type { EntitiesSystem, MonsterKind } from './EntitiesSystem.ts';

export type MiniGameId = 'rings' | 'arena' | 'derby';

export interface MiniGameHudState {
  active: MiniGameId | null;
  title: string;
  score: number;
  timeLeft: number;
  progressText: string;
}

interface DerbyTarget {
  id: string;
  dir: THREE.Vector3;
  worldPos: THREE.Vector3;
  group: THREE.Group;
  hitRadius: number;
  colors: string[];
  destroyed: boolean;
}

interface StartPillar {
  game: MiniGameId;
  label: string;
  dir: THREE.Vector3;
  group: THREE.Group;
  beacon: THREE.Mesh;
}

export class MiniGameSystem {
  readonly root = new THREE.Group();
  readonly pillars: StartPillar[] = [];

  activeGame: MiniGameId | null = null;
  score = 0;
  timeLeft = 0;
  elapsed = 0;

  private readonly entities: EntitiesSystem;
  private readonly gameGroup = new THREE.Group();
  private rings: { dir: THREE.Vector3; radius: number; mesh: THREE.Mesh; mat: THREE.MeshToonMaterial; cleared: boolean }[] = [];
  private nextRingIdx = 0;
  private derbyTargets: DerbyTarget[] = [];
  private centerDir = new THREE.Vector3(0, 0, 1);
  private spawnTimer = 0;
  private time = 0;

  // Floating sky guide beacon for current ring
  private readonly guideArrow: THREE.Mesh;

  onStateChanged?: (state: MiniGameHudState) => void;
  onRingPassed?: (index: number, total: number) => void;
  onFinished?: (game: MiniGameId, score: number, elapsedSec: number, completed: boolean) => void;
  onSpawnDebris?: (worldPos: THREE.Vector3, colors: string[]) => void;

  constructor(scene: THREE.Scene, entities: EntitiesSystem) {
    this.entities = entities;
    this.root.add(this.gameGroup);

    const arrowMat = createUnlitMaterial('#ffe066', { transparent: true, opacity: 0.92 });
    this.guideArrow = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.15, 5), arrowMat);
    this.guideArrow.visible = false;
    this.guideArrow.userData.noOutline = true;
    this.root.add(this.guideArrow);

    this.buildStartPillars();
    scene.add(this.root);
  }

  private buildStartPillars(): void {
    const specs: { game: MiniGameId; label: string; lat: number; lon: number; color: string }[] = [
      { game: 'derby', label: 'Destruction Derby', lat: 10.5, lon: 10.2, color: '#ff6b6b' },
      { game: 'rings', label: 'Ring Flight Rush', lat: -1.5, lon: 14.5, color: '#ffe066' },
      { game: 'arena', label: 'Yokai Elemental Arena', lat: 14.5, lon: 42.0, color: '#9c6ade' },
    ];

    for (const s of specs) {
      const g = new THREE.Group();
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.7, 0.85, 0.4, 8),
        createToonMaterial('#2b3238'),
      );
      base.position.y = 0.2;
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.68, 0.09, 6, 16),
        createToonMaterial(s.color, { emissive: s.color, emissiveIntensity: 0.4 }),
      );
      ring.rotation.x = Math.PI * 0.5;
      ring.position.y = 0.45;

      const beacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.42, 0),
        createToonMaterial(s.color, { emissive: s.color, emissiveIntensity: 0.5 }),
      );
      beacon.position.y = 1.45;
      g.add(base, ring, beacon);

      const dir = latLonToDir(s.lat, s.lon);
      const r = sampleTerrain(dir).radius;
      alignObjectOnPlanet(g, dir, r, 0);
      this.root.add(g);

      this.pillars.push({ game: s.game, label: s.label, dir, group: g, beacon });
    }
  }

  findNearestPillar(playerUp: THREE.Vector3, maxArc = 3.8): StartPillar | null {
    if (this.activeGame) return null;
    for (const p of this.pillars) {
      if (geodesicDistance(playerUp, p.dir, PLANET_RADIUS) < maxArc) {
        return p;
      }
    }
    return null;
  }

  start(game: MiniGameId, playerUp: THREE.Vector3): void {
    this.stop(false);
    this.activeGame = game;
    this.score = 0;
    this.elapsed = 0;
    this.centerDir.copy(playerUp).normalize();
    this.spawnTimer = 0;

    if (game === 'rings') {
      this.timeLeft = 50;
      this.buildRingCourse();
    } else if (game === 'arena') {
      this.timeLeft = 45;
      this.spawnArenaWave(4);
    } else {
      this.timeLeft = 35;
      this.spawnDerbyCluster(12);
    }
    this.emitHud();
  }

  stop(notifyFinish = false, completed = false): void {
    const prevGame = this.activeGame;
    const prevScore = this.score;
    const prevElapsed = this.elapsed;

    this.activeGame = null;
    this.rings = [];
    this.derbyTargets = [];
    this.guideArrow.visible = false;
    while (this.gameGroup.children.length > 0) {
      this.gameGroup.remove(this.gameGroup.children[0]);
    }
    this.entities.clearTemporaryMonsters();
    this.emitHud();

    if (notifyFinish && prevGame) {
      this.onFinished?.(prevGame, prevScore, prevElapsed, completed);
    }
  }

  private buildRingCourse(): void {
    // 12 scenic hoops orbiting across all 4 Japanese districts!
    const waypoints: [number, number, number][] = [
      [4, 8, 7.5],
      [10, 26, 8.5],
      [12, 48, 9.0],
      [14, 72, 10.5],
      [16, 98, 10.5],
      [10, 128, 9.0],
      [4, 158, 8.5],
      [2, 180, 7.5],
      [12, -150, 9.5],
      [28, -110, 11.0],
      [34, -55, 10.5],
      [14, -14, 8.0],
    ];

    this.nextRingIdx = 0;
    waypoints.forEach(([lat, lon, alt], idx) => {
      const dir = latLonToDir(lat, lon);
      const nextWp = waypoints[(idx + 1) % waypoints.length];
      const nextDir = latLonToDir(nextWp[0], nextWp[1]);
      const baseR = sampleTerrain(dir).radius;
      const radius = baseR + alt;

      const mat = createToonMaterial(idx === 0 ? '#ffe066' : '#f4a4c0', {
        emissive: idx === 0 ? '#ffb830' : '#f478a6',
        emissiveIntensity: idx === 0 ? 0.65 : 0.25,
      });
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(2.55, 0.26, 8, 22), mat);
      const tangent = nextDir.clone().sub(dir.clone().multiplyScalar(nextDir.dot(dir))).normalize();
      const basis = buildSurfaceBasis(dir, tangent);
      mesh.position.copy(dir).multiplyScalar(radius);
      mesh.quaternion.copy(basis.quaternion);
      this.gameGroup.add(mesh);

      this.rings.push({ dir, radius, mesh, mat, cleared: false });
    });
  }

  private spawnArenaWave(count: number): void {
    const kinds: MonsterKind[] = ['oni', 'lantern-ghost', 'slime'];
    const basis = buildSurfaceBasis(this.centerDir);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = 7 + Math.random() * 8;
      const offset = basis.forward
        .clone()
        .multiplyScalar(Math.cos(ang) * dist)
        .addScaledVector(basis.right, Math.sin(ang) * dist);
      const dir = this.centerDir.clone().addScaledVector(offset, 1 / PLANET_RADIUS).normalize();
      const kind = kinds[Math.floor(Math.random() * kinds.length)];
      this.entities.spawnTemporaryMonster(kind, dir);
    }
  }

  private spawnDerbyCluster(count: number): void {
    const basis = buildSurfaceBasis(this.centerDir);
    const goldMat = createToonMaterial('#f5c342', { emissive: '#e8a317', emissiveIntensity: 0.35 });
    const redMat = createToonMaterial('#e84a5f', { emissive: '#d63046', emissiveIntensity: 0.3 });
    const trimMat = createToonMaterial('#252a30');

    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 6 + Math.random() * 11;
      const offset = basis.forward
        .clone()
        .multiplyScalar(Math.cos(ang) * dist)
        .addScaledVector(basis.right, Math.sin(ang) * dist);
      const dir = this.centerDir.clone().addScaledVector(offset, 1 / PLANET_RADIUS).normalize();
      const r = sampleTerrain(dir).radius;

      const g = new THREE.Group();
      const isBarrel = i % 2 === 0;
      if (isBarrel) {
        const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.35, 10), goldMat);
        cyl.position.y = 0.68;
        cyl.castShadow = true;
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.59, 0.59, 0.25, 10), redMat);
        band.position.y = 0.68;
        g.add(cyl, band);
      } else {
        const box = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 1.15), redMat);
        box.position.y = 0.58;
        box.castShadow = true;
        const xBand = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.16, 1.2), trimMat);
        xBand.position.y = 0.58;
        g.add(box, xBand);
      }
      alignObjectOnPlanet(g, dir, r, Math.random() * Math.PI);
      this.gameGroup.add(g);

      this.derbyTargets.push({
        id: `derby-${Date.now()}-${i}-${Math.random()}`,
        dir,
        worldPos: dir.clone().multiplyScalar(r + 0.7),
        group: g,
        hitRadius: 1.45,
        colors: isBarrel ? ['#f5c342', '#e84a5f', '#fff3b0'] : ['#e84a5f', '#ffe066', '#ffffff'],
        destroyed: false,
      });
    }
  }

  /** Called by WorldReactivity whenever a power blast or beam hits the world. */
  handlePowerImpact(
    origin: THREE.Vector3,
    impact: THREE.Vector3,
    splashRadius: number,
    isBeam: boolean,
    hadReaction: boolean,
  ): number {
    if (this.activeGame !== 'derby') return 0;
    let smashed = 0;
    const seg = impact.clone().sub(origin);
    const segLenSq = Math.max(1e-5, seg.lengthSq());

    for (const t of this.derbyTargets) {
      if (t.destroyed) continue;
      let hit = false;
      if (isBeam) {
        const u = THREE.MathUtils.clamp(t.worldPos.clone().sub(origin).dot(seg) / segLenSq, 0, 1);
        const closest = origin.clone().addScaledVector(seg, u);
        if (closest.distanceTo(t.worldPos) <= t.hitRadius + 1.4) hit = true;
      }
      if (!hit && t.worldPos.distanceTo(impact) <= splashRadius + t.hitRadius) {
        hit = true;
      }
      if (hit) {
        t.destroyed = true;
        t.group.visible = false;
        smashed++;
        this.score += hadReaction ? 200 : 100;
        this.onSpawnDebris?.(t.worldPos, t.colors);
      }
    }

    if (smashed > 0) {
      const remaining = this.derbyTargets.filter((t) => !t.destroyed).length;
      if (remaining <= 3) {
        this.spawnDerbyCluster(8);
      }
      this.emitHud();
    }
    return smashed;
  }

  handleMonsterResult(killed: boolean, hadReaction: boolean): void {
    if (this.activeGame !== 'arena') return;
    if (hadReaction) this.score += 200;
    if (killed) this.score += 150;
    if (killed || hadReaction) this.emitHud();
  }

  private emitHud(): void {
    if (!this.activeGame) {
      this.onStateChanged?.({
        active: null,
        title: '',
        score: 0,
        timeLeft: 0,
        progressText: '',
      });
      return;
    }
    const title =
      this.activeGame === 'rings'
        ? '✈️ Ring Flight Rush'
        : this.activeGame === 'arena'
          ? '👹 Yokai Elemental Arena'
          : '💥 Destruction Derby';
    const progressText =
      this.activeGame === 'rings'
        ? `Rings ${this.nextRingIdx}/${this.rings.length}`
        : this.activeGame === 'arena'
          ? `Combo Reactions = +200!`
          : `Blast golden targets!`;
    this.onStateChanged?.({
      active: this.activeGame,
      title,
      score: this.score,
      timeLeft: Math.ceil(Math.max(0, this.timeLeft)),
      progressText,
    });
  }

  update(dt: number, playerWorldPos: THREE.Vector3, playerUp: THREE.Vector3): void {
    this.time += dt;
    for (const p of this.pillars) {
      p.beacon.rotation.y += dt * 1.8;
      p.beacon.position.y = 1.45 + Math.sin(this.time * 3.0) * 0.16;
    }

    if (!this.activeGame) return;

    this.elapsed += dt;
    this.timeLeft -= dt;

    if (this.activeGame === 'rings') {
      const target = this.rings[this.nextRingIdx];
      if (target) {
        target.mesh.scale.setScalar(1 + Math.sin(this.time * 6) * 0.06);
        const ringPos = target.dir.clone().multiplyScalar(target.radius);

        // Guide arrow hovering above player pointing straight toward next sky hoop
        this.guideArrow.visible = true;
        this.guideArrow.position.copy(playerWorldPos).addScaledVector(playerUp, 2.9);
        const toRing = ringPos.clone().sub(this.guideArrow.position).normalize();
        this.guideArrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), toRing);

        if (playerWorldPos.distanceTo(ringPos) < 3.45) {
          target.cleared = true;
          target.mesh.visible = false;
          this.score += 150;
          this.nextRingIdx++;
          this.onRingPassed?.(this.nextRingIdx, this.rings.length);

          if (this.nextRingIdx >= this.rings.length) {
            this.score += Math.round(this.timeLeft * 20);
            this.stop(true, true);
            return;
          } else {
            const nxt = this.rings[this.nextRingIdx];
            nxt.mat.color.set('#ffe066');
            nxt.mat.emissive.set('#ffb830');
            nxt.mat.emissiveIntensity = 0.65;
          }
        }
      }
    } else if (this.activeGame === 'arena') {
      this.spawnTimer -= dt;
      const aliveArena = this.entities.monsters.filter((m) => m.isTemporary && m.alive).length;
      if (aliveArena < 5 && this.spawnTimer <= 0) {
        this.spawnArenaWave(Math.min(3, 5 - aliveArena));
        this.spawnTimer = 2.4;
      }
    }

    if (this.timeLeft <= 0) {
      this.stop(true, this.activeGame !== 'rings');
      return;
    }

    this.emitHud();
  }
}
