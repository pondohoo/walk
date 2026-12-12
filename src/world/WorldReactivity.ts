import * as THREE from 'three';
import type {
  ComboId,
  LotusPadState,
  PowerCastEvent,
  SkyMode,
  WorldState,
} from '../../shared/protocol.ts';
import { SKY_MODE_ORDER } from '../../shared/protocol.ts';
import {
  PLANET_RADIUS,
  alignObjectOnPlanet,
  buildSurfaceBasis,
  geodesicDistance,
} from '../math/SphereMath.ts';
import { createToonMaterial, createUnlitMaterial } from '../rendering/ToonMaterial.ts';
import type { SkyDome } from '../rendering/SkyDome.ts';
import type { ReactiveRegistry } from './Districts.ts';
import type { PlanetTerrain } from './PlanetTerrain.ts';

interface ActiveLotusMesh {
  id: string;
  group: THREE.Group;
  age: number;
}

interface UpdraftColumn {
  dir: THREE.Vector3;
  group: THREE.Group;
  remaining: number;
  maxLife: number;
}

interface FireworkBurst {
  group: THREE.Group;
  particles: { mesh: THREE.Mesh; vel: THREE.Vector3 }[];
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

interface SpiritOrb {
  mesh: THREE.Mesh;
  basePos: THREE.Vector3;
  up: THREE.Vector3;
  phase: number;
  age: number;
  life: number;
}

const MAX_LOTUS_PADS = 24;

export class WorldReactivity {
  readonly vfxRoot = new THREE.Group();

  private readonly terrain: PlanetTerrain;
  private readonly registry: ReactiveRegistry;
  private readonly sky: SkyDome;

  private readonly lotusMeshes = new Map<string, ActiveLotusMesh>();
  private readonly updrafts: UpdraftColumn[] = [];
  private readonly fireworks: FireworkBurst[] = [];
  private readonly rings: ExpandingRing[] = [];
  private readonly spiritOrbs: SpiritOrb[] = [];

  private time = 0;
  private windBoost = 0;
  private bellShake = 0;

  private readonly lotusTopMat = createToonMaterial('#7ac98a');
  private readonly lotusFlowerMat = createToonMaterial('#f7b5d0');

  constructor(
    scene: THREE.Scene,
    terrain: PlanetTerrain,
    registry: ReactiveRegistry,
    sky: SkyDome,
  ) {
    this.terrain = terrain;
    this.registry = registry;
    this.sky = sky;
    this.vfxRoot.userData.noOutline = true;
    scene.add(this.vfxRoot);
  }

  getWindBoost(): number {
    return this.windBoost;
  }

  /**
   * Checks if character is inside any active Gale updraft column.
   */
  getUpdraftLiftAt(dir: THREE.Vector3): number {
    let lift = 0;
    for (const u of this.updrafts) {
      if (geodesicDistance(dir, u.dir, PLANET_RADIUS) < 5.5) {
        lift = Math.max(lift, 9.5);
      }
    }
    return lift;
  }

  collectTargetsInRadius(
    centerDir: THREE.Vector3,
    power: 'bloom' | 'spark',
    arcRadius = 15,
  ): string[] {
    const ids: string[] = [];
    if (power === 'bloom') {
      for (const t of this.registry.trees) {
        if (geodesicDistance(centerDir, t.dir, PLANET_RADIUS) <= arcRadius) {
          ids.push(t.id);
        }
      }
    } else {
      for (const l of this.registry.lanterns) {
        if (geodesicDistance(centerDir, l.dir, PLANET_RADIUS) <= arcRadius) {
          ids.push(l.id);
        }
      }
      for (const n of this.registry.neons) {
        if (geodesicDistance(centerDir, n.dir, PLANET_RADIUS) <= arcRadius) {
          ids.push(n.id);
        }
      }
    }
    return ids;
  }

  applyLocalCast(
    power: 'bloom' | 'gale' | 'spark' | 'skyshift',
    casterDir: THREE.Vector3,
    casterRadius: number,
    forwardDir: THREE.Vector3,
  ): Omit<PowerCastEvent, 'caster' | 'timestamp'> {
    if (power === 'bloom') {
      const targetIds = this.collectTargetsInRadius(casterDir, 'bloom', 16);
      const padDir = casterDir.clone().addScaledVector(forwardDir, 0.08).normalize();
      const baseTerrain = this.terrain.getGroundHeight(padDir, casterRadius, 0).groundRadius;
      const altitude = Math.max(baseTerrain + 0.9, casterRadius - 0.15);
      const lotusPad: LotusPadState = {
        id: `lotus-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        dir: [padDir.x, padDir.y, padDir.z],
        altitude,
        radius: 2.35,
      };
      this.applyBloomIds(targetIds);
      this.spawnLotusPad(lotusPad);
      this.spawnRing(casterDir, casterRadius + 0.25, '#f6a8c6', 7.5);
      return {
        power,
        dir: [casterDir.x, casterDir.y, casterDir.z],
        targetIds,
        lotusPad,
      };
    }

    if (power === 'gale') {
      this.triggerGaleEffects(casterDir, casterRadius);
      return {
        power,
        dir: [casterDir.x, casterDir.y, casterDir.z],
        forward: [forwardDir.x, forwardDir.y, forwardDir.z],
      };
    }

    if (power === 'spark') {
      const targetIds = this.collectTargetsInRadius(casterDir, 'spark', 18);
      this.applySparkIds(targetIds);
      this.spawnFirework(casterDir, casterRadius + 8.5, ['#ff8f70', '#ffe073', '#ff9ad5']);
      this.spawnRing(casterDir, casterRadius + 0.25, '#ffd76b', 8.0);
      return {
        power,
        dir: [casterDir.x, casterDir.y, casterDir.z],
        targetIds,
      };
    }

    // Skyshift cycles atmosphere
    const current = this.sky.getSkyMode();
    const nextIdx = (SKY_MODE_ORDER.indexOf(current) + 1) % SKY_MODE_ORDER.length;
    const nextSkyMode = SKY_MODE_ORDER[nextIdx];
    this.sky.setSkyMode(nextSkyMode);
    this.spawnRing(casterDir, casterRadius + 0.35, '#9ce4ea', 9.0);
    return {
      power,
      dir: [casterDir.x, casterDir.y, casterDir.z],
      nextSkyMode,
    };
  }

  applyRemoteOrComboEvent(event: PowerCastEvent): void {
    const dir = new THREE.Vector3(...event.dir).normalize();
    const surfaceR = this.terrain.getGroundHeight(dir, PLANET_RADIUS + 10, 0).groundRadius;

    if (event.power === 'bloom') {
      if (event.targetIds) this.applyBloomIds(event.targetIds);
      if (event.lotusPad) this.spawnLotusPad(event.lotusPad);
      this.spawnRing(dir, surfaceR + 0.3, '#f6a8c6', 7.5);
    } else if (event.power === 'gale') {
      this.triggerGaleEffects(dir, surfaceR + 0.3);
    } else if (event.power === 'spark') {
      if (event.targetIds) this.applySparkIds(event.targetIds);
      this.spawnFirework(dir, surfaceR + 8.5, ['#ff8f70', '#ffe073', '#ff9ad5']);
      this.spawnRing(dir, surfaceR + 0.3, '#ffd76b', 8.0);
    } else if (event.power === 'skyshift' && event.nextSkyMode) {
      this.sky.setSkyMode(event.nextSkyMode);
      this.spawnRing(dir, surfaceR + 0.35, '#9ce4ea', 9.0);
    }

    if (event.combo) {
      this.triggerCombo(event.combo, dir);
    }
  }

  triggerCombo(combo: ComboId, dir: THREE.Vector3): void {
    const baseR = this.terrain.getGroundHeight(dir, PLANET_RADIUS + 10, 0).groundRadius;
    if (combo === 'sakura-vortex') {
      this.triggerGaleEffects(dir, baseR + 0.5, 13, '#f8a8c7');
      this.spawnRing(dir, baseR + 0.4, '#f8a8c7', 12);
    } else if (combo === 'hanabi-festival') {
      for (let i = 0; i < 4; i++) {
        const offsetDir = dir
          .clone()
          .add(
            new THREE.Vector3(
              (Math.random() - 0.5) * 0.28,
              (Math.random() - 0.5) * 0.28,
              (Math.random() - 0.5) * 0.28,
            ),
          )
          .normalize();
        this.spawnFirework(offsetDir, baseR + 9.5 + i * 2.1, [
          '#ff758f',
          '#ffe474',
          '#75e6ff',
          '#e39eff',
        ]);
      }
    } else if (combo === 'spirit-lanterns') {
      for (let i = 0; i < 16; i++) {
        const orbMat = createUnlitMaterial(i % 2 === 0 ? '#ffe38a' : '#ffacd2', {
          transparent: true,
          opacity: 0.9,
        });
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), orbMat);
        const tangent = new THREE.Vector3(
          Math.random() - 0.5,
          Math.random() - 0.5,
          Math.random() - 0.5,
        )
          .cross(dir)
          .normalize()
          .multiplyScalar(1 + Math.random() * 6);
        const startPos = dir.clone().multiplyScalar(baseR + 0.7).add(tangent);
        mesh.position.copy(startPos);
        this.vfxRoot.add(mesh);
        this.spiritOrbs.push({
          mesh,
          basePos: startPos,
          up: dir.clone(),
          phase: i * 0.7,
          age: 0,
          life: 10,
        });
      }
    } else if (combo === 'aurora-flurry') {
      this.sky.triggerAurora();
      this.spawnRing(dir, baseR + 0.4, '#88f7dc', 11);
    }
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

    // Reconcile lotus pads
    const incomingIds = new Set(worldState.lotusPads.map((p) => p.id));
    for (const id of Array.from(this.lotusMeshes.keys())) {
      if (!incomingIds.has(id)) this.removeLotusPad(id);
    }
    for (const pad of worldState.lotusPads) {
      if (!this.lotusMeshes.has(pad.id)) this.spawnLotusPad(pad);
    }
  }

  resetWorld(): void {
    this.syncFromWorldState({
      skyMode: 'golden-afternoon',
      bloomedIds: [],
      sparkedIds: [],
      lotusPads: [],
      resetEpoch: 0,
    });
  }

  getSummaryCounts(): {
    skyMode: SkyMode;
    bloomedCount: number;
    sparkedCount: number;
    lotusCount: number;
  } {
    const bloomedCount = this.registry.trees.filter((t) => t.bloomed).length;
    const sparkedCount =
      this.registry.lanterns.filter((l) => l.sparked).length +
      this.registry.neons.filter((n) => n.sparked).length;
    return {
      skyMode: this.sky.getSkyMode(),
      bloomedCount,
      sparkedCount,
      lotusCount: this.lotusMeshes.size,
    };
  }

  private applyBloomIds(ids: string[]): void {
    const set = new Set(ids);
    for (const t of this.registry.trees) {
      if (set.has(t.id)) {
        t.bloomed = true;
        t.swayStrength = Math.max(t.swayStrength, 0.8);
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

  private setLanternSparked(
    l: ReactiveRegistry['lanterns'][number],
    lit: boolean,
  ): void {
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

  private spawnLotusPad(pad: LotusPadState): void {
    if (this.lotusMeshes.has(pad.id)) return;
    if (this.lotusMeshes.size >= MAX_LOTUS_PADS) {
      const oldest = this.lotusMeshes.keys().next().value;
      if (oldest) this.removeLotusPad(oldest);
    }

    const dir = new THREE.Vector3(...pad.dir).normalize();
    const group = new THREE.Group();
    const leaf = new THREE.Mesh(
      new THREE.CylinderGeometry(pad.radius, pad.radius * 0.88, 0.28, 12),
      this.lotusTopMat,
    );
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    const bud = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.55, 6), this.lotusFlowerMat);
    bud.position.set(pad.radius * 0.55, 0.28, 0);
    group.add(leaf, bud);
    alignObjectOnPlanet(group, dir, pad.altitude, Math.random() * Math.PI * 2);
    group.scale.setScalar(0.05);
    this.terrain.root.add(group);

    this.lotusMeshes.set(pad.id, { id: pad.id, group, age: 0 });
    this.terrain.dynamicLotusPads.push({
      id: pad.id,
      dir,
      surfaceRadius: pad.altitude + 0.14,
      diskRadius: pad.radius,
      isBouncy: true,
      bounceSpeed: 13.8,
    });
  }

  private removeLotusPad(id: string): void {
    const item = this.lotusMeshes.get(id);
    if (item) {
      item.group.removeFromParent();
      this.lotusMeshes.delete(id);
    }
    const idx = this.terrain.dynamicLotusPads.findIndex((p) => p.id === id);
    if (idx !== -1) this.terrain.dynamicLotusPads.splice(idx, 1);
  }

  private triggerGaleEffects(
    dir: THREE.Vector3,
    surfaceR: number,
    duration = 9.0,
    ribbonHex = '#c5f5ef',
  ): void {
    this.windBoost = Math.min(1.8, this.windBoost + 1.2);
    this.bellShake = 1.4;

    for (const w of this.registry.windTargets) {
      if (geodesicDistance(dir, w.dir, PLANET_RADIUS) < 24) {
        w.spinVel = 16;
      }
    }
    for (const b of this.registry.bamboos) {
      if (geodesicDistance(dir, b.dir, PLANET_RADIUS) < 22) {
        b.swayVel = 7.5;
      }
    }
    for (const t of this.registry.trees) {
      if (geodesicDistance(dir, t.dir, PLANET_RADIUS) < 22) {
        t.swayStrength = 1.4;
      }
    }

    // Spawn vertical spiral wind updraft column
    const upGroup = new THREE.Group();
    const ribbonMat = createUnlitMaterial(ribbonHex, { transparent: true, opacity: 0.72 });
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.5 + i * 0.45, 0.08, 6, 18), ribbonMat);
      ring.rotation.x = Math.PI * 0.5;
      ring.position.y = 1.4 + i * 2.2;
      upGroup.add(ring);
    }
    alignObjectOnPlanet(upGroup, dir, surfaceR, 0);
    this.vfxRoot.add(upGroup);
    this.updrafts.push({
      dir: dir.clone(),
      group: upGroup,
      remaining: duration,
      maxLife: duration,
    });
  }

  private spawnFirework(dir: THREE.Vector3, altitude: number, colors: string[]): void {
    const origin = dir.clone().multiplyScalar(altitude);
    const group = new THREE.Group();
    group.position.copy(origin);
    this.vfxRoot.add(group);

    const particles: { mesh: THREE.Mesh; vel: THREE.Vector3 }[] = [];
    const sphereGeo = new THREE.IcosahedronGeometry(0.18, 0);
    for (let i = 0; i < 24; i++) {
      const col = colors[i % colors.length];
      const mesh = new THREE.Mesh(
        sphereGeo,
        createUnlitMaterial(col, { transparent: true, opacity: 1 }),
      );
      const vel = new THREE.Vector3(
        Math.random() * 2 - 1,
        Math.random() * 2 - 1,
        Math.random() * 2 - 1,
      )
        .normalize()
        .multiplyScalar(4.5 + Math.random() * 4.5);
      group.add(mesh);
      particles.push({ mesh, vel });
    }
    this.fireworks.push({ group, particles, age: 0, life: 1.55 });
  }

  private spawnRing(dir: THREE.Vector3, radius: number, color: string, maxScale: number): void {
    const mat = createUnlitMaterial(color, {
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.65, 1.0, 24), mat);
    const basis = buildSurfaceBasis(dir);
    mesh.position.copy(dir).multiplyScalar(radius);
    mesh.quaternion.copy(basis.quaternion);
    mesh.rotateX(-Math.PI * 0.5);
    this.vfxRoot.add(mesh);
    this.rings.push({ mesh, mat, age: 0, life: 0.85, maxScale });
  }

  update(dt: number): void {
    this.time += dt;
    this.windBoost = Math.max(0, this.windBoost - dt * 0.45);
    this.bellShake = Math.max(0, this.bellShake - dt * 0.9);

    // 1. Trees: Sakura Bloom transition & gentle sway
    for (const t of this.registry.trees) {
      if (t.bloomed && t.bloomProgress < 1) {
        t.bloomProgress = Math.min(1, t.bloomProgress + dt * 2.2);
        const eased = THREE.MathUtils.smoothstep(t.bloomProgress, 0, 1);
        t.sakuraAccentGroup.visible = true;
        t.sakuraAccentGroup.scale.setScalar(Math.max(0.01, eased * 1.12));
        t.springMaterials[0].color.lerpColors(
          new THREE.Color('#6ea873'),
          new THREE.Color('#f4a6c2'),
          eased,
        );
        t.springMaterials[1].color.lerpColors(
          new THREE.Color('#86be83'),
          new THREE.Color('#ffd3e4'),
          eased,
        );
      }
      t.swayStrength = Math.max(0, t.swayStrength - dt * 0.7);
      const swayAmt = 0.025 + t.swayStrength * 0.14;
      t.canopyGroup.rotation.z = Math.sin(this.time * 2.4 + t.swayPhase) * swayAmt;
    }

    // 2. Windmills spin
    for (const w of this.registry.windTargets) {
      w.spinVel = THREE.MathUtils.lerp(w.spinVel, w.baseSpin + this.windBoost * 3.5, dt * 1.6);
      w.rotor.rotation[w.axis] += dt * w.spinVel;
    }

    // 3. Bamboo sway
    for (const b of this.registry.bamboos) {
      const gust = Math.sin(this.time * 2.1 + b.phase) * (0.03 + this.windBoost * 0.18);
      b.swayVel *= Math.exp(-dt * 2.5);
      b.swayAngle = gust + Math.sin(this.time * 8 + b.phase) * b.swayVel * 0.03;
      b.stalkGroup.rotation.z = b.swayAngle;
    }

    // 4. Shrine bell rope sway
    this.registry.shrineBellRope.rotation.z =
      Math.sin(this.time * 6.0) * (0.03 + this.bellShake * 0.35);

    // 5. Onsen steam puffs rise gently
    for (const puff of this.registry.onsenSteam) {
      const phase = ((this.time * 0.5 + (puff.userData.phase as number)) % 2.4) / 2.4;
      puff.position.y = 0.8 + phase * 2.3;
      const sc = Math.sin(phase * Math.PI) * 1.05;
      puff.scale.setScalar(Math.max(0.05, sc));
    }

    // 6. Koi fish swim gently in canal
    for (const k of this.registry.koiFish) {
      k.pivot.rotation.y = Math.sin(this.time * 0.6 + k.phase) * 0.06;
      k.pivot.rotation.x = Math.cos(this.time * 0.8 + k.phase) * 0.04;
    }

    // 7. Equator Enoden train loops continuously around planet
    this.registry.trainPivot.rotation.y += dt * 0.11;
    const isNight =
      this.sky.getSkyMode() === 'neon-night' || this.sky.getSkyMode() === 'snowy-twilight';
    this.registry.trainHeadlightMat.color.set(isNight ? '#fff5b8' : '#edd998');

    // 8. Instanced grass gentle breeze
    const dummy = this.registry.grassDummy;
    const count = this.registry.grassInstanced.count;
    for (let i = 0; i < count; i++) {
      dummy.position.copy(this.registry.grassBasePos[i]);
      dummy.quaternion.copy(this.registry.grassBaseQuats[i]);
      const bend = Math.sin(this.time * 3.1 + i * 0.37) * (0.08 + this.windBoost * 0.28);
      dummy.rotateZ(bend);
      dummy.updateMatrix();
      this.registry.grassInstanced.setMatrixAt(i, dummy.matrix);
    }
    this.registry.grassInstanced.instanceMatrix.needsUpdate = true;

    // 9. Lotus pads pop-in spring
    for (const item of this.lotusMeshes.values()) {
      item.age += dt;
      const pop = Math.min(1, item.age * 4.5);
      const bob = 1 + Math.sin(this.time * 2.6 + item.age) * 0.04;
      item.group.scale.setScalar(THREE.MathUtils.smoothstep(pop, 0, 1) * bob);
    }

    // 10. Updraft columns
    for (let i = this.updrafts.length - 1; i >= 0; i--) {
      const u = this.updrafts[i];
      u.remaining -= dt;
      u.group.rotateY(dt * 4.2);
      if (u.remaining <= 0) {
        u.group.removeFromParent();
        this.updrafts.splice(i, 1);
      }
    }

    // 11. Fireworks
    for (let i = this.fireworks.length - 1; i >= 0; i--) {
      const fw = this.fireworks[i];
      fw.age += dt;
      const t = fw.age / fw.life;
      for (const p of fw.particles) {
        p.mesh.position.addScaledVector(p.vel, dt);
        p.vel.multiplyScalar(Math.exp(-dt * 2.1));
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - t);
      }
      if (fw.age >= fw.life) {
        fw.group.removeFromParent();
        this.fireworks.splice(i, 1);
      }
    }

    // 12. Expanding surface rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dt;
      const t = r.age / r.life;
      r.mesh.scale.setScalar(1 + t * r.maxScale);
      r.mat.opacity = Math.max(0, (1 - t) * 0.85);
      if (r.age >= r.life) {
        r.mesh.removeFromParent();
        this.rings.splice(i, 1);
      }
    }

    // 13. Spirit Orbs
    for (let i = this.spiritOrbs.length - 1; i >= 0; i--) {
      const o = this.spiritOrbs[i];
      o.age += dt;
      o.mesh.position
        .copy(o.basePos)
        .addScaledVector(o.up, o.age * 0.75 + Math.sin(this.time * 2 + o.phase) * 0.25);
      const fade = o.age > o.life - 2 ? (o.life - o.age) / 2 : 1;
      (o.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, fade * 0.9);
      if (o.age >= o.life) {
        o.mesh.removeFromParent();
        this.spiritOrbs.splice(i, 1);
      }
    }
  }
}
