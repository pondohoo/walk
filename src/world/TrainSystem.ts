import * as THREE from 'three';
import type { CharacterId } from '../../shared/protocol.ts';
import {
  PLANET_RADIUS,
  alignObjectOnPlanet,
  buildSurfaceBasis,
  geodesicDistance,
  latLonToDir,
} from '../math/SphereMath.ts';
import { createToonMaterial, createUnlitMaterial } from '../rendering/ToonMaterial.ts';
import { PlanetTerrain, sampleTerrain } from './PlanetTerrain.ts';

const TRAIN_LAT_DEG = -17.5;
const TRAIN_LAT_RAD = THREE.MathUtils.degToRad(TRAIN_LAT_DEG);
const RAIL_RADIUS = PLANET_RADIUS + 0.28;
const CAR_LENGTH = 5.6;
const CAR_WIDTH = 2.55;
const CAR_HEIGHT = 3.05;
const CAR_ARC_SPACING = 0.21;
const BASE_ANGULAR_SPEED = 0.105;

function makeStationSignTexture(jp: string, en: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f8f4e6';
  ctx.fillRect(0, 0, 512, 160);
  ctx.fillStyle = '#3b8257';
  ctx.fillRect(0, 114, 512, 22);
  ctx.strokeStyle = '#1f2a2e';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 502, 150);

  ctx.fillStyle = '#1f2a2e';
  ctx.font = 'bold 46px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(jp, 256, 52);
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.fillText(en, 256, 94);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface TrainSeatTransform {
  up: THREE.Vector3;
  forward: THREE.Vector3;
  radius: number;
  worldPos: THREE.Vector3;
}

export class TrainSystem {
  readonly root = new THREE.Group();
  readonly trainPivot = new THREE.Group();
  readonly carGroups: THREE.Group[] = [];

  private readonly headlightMat = createUnlitMaterial('#ffe79c');
  private readonly taillightMat = createUnlitMaterial('#ff5252');
  private readonly interiorLampMat = createUnlitMaterial('#fff4c4');
  private readonly carAngles = [0, -CAR_ARC_SPACING, -CAR_ARC_SPACING * 2];

  private orbitAngle = 0;
  private prevOrbitAngle = 0;
  private boostTimer = 0;
  private boostOffset = 0;

  constructor(scene: THREE.Scene, terrain: PlanetTerrain) {
    this.buildRails();
    this.buildTrainCars();
    this.buildStations(terrain);
    this.root.add(this.trainPivot);
    scene.add(this.root);

    // Sync angle to wall clock so Theo & Menthy share the exact same train in multiplayer!
    this.orbitAngle = (Date.now() * 0.001 * BASE_ANGULAR_SPEED) % (Math.PI * 2);
    this.prevOrbitAngle = this.orbitAngle;
    this.trainPivot.rotation.y = this.orbitAngle;
  }

  private buildRails(): void {
    const railMat = createToonMaterial('#49545e');
    const sleeperMat = createToonMaterial('#6b4e3c');

    for (const latOffset of [-1.25, 1.25]) {
      const lr = THREE.MathUtils.degToRad(TRAIN_LAT_DEG + latOffset);
      const ringR = Math.cos(lr) * (RAIL_RADIUS + 0.04);
      const ringY = Math.sin(lr) * (RAIL_RADIUS + 0.04);
      const rail = new THREE.Mesh(new THREE.TorusGeometry(ringR, 0.08, 6, 112), railMat);
      rail.rotation.x = Math.PI * 0.5;
      rail.position.y = ringY;
      this.root.add(rail);
    }

    const sleeperCount = 84;
    const sleeperGeo = new THREE.BoxGeometry(0.32, 0.1, 2.25);
    const sleepers = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < sleeperCount; i++) {
      const a = (i / sleeperCount) * Math.PI * 2;
      const dir = new THREE.Vector3(
        Math.cos(TRAIN_LAT_RAD) * Math.sin(a),
        Math.sin(TRAIN_LAT_RAD),
        Math.cos(TRAIN_LAT_RAD) * Math.cos(a),
      ).normalize();
      const tangent = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)).normalize();
      const basis = buildSurfaceBasis(dir, tangent);
      dummy.position.copy(dir).multiplyScalar(RAIL_RADIUS - 0.02);
      dummy.quaternion.copy(basis.quaternion);
      dummy.updateMatrix();
      sleepers.setMatrixAt(i, dummy.matrix);
    }
    sleepers.instanceMatrix.needsUpdate = true;
    this.root.add(sleepers);
  }

  private buildTrainCars(): void {
    const greenMat = createToonMaterial('#3f8a58');
    const creamMat = createToonMaterial('#f5edd4');
    const goldMat = createToonMaterial('#e8b745');
    const roofMat = createToonMaterial('#5c6770');
    const darkMat = createToonMaterial('#2b3238');
    const woodSeatMat = createToonMaterial('#b87d4b');
    const floorMat = createToonMaterial('#d9cfb8');
    const glassMat = createToonMaterial('#9bdcf2', {
      transparent: true,
      opacity: 0.42,
      emissive: '#ffe9a6',
      emissiveIntensity: 0.15,
    });

    for (let c = 0; c < 3; c++) {
      const car = new THREE.Group();

      const chassis = new THREE.Mesh(
        new THREE.BoxGeometry(CAR_WIDTH - 0.35, 0.42, CAR_LENGTH - 0.3),
        darkMat,
      );
      chassis.position.y = 0.32;
      chassis.castShadow = true;
      car.add(chassis);

      for (const wz of [-1.85, -1.15, 1.15, 1.85]) {
        for (const wx of [-0.92, 0.92]) {
          const wheel = new THREE.Mesh(
            new THREE.CylinderGeometry(0.26, 0.26, 0.14, 10),
            darkMat,
          );
          wheel.rotation.z = Math.PI * 0.5;
          wheel.position.set(wx, 0.24, wz);
          car.add(wheel);
        }
      }

      const floor = new THREE.Mesh(
        new THREE.BoxGeometry(CAR_WIDTH - 0.16, 0.12, CAR_LENGTH - 0.16),
        floorMat,
      );
      floor.position.y = 0.58;
      floor.receiveShadow = true;
      car.add(floor);

      const sideH = 0.92;
      for (const sx of [-1, 1]) {
        const lowerSide = new THREE.Mesh(
          new THREE.BoxGeometry(0.14, sideH, CAR_LENGTH),
          greenMat,
        );
        lowerSide.position.set(sx * (CAR_WIDTH * 0.5 - 0.07), 0.58 + sideH * 0.5, 0);
        lowerSide.castShadow = true;
        car.add(lowerSide);

        const stripe = new THREE.Mesh(
          new THREE.BoxGeometry(0.16, 0.14, CAR_LENGTH + 0.02),
          goldMat,
        );
        stripe.position.set(sx * (CAR_WIDTH * 0.5 - 0.07), 1.46, 0);
        car.add(stripe);

        for (const pz of [-2.65, -0.9, 0.9, 2.65]) {
          const pillar = new THREE.Mesh(
            new THREE.BoxGeometry(0.15, 1.15, 0.24),
            creamMat,
          );
          pillar.position.set(sx * (CAR_WIDTH * 0.5 - 0.07), 2.08, pz);
          pillar.castShadow = true;
          car.add(pillar);
        }

        const header = new THREE.Mesh(
          new THREE.BoxGeometry(0.16, 0.28, CAR_LENGTH),
          creamMat,
        );
        header.position.set(sx * (CAR_WIDTH * 0.5 - 0.07), 2.75, 0);
        car.add(header);
      }

      for (const ez of [-1, 1]) {
        const isFrontCab = c === 0 && ez === 1;
        const isRearEnd = c === 2 && ez === -1;

        const lowerEnd = new THREE.Mesh(
          new THREE.BoxGeometry(CAR_WIDTH, sideH + 0.1, 0.16),
          greenMat,
        );
        lowerEnd.position.set(0, 0.58 + sideH * 0.5, ez * (CAR_LENGTH * 0.5 - 0.08));
        lowerEnd.castShadow = true;
        car.add(lowerEnd);

        const upperEnd = new THREE.Mesh(
          new THREE.BoxGeometry(CAR_WIDTH, 0.34, 0.16),
          creamMat,
        );
        upperEnd.position.set(0, 2.72, ez * (CAR_LENGTH * 0.5 - 0.08));
        car.add(upperEnd);

        for (const sx of [-1, 1]) {
          const ep = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.2, 0.16), creamMat);
          ep.position.set(sx * (CAR_WIDTH * 0.5 - 0.12), 2.08, ez * (CAR_LENGTH * 0.5 - 0.08));
          car.add(ep);
        }

        if (isFrontCab || isRearEnd) {
          const windshield = new THREE.Mesh(
            new THREE.BoxGeometry(CAR_WIDTH - 0.5, 1.05, 0.08),
            glassMat,
          );
          windshield.position.set(0, 2.06, ez * (CAR_LENGTH * 0.5 - 0.06));
          car.add(windshield);
        }

        if (isFrontCab) {
          const mainLamp = new THREE.Mesh(
            new THREE.CylinderGeometry(0.22, 0.24, 0.16, 12),
            this.headlightMat,
          );
          mainLamp.rotation.x = Math.PI * 0.5;
          mainLamp.position.set(0, 2.78, CAR_LENGTH * 0.5 + 0.04);
          car.add(mainLamp);

          for (const lx of [-0.72, 0.72]) {
            const fog = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), this.headlightMat);
            fog.position.set(lx, 1.12, CAR_LENGTH * 0.5 + 0.04);
            car.add(fog);
          }

          const bumper = new THREE.Mesh(
            new THREE.BoxGeometry(CAR_WIDTH + 0.08, 0.22, 0.22),
            darkMat,
          );
          bumper.position.set(0, 0.52, CAR_LENGTH * 0.5 + 0.08);
          car.add(bumper);
        }

        if (isRearEnd) {
          for (const lx of [-0.72, 0.72]) {
            const tail = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), this.taillightMat);
            tail.position.set(lx, 1.12, -CAR_LENGTH * 0.5 - 0.04);
            car.add(tail);
          }
        }
      }

      const seatBenchL = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.42, 3.8), woodSeatMat);
      seatBenchL.position.set(-0.74, 0.85, 0);
      const seatBenchR = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.42, 3.8), woodSeatMat);
      seatBenchR.position.set(0.74, 0.85, 0);
      car.add(seatBenchL, seatBenchR);

      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(CAR_WIDTH + 0.06, 0.24, CAR_LENGTH + 0.1),
        roofMat,
      );
      roof.position.y = CAR_HEIGHT - 0.08;
      roof.castShadow = true;
      roof.receiveShadow = true;
      car.add(roof);

      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.08, 2.2), this.interiorLampMat);
      lamp.position.set(0, CAR_HEIGHT - 0.22, 0);
      car.add(lamp);

      const ac = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.24, 1.45), creamMat);
      ac.position.set(0, CAR_HEIGHT + 0.14, 0);
      car.add(ac);

      if (c === 1) {
        const panto = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.55, 0.9), darkMat);
        panto.position.set(0, CAR_HEIGHT + 0.42, 1.5);
        car.add(panto);
      }

      if (c < 2) {
        const coupler = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.25, 0.9), darkMat);
        coupler.position.set(0, 0.48, -CAR_LENGTH * 0.5 - 0.42);
        car.add(coupler);
      }

      this.placeCarOnTrack(car, this.carAngles[c]);
      this.trainPivot.add(car);
      this.carGroups.push(car);
    }
  }

  private placeCarOnTrack(car: THREE.Group, localAngle: number): void {
    const dir = new THREE.Vector3(
      Math.cos(TRAIN_LAT_RAD) * Math.sin(localAngle),
      Math.sin(TRAIN_LAT_RAD),
      Math.cos(TRAIN_LAT_RAD) * Math.cos(localAngle),
    ).normalize();
    const tangent = new THREE.Vector3(Math.cos(localAngle), 0, -Math.sin(localAngle)).normalize();
    const basis = buildSurfaceBasis(dir, tangent);
    car.position.copy(dir).multiplyScalar(RAIL_RADIUS);
    car.quaternion.copy(basis.quaternion);
  }

  private buildStations(terrain: PlanetTerrain): void {
    const stations: { id: string; lon: number; jp: string; en: string }[] = [
      { id: 'station-yokocho', lon: 16, jp: '横丁前駅', en: 'YOKOCHO-MAE STA.' },
      { id: 'station-sakura', lon: 180, jp: '桜浜駅', en: 'SAKURA-HAMA STA.' },
    ];

    const deckMat = createToonMaterial('#cfc4ad');
    const yellowLineMat = createToonMaterial('#f2c94c');
    const postMat = createToonMaterial('#3f4f5c');
    const roofMat = createToonMaterial('#3f8a58');

    for (const st of stations) {
      const group = new THREE.Group();
      const lat = -11.6;
      const dir = latLonToDir(lat, st.lon);
      const baseR = sampleTerrain(dir).radius;

      const deck = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.52, 2.6), deckMat);
      deck.position.y = 0.26;
      deck.receiveShadow = true;
      deck.castShadow = true;
      group.add(deck);

      const safety = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.04, 0.22), yellowLineMat);
      safety.position.set(0, 0.53, -1.05);
      group.add(safety);

      for (const px of [-2.6, 0, 2.6]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 2.75, 6), postMat);
        post.position.set(px, 1.85, 0.65);
        post.castShadow = true;
        group.add(post);
      }
      const shelterRoof = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.2, 2.4), roofMat);
      shelterRoof.position.set(0, 3.25, 0.15);
      shelterRoof.rotation.x = 0.08;
      shelterRoof.castShadow = true;
      shelterRoof.receiveShadow = true;
      group.add(shelterRoof);

      const signTex = makeStationSignTexture(st.jp, st.en);
      const sign = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 0.82, 0.14),
        createToonMaterial('#ffffff', { map: signTex }),
      );
      sign.position.set(0, 2.35, 0.55);
      group.add(sign);

      alignObjectOnPlanet(group, dir, baseR, 0);
      this.root.add(group);

      terrain.addBoxPlatform(`${st.id}-deck`, dir, 0, 6.8, 2.6, baseR + 0.52);
      terrain.addBoxPlatform(`${st.id}-roof`, dir, 0, 6.6, 2.4, baseR + 3.35);
    }
  }

  triggerSupercharge(): void {
    this.boostTimer = 5.0;
  }

  getCarWorldInfo(index: number): {
    dir: THREE.Vector3;
    forward: THREE.Vector3;
    right: THREE.Vector3;
    worldPos: THREE.Vector3;
  } {
    const worldAngle = this.orbitAngle + this.carAngles[index];
    const dir = new THREE.Vector3(
      Math.cos(TRAIN_LAT_RAD) * Math.sin(worldAngle),
      Math.sin(TRAIN_LAT_RAD),
      Math.cos(TRAIN_LAT_RAD) * Math.cos(worldAngle),
    ).normalize();
    const forward = new THREE.Vector3(Math.cos(worldAngle), 0, -Math.sin(worldAngle)).normalize();
    const right = new THREE.Vector3().crossVectors(dir, forward).normalize();
    const worldPos = dir.clone().multiplyScalar(RAIL_RADIUS);
    return { dir, forward, right, worldPos };
  }

  isNearTrain(playerUp: THREE.Vector3, playerRadius: number): boolean {
    if (playerRadius > RAIL_RADIUS + 6.5) return false;
    for (let i = 0; i < 3; i++) {
      const info = this.getCarWorldInfo(i);
      if (geodesicDistance(playerUp, info.dir, PLANET_RADIUS) < 6.4) {
        return true;
      }
    }
    return false;
  }

  getSeatTransform(character: CharacterId): TrainSeatTransform {
    const carIdx = character === 'theo' ? 0 : 1;
    const info = this.getCarWorldInfo(carIdx);
    const sideSign = character === 'theo' ? -0.68 : 0.68;
    const seatRadius = RAIL_RADIUS + 0.64;
    const seatWorld = info.dir
      .clone()
      .multiplyScalar(seatRadius)
      .addScaledVector(info.right, sideSign);
    const up = seatWorld.clone().normalize();
    const forward = info.forward
      .clone()
      .addScaledVector(info.right, -sideSign * 0.45)
      .normalize();
    return {
      up,
      forward,
      radius: seatWorld.length(),
      worldPos: seatWorld,
    };
  }

  getExitTransform(character: CharacterId): { up: THREE.Vector3; radius: number } {
    const carIdx = character === 'theo' ? 0 : 1;
    const worldAngle = this.orbitAngle + this.carAngles[carIdx];
    const exitLat = THREE.MathUtils.degToRad(TRAIN_LAT_DEG + 4.8);
    const up = new THREE.Vector3(
      Math.cos(exitLat) * Math.sin(worldAngle),
      Math.sin(exitLat),
      Math.cos(exitLat) * Math.cos(worldAngle),
    ).normalize();
    const radius = sampleTerrain(up).radius;
    return { up, radius };
  }

  getTrainRoofSupport(
    playerUp: THREE.Vector3,
    playerRadius: number,
  ): { roofRadius: number; deltaYawY: number } | null {
    const roofR = RAIL_RADIUS + CAR_HEIGHT + 0.05;
    if (playerRadius < roofR - 0.85 || playerRadius > roofR + 1.2) return null;
    for (let i = 0; i < 3; i++) {
      const info = this.getCarWorldInfo(i);
      if (geodesicDistance(playerUp, info.dir, PLANET_RADIUS) < 3.1) {
        let deltaYaw = this.orbitAngle - this.prevOrbitAngle;
        if (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
        if (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
        return { roofRadius: roofR, deltaYawY: deltaYaw };
      }
    }
    return null;
  }

  resolveTrainCollision(playerUp: THREE.Vector3, playerRadius: number): void {
    const topR = RAIL_RADIUS + CAR_HEIGHT - 0.2;
    if (playerRadius >= topR) return;
    for (let i = 0; i < 3; i++) {
      const info = this.getCarWorldInfo(i);
      const dist = geodesicDistance(playerUp, info.dir, PLANET_RADIUS);
      if (dist > 4.2) continue;
      const delta = playerUp.clone().sub(info.dir).multiplyScalar(PLANET_RADIUS);
      const lx = delta.dot(info.right);
      const lz = delta.dot(info.forward);
      const limX = CAR_WIDTH * 0.5 + 0.45;
      const limZ = CAR_LENGTH * 0.5 + 0.45;
      if (Math.abs(lx) < limX && Math.abs(lz) < limZ) {
        const penX = limX - Math.abs(lx);
        const penZ = limZ - Math.abs(lz);
        const push = new THREE.Vector3();
        if (penX < penZ) {
          push.copy(info.right).multiplyScalar((lx >= 0 ? 1 : -1) * (penX + 0.02));
        } else {
          push.copy(info.forward).multiplyScalar((lz >= 0 ? 1 : -1) * (penZ + 0.02));
        }
        playerUp.addScaledVector(push, 1 / PLANET_RADIUS).normalize();
      }
    }
  }

  getFrameDeltaAngle(): number {
    let d = this.orbitAngle - this.prevOrbitAngle;
    if (d < -Math.PI) d += Math.PI * 2;
    if (d > Math.PI) d -= Math.PI * 2;
    return Math.abs(d);
  }

  update(dt: number, isNight: boolean): void {
    this.prevOrbitAngle = this.orbitAngle;
    if (this.boostTimer > 0) {
      this.boostTimer = Math.max(0, this.boostTimer - dt);
      this.boostOffset += dt * BASE_ANGULAR_SPEED * 1.1;
    }
    this.orbitAngle =
      ((Date.now() * 0.001 * BASE_ANGULAR_SPEED + this.boostOffset) % (Math.PI * 2) +
        Math.PI * 2) %
      (Math.PI * 2);
    this.trainPivot.rotation.y = this.orbitAngle;

    this.headlightMat.color.set(isNight ? '#fff8c7' : '#f0df9e');
    this.interiorLampMat.color.set(isNight ? '#ffefa8' : '#e6dec5');
  }
}
