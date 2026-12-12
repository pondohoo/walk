import * as THREE from 'three';
import type { DistrictId } from '../../shared/protocol.ts';
import {
  PLANET_RADIUS,
  buildSurfaceBasis,
  geodesicDistance,
  latLonToDir,
} from '../math/SphereMath.ts';
import { createToonMaterial } from '../rendering/ToonMaterial.ts';

export interface TerrainSample {
  radius: number;
  district: DistrictId;
  isWater: boolean;
  isRoad: boolean;
  isSnow: boolean;
  color: THREE.Color;
}

export interface PlatformCollider {
  id: string;
  dir: THREE.Vector3;
  surfaceRadius: number;
  diskRadius: number;
  box?: {
    axisX: THREE.Vector3;
    axisZ: THREE.Vector3;
    halfW: number;
    halfD: number;
  };
  isBouncy?: boolean;
  bounceSpeed?: number;
  isIce?: boolean;
  destructibleId?: string;
}

export interface SolidCollider {
  dir: THREE.Vector3;
  arcRadius: number;
  baseRadius: number;
  topRadius: number;
  destructibleId?: string;
}

export interface BoxCollider {
  dir: THREE.Vector3;
  axisX: THREE.Vector3;
  axisZ: THREE.Vector3;
  halfW: number;
  halfD: number;
  baseRadius: number;
  topRadius: number;
  destructibleId?: string;
}

export interface SitSpot {
  id: string;
  label: string;
  district: DistrictId;
  blurb: string;
  dir: THREE.Vector3;
  /** Exact radial height of the seat/bench surface (or floor if isGroundMat) */
  seatTopRadius: number;
  /** Direction vector the seated player faces toward */
  yawDir: THREE.Vector3;
  isGroundMat?: boolean;
  /** Optional floating stamp collectible marker above the tourist spot */
  markerGroup?: THREE.Group;
  markerMesh?: THREE.Mesh;
}

export const WATER_RADIUS = 31.42;
export const PLAYER_COLLISION_RADIUS = 0.42;

const COL_GRASS = new THREE.Color('#70ad76');
const COL_GRASS_LIGHT = new THREE.Color('#86be82');
const COL_MOSS = new THREE.Color('#5a9465');
const COL_PINE = new THREE.Color('#4c805e');
const COL_ROAD = new THREE.Color('#6a7c87');
const COL_SIDEWALK = new THREE.Color('#dfd8c2');
const COL_STONE_PATH = new THREE.Color('#d2c9b3');
const COL_SAND = new THREE.Color('#e9dec0');
const COL_BASALT = new THREE.Color('#6f7787');
const COL_SNOW = new THREE.Color('#f4f5ef');
const COL_CANAL_BED = new THREE.Color('#568582');

const DIR_YOKOCHO = latLonToDir(0, 0);
const DIR_SHRINE = latLonToDir(10, 92);
const DIR_SAKURA = latLonToDir(0, 180);
const DIR_ONSEN = latLonToDir(58, 16);

const _tmpDelta = new THREE.Vector3();
const _tmpPush = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Computes world tangent X/Z axes matching alignObjectOnPlanet(obj, dir, r, yawRad). */
export function getPlanetTangentAxes(
  dir: THREE.Vector3,
  yawRad = 0,
): { axisX: THREE.Vector3; axisZ: THREE.Vector3 } {
  const up = dir.clone().normalize();
  const north = new THREE.Vector3(0, 1, 0);
  const basis = buildSurfaceBasis(
    up,
    Math.abs(up.dot(north)) > 0.96 ? new THREE.Vector3(0, 0, 1) : north,
  );
  _tmpQuat.copy(basis.quaternion);
  if (yawRad !== 0) {
    const yawQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    _tmpQuat.multiply(yawQ);
  }
  const axisX = new THREE.Vector3(1, 0, 0).applyQuaternion(_tmpQuat).normalize();
  const axisZ = new THREE.Vector3(0, 0, 1).applyQuaternion(_tmpQuat).normalize();
  return { axisX, axisZ };
}

/**
 * Pure deterministic planet terrain sampler shared by mesh builder, prop placer, and player physics.
 */
export function sampleTerrain(dirInput: THREE.Vector3): TerrainSample {
  const dir = dirInput.clone().normalize();
  const lat = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
  const lon = Math.atan2(dir.x, dir.z);
  const latDeg = THREE.MathUtils.radToDeg(lat);
  const lonDeg = THREE.MathUtils.radToDeg(lon);

  let radius = PLANET_RADIUS;
  let isRoad = false;
  let isSnow = false;
  const color = COL_GRASS.clone();

  const wave =
    Math.sin(dir.x * 5.2 + dir.z * 3.1) * 0.28 +
    Math.cos(dir.y * 6.0 - dir.z * 4.5) * 0.22;
  radius += wave * 0.6;
  if (wave > 0.1) color.lerp(COL_GRASS_LIGHT, 0.55);

  const dYokocho = Math.acos(THREE.MathUtils.clamp(dir.dot(DIR_YOKOCHO), -1, 1));
  const dShrine = Math.acos(THREE.MathUtils.clamp(dir.dot(DIR_SHRINE), -1, 1));
  const dSakura = Math.acos(THREE.MathUtils.clamp(dir.dot(DIR_SAKURA), -1, 1));

  let district: DistrictId = 'sakura-canal';
  if (latDeg > 48) {
    district = 'fuji-onsen';
  } else {
    const minD = Math.min(dYokocho, dShrine, dSakura);
    if (minD === dYokocho) district = 'neon-yokocho';
    else if (minD === dShrine) district = 'torii-shrine';
    else district = 'sakura-canal';
  }

  // 1. Southern / West coastal bays
  const seaMask = smoothstep(-24, -46, latDeg + Math.sin(lon * 3.0) * 6.5);
  if (seaMask > 0.01) {
    radius = THREE.MathUtils.lerp(radius, WATER_RADIUS - 1.25, seaMask);
    if (seaMask < 0.45) {
      color.lerp(COL_SAND, smoothstep(0.05, 0.38, seaMask));
    } else {
      color.copy(COL_CANAL_BED);
    }
  }

  // Equator Enoden railway berm around lat -17.5°
  const railDist = Math.abs(latDeg + 17.5);
  if (railDist < 4.5 && seaMask < 0.55) {
    const tRail = 1 - smoothstep(1.6, 4.5, railDist);
    radius = THREE.MathUtils.lerp(radius, PLANET_RADIUS + 0.18, tRail);
    if (railDist < 2.3) {
      color.lerp(COL_STONE_PATH, 0.72);
    }
  }

  // 2. Neon Yokocho (+Z)
  if (dYokocho < 0.72) {
    const plazaWeight = 1 - smoothstep(0.44, 0.72, dYokocho);
    radius = THREE.MathUtils.lerp(radius, PLANET_RADIUS + 0.06, plazaWeight);

    const onMainStreet = Math.abs(lonDeg) < 7.5 && latDeg > -14 && latDeg < 26;
    const onCrossStreet = Math.abs(latDeg - 4) < 5.5 && Math.abs(lonDeg) < 30;
    if (onMainStreet || onCrossStreet) {
      color.copy(COL_ROAD);
      isRoad = true;
    } else if (plazaWeight > 0.45) {
      color.lerp(COL_SIDEWALK, 0.85);
    }
  }

  // 3. Torii Shrine & Bamboo Mountain (+X)
  if (dShrine < 0.74) {
    const hillFactor = 1 - smoothstep(0.18, 0.74, dShrine);
    const hillRise = hillFactor * 2.9;
    radius += hillRise;
    color.lerp(COL_MOSS, hillFactor * 0.7);

    const pathLat = (lonDeg - 54) * 0.25 - 1;
    if (lonDeg > 48 && lonDeg < 98 && Math.abs(latDeg - pathLat) < 4.2) {
      color.lerp(COL_STONE_PATH, 0.9);
      isRoad = true;
    }
  }

  // 4. Sakura Canal & Tea Garden (-Z)
  const lonDiff180 = Math.abs(Math.abs(lonDeg) - 180);
  if (dSakura < 0.78) {
    const canalCurveLon = Math.sin(latDeg * 0.11) * 5.0;
    const canalDist = Math.abs(
      (lonDeg >= 0 ? 180 - lonDeg : -180 - lonDeg) - canalCurveLon,
    );
    if (latDeg > -28 && latDeg < 34 && canalDist < 8.8) {
      const trench = 1 - smoothstep(3.2, 8.8, canalDist);
      radius = THREE.MathUtils.lerp(radius, WATER_RADIUS - 0.85, trench);
      color.lerp(COL_CANAL_BED, trench);
    } else if (lonDiff180 < 32 && latDeg > -12 && latDeg < 28) {
      color.lerp(COL_GRASS_LIGHT, 0.45);
    }
  }

  // 5. Mt. Fuji Onsen Peak (+Y North Pole)
  if (latDeg > 42) {
    const slope = smoothstep(42, 86, latDeg);
    let coneHeight = Math.pow(slope, 1.35) * 7.2;
    if (latDeg > 84) {
      const crater = smoothstep(84, 90, latDeg);
      coneHeight -= crater * 0.75;
    }
    radius += coneHeight;

    if (latDeg > 71 + Math.sin(lon * 5) * 2.5) {
      color.copy(COL_SNOW);
      isSnow = true;
    } else if (latDeg > 58) {
      color.lerp(COL_BASALT, smoothstep(57, 66, latDeg));
    } else {
      color.lerp(COL_PINE, smoothstep(44, 56, latDeg) * 0.85);
    }
  }

  // Onsen stone terrace ledge on Fuji's shoulder
  const dOnsen = Math.acos(THREE.MathUtils.clamp(dir.dot(DIR_ONSEN), -1, 1));
  if (dOnsen < 0.24) {
    const tOnsen = 1 - smoothstep(0.11, 0.24, dOnsen);
    radius = THREE.MathUtils.lerp(radius, PLANET_RADIUS + 2.35, tOnsen);
    color.lerp(COL_STONE_PATH, tOnsen * 0.85);
  }

  const isWater = radius < WATER_RADIUS - 0.05;
  return {
    radius,
    district,
    isWater,
    isRoad,
    isSnow,
    color,
  };
}

export class PlanetTerrain {
  readonly root = new THREE.Group();
  readonly terrainMesh: THREE.Mesh;
  readonly waterMesh: THREE.Mesh;
  readonly platforms: PlatformCollider[] = [];
  readonly dynamicPlatforms: PlatformCollider[] = [];
  readonly solids: SolidCollider[] = [];
  readonly boxes: BoxCollider[] = [];
  readonly sitSpots: SitSpot[] = [];
  readonly disabledDestructibles = new Set<string>();

  private readonly waterMaterial: THREE.MeshToonMaterial;
  private readonly waterBasePositions: Float32Array;
  private time = 0;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.IcosahedronGeometry(1, 6);
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    const v = new THREE.Vector3();

    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).normalize();
      const sample = sampleTerrain(v);
      posAttr.setXYZ(i, v.x * sample.radius, v.y * sample.radius, v.z * sample.radius);
      colors[i * 3] = sample.color.r;
      colors[i * 3 + 1] = sample.color.g;
      colors[i * 3 + 2] = sample.color.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrainMat = createToonMaterial('#ffffff', { vertexColors: true });
    this.terrainMesh = new THREE.Mesh(geo, terrainMat);
    this.terrainMesh.receiveShadow = true;
    this.root.add(this.terrainMesh);

    const waterGeo = new THREE.IcosahedronGeometry(WATER_RADIUS, 5);
    this.waterBasePositions = new Float32Array(
      (waterGeo.attributes.position as THREE.BufferAttribute).array,
    );
    this.waterMaterial = createToonMaterial('#5ec4c8', {
      transparent: true,
      opacity: 0.9,
    });
    this.waterMesh = new THREE.Mesh(waterGeo, this.waterMaterial);
    this.waterMesh.receiveShadow = true;
    this.root.add(this.waterMesh);

    scene.add(this.root);
  }

  addBoxSolid(
    dir: THREE.Vector3,
    yawRad: number,
    width: number,
    depth: number,
    baseRadius: number,
    height: number,
    destructibleId?: string,
  ): void {
    const { axisX, axisZ } = getPlanetTangentAxes(dir, yawRad);
    this.boxes.push({
      dir: dir.clone().normalize(),
      axisX,
      axisZ,
      halfW: width * 0.5,
      halfD: depth * 0.5,
      baseRadius,
      topRadius: baseRadius + height,
      destructibleId,
    });
  }

  addBoxPlatform(
    id: string,
    dir: THREE.Vector3,
    yawRad: number,
    width: number,
    depth: number,
    surfaceRadius: number,
    destructibleId?: string,
  ): void {
    const { axisX, axisZ } = getPlanetTangentAxes(dir, yawRad);
    this.platforms.push({
      id,
      dir: dir.clone().normalize(),
      surfaceRadius,
      diskRadius: Math.hypot(width * 0.5, depth * 0.5) + 0.35,
      box: {
        axisX,
        axisZ,
        halfW: width * 0.5 + 0.15,
        halfD: depth * 0.5 + 0.15,
      },
      destructibleId,
    });
  }

  getGroundHeight(
    dir: THREE.Vector3,
    currentRadius: number,
    radialVelocity: number,
  ): {
    groundRadius: number;
    sample: TerrainSample;
    onBouncyPad: PlatformCollider | null;
    onIce: boolean;
  } {
    const sample = sampleTerrain(dir);
    let groundRadius = Math.max(sample.radius, WATER_RADIUS + 0.04);
    let onBouncyPad: PlatformCollider | null = null;
    let onIce = false;

    const checkPlatform = (p: PlatformCollider): void => {
      if (p.destructibleId && this.disabledDestructibles.has(p.destructibleId)) return;
      const arc = geodesicDistance(dir, p.dir, PLANET_RADIUS);
      if (arc > p.diskRadius) return;

      if (p.box) {
        _tmpDelta.copy(dir).sub(p.dir).multiplyScalar(PLANET_RADIUS);
        const lx = _tmpDelta.dot(p.box.axisX);
        const lz = _tmpDelta.dot(p.box.axisZ);
        if (Math.abs(lx) > p.box.halfW || Math.abs(lz) > p.box.halfD) return;
      }

      const withinSnap =
        currentRadius >= p.surfaceRadius - 0.85 &&
        (radialVelocity <= 0.45 || currentRadius >= p.surfaceRadius - 0.18);
      if (withinSnap && p.surfaceRadius > groundRadius) {
        groundRadius = p.surfaceRadius;
        onBouncyPad = p.isBouncy ? p : null;
        onIce = Boolean(p.isIce);
      }
    };

    for (const p of this.platforms) checkPlatform(p);
    for (const p of this.dynamicPlatforms) checkPlatform(p);

    return { groundRadius, sample, onBouncyPad, onIce };
  }

  /**
   * Solid 3-pass spherical collision against both oriented boxes (buildings, stalls, shrine, crates)
   * and cylinders (trees, torii pillars, poles, rocks, props).
   */
  resolveSolids(
    dir: THREE.Vector3,
    altitudeRadius: number,
    entityRadius = PLAYER_COLLISION_RADIUS,
  ): boolean {
    let hitAny = false;
    const headRadius = altitudeRadius + 1.7;

    for (let pass = 0; pass < 3; pass++) {
      for (const b of this.boxes) {
        if (b.destructibleId && this.disabledDestructibles.has(b.destructibleId)) continue;
        if (altitudeRadius >= b.topRadius - 0.24 || headRadius <= b.baseRadius + 0.05) continue;

        const maxDist = Math.hypot(b.halfW, b.halfD) + entityRadius + 0.6;
        if (geodesicDistance(dir, b.dir, PLANET_RADIUS) > maxDist) continue;

        _tmpDelta.copy(dir).sub(b.dir).multiplyScalar(PLANET_RADIUS);
        const lx = _tmpDelta.dot(b.axisX);
        const lz = _tmpDelta.dot(b.axisZ);
        const limX = b.halfW + entityRadius;
        const limZ = b.halfD + entityRadius;

        if (Math.abs(lx) < limX && Math.abs(lz) < limZ) {
          hitAny = true;
          const penX = limX - Math.abs(lx);
          const penZ = limZ - Math.abs(lz);
          if (penX < penZ) {
            const sign = lx >= 0 ? 1 : -1;
            _tmpPush.copy(b.axisX).multiplyScalar(sign * (penX + 0.008));
          } else {
            const sign = lz >= 0 ? 1 : -1;
            _tmpPush.copy(b.axisZ).multiplyScalar(sign * (penZ + 0.008));
          }
          dir.addScaledVector(_tmpPush, 1 / PLANET_RADIUS).normalize();
        }
      }

      for (const s of this.solids) {
        if (s.destructibleId && this.disabledDestructibles.has(s.destructibleId)) continue;
        if (altitudeRadius >= s.topRadius - 0.24 || headRadius <= s.baseRadius + 0.05) continue;

        const minArc = s.arcRadius + entityRadius;
        const arc = geodesicDistance(dir, s.dir, PLANET_RADIUS);
        if (arc < minArc) {
          hitAny = true;
          _tmpPush.copy(dir).sub(s.dir.clone().multiplyScalar(dir.dot(s.dir)));
          if (_tmpPush.lengthSq() < 1e-6) {
            _tmpPush.set(1, 0, 0).cross(s.dir);
            if (_tmpPush.lengthSq() < 1e-6) _tmpPush.set(0, 0, 1).cross(s.dir);
          }
          _tmpPush.normalize();
          const targetAngle = (minArc + 0.006) / PLANET_RADIUS;
          dir
            .copy(s.dir)
            .multiplyScalar(Math.cos(targetAngle))
            .addScaledVector(_tmpPush, Math.sin(targetAngle))
            .normalize();
        }
      }
    }

    return hitAny;
  }

  findNearestSitSpot(dir: THREE.Vector3, currentRadius: number, maxArc = 3.8): SitSpot | null {
    let best: SitSpot | null = null;
    let bestDist = maxArc;
    for (const spot of this.sitSpots) {
      if (Math.abs(spot.seatTopRadius - currentRadius) > 2.4) continue;
      const d = geodesicDistance(dir, spot.dir, PLANET_RADIUS);
      if (d < bestDist) {
        bestDist = d;
        best = spot;
      }
    }
    return best;
  }

  update(dt: number, waterSparked = false): void {
    this.time += dt;
    const pos = this.waterMesh.geometry.attributes.position as THREE.BufferAttribute;
    const base = this.waterBasePositions;
    for (let i = 0; i < pos.count; i++) {
      const bx = base[i * 3];
      const by = base[i * 3 + 1];
      const bz = base[i * 3 + 2];
      const ripple =
        Math.sin(bx * 0.45 + this.time * 1.9) * 0.045 +
        Math.cos(bz * 0.48 - this.time * 1.6) * 0.045;
      const scale = 1 + ripple / WATER_RADIUS;
      pos.setXYZ(i, bx * scale, by * scale, bz * scale);
    }
    pos.needsUpdate = true;

    // Gentle bobbing & rotation of tourist stamp markers
    for (const spot of this.sitSpots) {
      if (spot.markerGroup) {
        spot.markerGroup.rotation.y += dt * 1.4;
        if (spot.markerMesh) {
          spot.markerMesh.position.y = Math.sin(this.time * 3.0) * 0.14;
        }
      }
    }

    this.waterMaterial.color.set(waterSparked ? '#68d9de' : '#5ec4c8');
  }
}
