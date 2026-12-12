import * as THREE from 'three';
import type { SkyMode } from '../../shared/protocol.ts';
import { createToonMaterial } from './ToonMaterial.ts';

interface SkyPalette {
  zenith: THREE.Color;
  horizon: THREE.Color;
  sunColor: THREE.Color;
  sunLightColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  cloudColor: THREE.Color;
  inkColor: THREE.Color;
  starOpacity: number;
  rainOpacity: number;
  snowOpacity: number;
  sunDir: THREE.Vector3;
}

const PALETTES: Record<SkyMode, SkyPalette> = {
  'golden-afternoon': {
    zenith: new THREE.Color('#70bebe'),
    horizon: new THREE.Color('#9cd7cf'),
    sunColor: new THREE.Color('#ffe89a'),
    sunLightColor: new THREE.Color('#fff5dd'),
    sunIntensity: 1.45,
    hemiSky: new THREE.Color('#bce9ea'),
    hemiGround: new THREE.Color('#829c7a'),
    hemiIntensity: 1.15,
    cloudColor: new THREE.Color('#c7efe7'),
    inkColor: new THREE.Color('#1f2a2e'),
    starOpacity: 0.0,
    rainOpacity: 0.0,
    snowOpacity: 0.0,
    sunDir: new THREE.Vector3(0.62, 0.72, 0.45).normalize(),
  },
  'spring-noon': {
    zenith: new THREE.Color('#78c7eb'),
    horizon: new THREE.Color('#ccecf7'),
    sunColor: new THREE.Color('#fff8cf'),
    sunLightColor: new THREE.Color('#ffffff'),
    sunIntensity: 1.55,
    hemiSky: new THREE.Color('#dff5ff'),
    hemiGround: new THREE.Color('#8cb57d'),
    hemiIntensity: 1.25,
    cloudColor: new THREE.Color('#f7faf7'),
    inkColor: new THREE.Color('#1d2a30'),
    starOpacity: 0.0,
    rainOpacity: 0.0,
    snowOpacity: 0.0,
    sunDir: new THREE.Vector3(0.35, 0.9, 0.35).normalize(),
  },
  'neon-night': {
    zenith: new THREE.Color('#181f3d'),
    horizon: new THREE.Color('#2d3968'),
    sunColor: new THREE.Color('#dce9ff'),
    sunLightColor: new THREE.Color('#8ea9ff'),
    sunIntensity: 0.85,
    hemiSky: new THREE.Color('#475c96'),
    hemiGround: new THREE.Color('#23253e'),
    hemiIntensity: 0.85,
    cloudColor: new THREE.Color('#3b4978'),
    inkColor: new THREE.Color('#0f1324'),
    starOpacity: 0.95,
    rainOpacity: 0.55,
    snowOpacity: 0.0,
    sunDir: new THREE.Vector3(-0.5, 0.78, -0.4).normalize(),
  },
  'snowy-twilight': {
    zenith: new THREE.Color('#5f5e94'),
    horizon: new THREE.Color('#e29f9d'),
    sunColor: new THREE.Color('#ffcbd4'),
    sunLightColor: new THREE.Color('#ffd3d6'),
    sunIntensity: 1.15,
    hemiSky: new THREE.Color('#c2a5d9'),
    hemiGround: new THREE.Color('#72708f'),
    hemiIntensity: 1.05,
    cloudColor: new THREE.Color('#ecd8e2'),
    inkColor: new THREE.Color('#262035'),
    starOpacity: 0.45,
    rainOpacity: 0.0,
    snowOpacity: 0.85,
    sunDir: new THREE.Vector3(-0.68, 0.42, 0.58).normalize(),
  },
};

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uStarOpacity;
  uniform float uAurora;
  uniform float uTime;

  varying vec3 vWorldDir;

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
    // Crisp stepped-smooth atmospheric gradient
    float band = smoothstep(0.18, 0.82, h);
    vec3 sky = mix(uHorizon, uZenith, band);

    // Subtle graphic sky speck rings / clouds like Messenger
    float sunDot = dot(dir, normalize(uSunDir));
    float sunDisc = smoothstep(0.992, 0.995, sunDot);
    float sunHalo = smoothstep(0.95, 0.993, sunDot) * 0.25;
    sky = mix(sky, uSunColor, clamp(sunDisc + sunHalo, 0.0, 1.0));

    // Twinkling stars
    if (uStarOpacity > 0.01) {
      vec3 cell = floor(dir * 75.0);
      float r = hash(cell);
      if (r > 0.986) {
        float twinkle = 0.65 + 0.35 * sin(uTime * 2.5 + r * 80.0);
        sky += vec3(0.95, 0.98, 1.0) * uStarOpacity * twinkle;
      }
    }

    // Aurora ribbon combo effect
    if (uAurora > 0.01) {
      float wave = sin(dir.x * 5.5 + uTime * 0.9) * 0.14 + cos(dir.z * 4.0 - uTime * 0.7) * 0.12;
      float ribbon = exp(-abs(dir.y - (0.35 + wave)) * 11.0);
      vec3 auroraCol = mix(vec3(0.42, 0.96, 0.82), vec3(0.84, 0.58, 0.98), 0.5 + 0.5 * sin(dir.x * 3.0 + uTime));
      sky += auroraCol * ribbon * uAurora * 0.75;
    }

    gl_FragColor = vec4(sky, 1.0);
    #include <colorspace_fragment>
  }
`;

interface OrbitingCloud {
  pivot: THREE.Group;
  speed: number;
  bobPhase: number;
  baseRadius: number;
}

interface RainDrop {
  dir: THREE.Vector3;
  r: number;
  speed: number;
  len: number;
}

interface SnowFlake {
  dir: THREE.Vector3;
  tangent: THREE.Vector3;
  r: number;
  speed: number;
  phase: number;
}

const PRECIP_MIN_R = 31.6;
const PRECIP_MAX_R = 56.0;

function randomUnitDir(): THREE.Vector3 {
  // Uniform distribution on sphere
  const u = Math.random() * 2 - 1;
  const theta = Math.random() * Math.PI * 2;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  return new THREE.Vector3(s * Math.cos(theta), u, s * Math.sin(theta));
}

export class SkyDome {
  readonly root = new THREE.Group();
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly currentInkColor = new THREE.Color('#1f2a2e');

  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly cloudMaterial: THREE.MeshToonMaterial;
  private readonly clouds: OrbitingCloud[] = [];
  private readonly birds: { pivot: THREE.Group; speed: number; wingL: THREE.Mesh; wingR: THREE.Mesh; phase: number }[] = [];
  private readonly rainPoints: THREE.LineSegments;
  private readonly rainMat: THREE.LineBasicMaterial;
  private readonly rainDrops: RainDrop[] = [];
  private readonly snowPoints: THREE.Points;
  private readonly snowMat: THREE.PointsMaterial;
  private readonly snowFlakes: SnowFlake[] = [];

  private targetMode: SkyMode = 'golden-afternoon';
  private blendT = 1;
  private auroraStrength = 0;
  private lightningFlash = 0;
  private time = 0;

  private readonly fromPalette = { ...PALETTES['golden-afternoon'] };

  constructor(scene: THREE.Scene) {
    // 1. Sky Sphere (noOutline)
    this.skyMaterial = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: PALETTES['golden-afternoon'].zenith.clone() },
        uHorizon: { value: PALETTES['golden-afternoon'].horizon.clone() },
        uSunColor: { value: PALETTES['golden-afternoon'].sunColor.clone() },
        uSunDir: { value: PALETTES['golden-afternoon'].sunDir.clone() },
        uStarOpacity: { value: 0 },
        uAurora: { value: 0 },
        uTime: { value: 0 },
      },
    });
    const skySphere = new THREE.Mesh(new THREE.SphereGeometry(230, 32, 24), this.skyMaterial);
    skySphere.userData.noOutline = true;
    skySphere.frustumCulled = false;
    this.root.add(skySphere);

    // 2. Crisp Toon Lighting
    this.hemiLight = new THREE.HemisphereLight(
      PALETTES['golden-afternoon'].hemiSky,
      PALETTES['golden-afternoon'].hemiGround,
      PALETTES['golden-afternoon'].hemiIntensity,
    );
    this.root.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(
      PALETTES['golden-afternoon'].sunLightColor,
      PALETTES['golden-afternoon'].sunIntensity,
    );
    this.sunLight.position.copy(PALETTES['golden-afternoon'].sunDir).multiplyScalar(95);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 180;
    this.sunLight.shadow.camera.left = -48;
    this.sunLight.shadow.camera.right = 48;
    this.sunLight.shadow.camera.top = 48;
    this.sunLight.shadow.camera.bottom = -48;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.09;
    this.root.add(this.sunLight);

    // 3. Outlined Orbiting Stylized Clouds (note: NO userData.noOutline so they get crisp ink edges!)
    this.cloudMaterial = createToonMaterial(PALETTES['golden-afternoon'].cloudColor, {
      emissive: PALETTES['golden-afternoon'].cloudColor,
      emissiveIntensity: 0.42,
    });
    const puffGeo = new THREE.IcosahedronGeometry(1, 1);

    for (let i = 0; i < 22; i++) {
      const pivot = new THREE.Group();
      const cloudGroup = new THREE.Group();
      const baseRadius = 52 + (i % 5) * 3.2;

      const puffCount = 3 + (i % 3);
      for (let p = 0; p < puffCount; p++) {
        const puff = new THREE.Mesh(puffGeo, this.cloudMaterial);
        const sx = 3.1 - p * 0.35;
        const sy = 0.58 + (p === 0 ? 0.2 : 0);
        const sz = 2.0 - p * 0.2;
        puff.scale.set(sx, sy, sz);
        puff.position.set((p - (puffCount - 1) * 0.5) * 2.2, (p % 2) * 0.2, (p % 3 - 1) * 0.55);
        cloudGroup.add(puff);
      }

      const lat = ((i * 37) % 130) - 65;
      const lon = (i * 53) % 360;
      const dir = new THREE.Vector3(
        Math.cos(THREE.MathUtils.degToRad(lat)) * Math.sin(THREE.MathUtils.degToRad(lon)),
        Math.sin(THREE.MathUtils.degToRad(lat)),
        Math.cos(THREE.MathUtils.degToRad(lat)) * Math.cos(THREE.MathUtils.degToRad(lon)),
      ).normalize();

      cloudGroup.position.copy(dir).multiplyScalar(baseRadius);
      cloudGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

      pivot.rotation.y = (i * 0.41) % (Math.PI * 2);
      pivot.add(cloudGroup);
      this.root.add(pivot);

      this.clouds.push({
        pivot,
        speed: 0.014 + (i % 4) * 0.004,
        bobPhase: i * 1.1,
        baseRadius,
      });
    }

    // 4. Tiny Soaring Origami Birds orbiting high (with crisp ink outline!)
    const birdMat = createToonMaterial('#f7f4e9');
    const wingGeo = new THREE.BoxGeometry(0.45, 0.04, 0.22);
    const bodyGeo = new THREE.ConeGeometry(0.12, 0.42, 4);
    bodyGeo.rotateX(Math.PI * 0.5);
    for (let i = 0; i < 7; i++) {
      const pivot = new THREE.Group();
      const bird = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, birdMat);
      const wingL = new THREE.Mesh(wingGeo, birdMat);
      wingL.position.x = -0.22;
      const wingR = new THREE.Mesh(wingGeo, birdMat);
      wingR.position.x = 0.22;
      bird.add(body, wingL, wingR);

      const alt = 40 + (i % 3) * 3.5;
      bird.position.set(0, 0, alt);
      pivot.rotation.set(((i % 3) - 1) * 0.55, (i * 1.2) % (Math.PI * 2), (i % 2) * 0.35);
      pivot.add(bird);
      this.root.add(pivot);
      this.birds.push({
        pivot,
        speed: 0.14 + (i % 3) * 0.03,
        wingL,
        wingR,
        phase: i * 0.9,
      });
    }

    // 5. Stylized Spherical Radial Rain Streaks (neon-night) — always falls straight down toward planet center!
    const rainCount = 460;
    const rainPositions = new Float32Array(rainCount * 6);
    for (let i = 0; i < rainCount; i++) {
      const dir = randomUnitDir();
      const r = PRECIP_MIN_R + Math.random() * (PRECIP_MAX_R - PRECIP_MIN_R);
      const speed = 22 + Math.random() * 12;
      const len = 1.45 + Math.random() * 0.85;
      this.rainDrops.push({ dir, r, speed, len });
      rainPositions.set(
        [
          dir.x * r,
          dir.y * r,
          dir.z * r,
          dir.x * (r - len),
          dir.y * (r - len),
          dir.z * (r - len),
        ],
        i * 6,
      );
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: '#a7cbff',
      transparent: true,
      opacity: 0,
    });
    this.rainPoints = new THREE.LineSegments(rainGeo, this.rainMat);
    this.rainPoints.userData.noOutline = true;
    this.rainPoints.frustumCulled = false;
    this.root.add(this.rainPoints);

    // 6. Stylized Spherical Radial Snow Flakes (snowy-twilight)
    const snowCount = 420;
    const snowPositions = new Float32Array(snowCount * 3);
    for (let i = 0; i < snowCount; i++) {
      const dir = randomUnitDir();
      const fallback = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      const tangent = new THREE.Vector3().crossVectors(dir, fallback).normalize();
      const r = PRECIP_MIN_R + Math.random() * (PRECIP_MAX_R - PRECIP_MIN_R);
      this.snowFlakes.push({
        dir,
        tangent,
        r,
        speed: 2.6 + Math.random() * 2.2,
        phase: Math.random() * Math.PI * 2,
      });
      snowPositions.set([dir.x * r, dir.y * r, dir.z * r], i * 3);
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
    this.snowMat = new THREE.PointsMaterial({
      color: '#fff6fb',
      size: 0.45,
      transparent: true,
      opacity: 0,
    });
    this.snowPoints = new THREE.Points(snowGeo, this.snowMat);
    this.snowPoints.userData.noOutline = true;
    this.snowPoints.frustumCulled = false;
    this.root.add(this.snowPoints);

    scene.add(this.root);
  }

  getSkyMode(): SkyMode {
    return this.targetMode;
  }

  setSkyMode(mode: SkyMode, immediate = false): void {
    if (mode === this.targetMode && !immediate) return;
    const cur = this.getInterpolatedPalette();
    this.fromPalette.zenith.copy(cur.zenith);
    this.fromPalette.horizon.copy(cur.horizon);
    this.fromPalette.sunColor.copy(cur.sunColor);
    this.fromPalette.sunLightColor.copy(cur.sunLightColor);
    this.fromPalette.sunIntensity = cur.sunIntensity;
    this.fromPalette.hemiSky.copy(cur.hemiSky);
    this.fromPalette.hemiGround.copy(cur.hemiGround);
    this.fromPalette.hemiIntensity = cur.hemiIntensity;
    this.fromPalette.cloudColor.copy(cur.cloudColor);
    this.fromPalette.inkColor.copy(cur.inkColor);
    this.fromPalette.starOpacity = cur.starOpacity;
    this.fromPalette.rainOpacity = cur.rainOpacity;
    this.fromPalette.snowOpacity = cur.snowOpacity;
    this.fromPalette.sunDir.copy(cur.sunDir);

    this.targetMode = mode;
    this.blendT = immediate ? 1 : 0;
  }

  triggerAurora(): void {
    this.auroraStrength = 1;
  }

  triggerLightningFlash(strength = 1): void {
    this.lightningFlash = Math.min(1.4, Math.max(this.lightningFlash, strength));
  }

  private getInterpolatedPalette(): SkyPalette {
    const to = PALETTES[this.targetMode];
    const t = THREE.MathUtils.smoothstep(this.blendT, 0, 1);
    return {
      zenith: this.fromPalette.zenith.clone().lerp(to.zenith, t),
      horizon: this.fromPalette.horizon.clone().lerp(to.horizon, t),
      sunColor: this.fromPalette.sunColor.clone().lerp(to.sunColor, t),
      sunLightColor: this.fromPalette.sunLightColor.clone().lerp(to.sunLightColor, t),
      sunIntensity: THREE.MathUtils.lerp(this.fromPalette.sunIntensity, to.sunIntensity, t),
      hemiSky: this.fromPalette.hemiSky.clone().lerp(to.hemiSky, t),
      hemiGround: this.fromPalette.hemiGround.clone().lerp(to.hemiGround, t),
      hemiIntensity: THREE.MathUtils.lerp(this.fromPalette.hemiIntensity, to.hemiIntensity, t),
      cloudColor: this.fromPalette.cloudColor.clone().lerp(to.cloudColor, t),
      inkColor: this.fromPalette.inkColor.clone().lerp(to.inkColor, t),
      starOpacity: THREE.MathUtils.lerp(this.fromPalette.starOpacity, to.starOpacity, t),
      rainOpacity: THREE.MathUtils.lerp(this.fromPalette.rainOpacity, to.rainOpacity, t),
      snowOpacity: THREE.MathUtils.lerp(this.fromPalette.snowOpacity, to.snowOpacity, t),
      sunDir: this.fromPalette.sunDir.clone().lerp(to.sunDir, t).normalize(),
    };
  }

  update(dt: number, windBoost = 0): void {
    this.time += dt;
    this.skyMaterial.uniforms.uTime.value = this.time;

    if (this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + dt * 2.4);
    }
    if (this.auroraStrength > 0) {
      this.auroraStrength = Math.max(0, this.auroraStrength - dt * 0.08);
    }
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - dt * 4.2);
    }

    const p = this.getInterpolatedPalette();
    (this.skyMaterial.uniforms.uZenith.value as THREE.Color).copy(p.zenith);
    (this.skyMaterial.uniforms.uHorizon.value as THREE.Color).copy(p.horizon);
    (this.skyMaterial.uniforms.uSunColor.value as THREE.Color).copy(p.sunColor);
    (this.skyMaterial.uniforms.uSunDir.value as THREE.Vector3).copy(p.sunDir);
    this.skyMaterial.uniforms.uStarOpacity.value = p.starOpacity;
    this.skyMaterial.uniforms.uAurora.value = this.auroraStrength;

    this.sunLight.color.copy(p.sunLightColor);
    this.sunLight.intensity = p.sunIntensity + this.lightningFlash * 1.15;
    this.sunLight.position.copy(p.sunDir).multiplyScalar(95);

    this.hemiLight.color.copy(p.hemiSky);
    this.hemiLight.groundColor.copy(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity + this.lightningFlash * 0.65;

    this.cloudMaterial.color.copy(p.cloudColor);
    this.cloudMaterial.emissive.copy(p.cloudColor);
    this.currentInkColor.copy(p.inkColor);

    this.rainMat.opacity = p.rainOpacity;
    this.rainPoints.visible = p.rainOpacity > 0.02;
    if (this.rainPoints.visible) {
      const posAttr = this.rainPoints.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < this.rainDrops.length; i++) {
        const drop = this.rainDrops[i];
        drop.r -= drop.speed * dt;
        if (drop.r < PRECIP_MIN_R) {
          drop.dir.copy(randomUnitDir());
          drop.r = PRECIP_MAX_R - Math.random() * 4;
        }
        const topR = drop.r;
        const botR = Math.max(PRECIP_MIN_R - 0.4, drop.r - drop.len);
        const idx = i * 6;
        arr[idx] = drop.dir.x * topR;
        arr[idx + 1] = drop.dir.y * topR;
        arr[idx + 2] = drop.dir.z * topR;
        arr[idx + 3] = drop.dir.x * botR;
        arr[idx + 4] = drop.dir.y * botR;
        arr[idx + 5] = drop.dir.z * botR;
      }
      posAttr.needsUpdate = true;
    }

    this.snowMat.opacity = p.snowOpacity;
    this.snowPoints.visible = p.snowOpacity > 0.02;
    if (this.snowPoints.visible) {
      const posAttr = this.snowPoints.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < this.snowFlakes.length; i++) {
        const flake = this.snowFlakes[i];
        flake.r -= flake.speed * dt;
        if (flake.r < PRECIP_MIN_R) {
          flake.dir.copy(randomUnitDir());
          flake.r = PRECIP_MAX_R - Math.random() * 5;
        }
        const flutter = Math.sin(this.time * 2.1 + flake.phase) * 0.55;
        const idx = i * 3;
        arr[idx] = flake.dir.x * flake.r + flake.tangent.x * flutter;
        arr[idx + 1] = flake.dir.y * flake.r + flake.tangent.y * flutter;
        arr[idx + 2] = flake.dir.z * flake.r + flake.tangent.z * flutter;
      }
      posAttr.needsUpdate = true;
    }

    const cloudSpeedMult = 1 + windBoost * 2.4;
    for (const c of this.clouds) {
      c.pivot.rotation.y += dt * c.speed * cloudSpeedMult;
    }

    for (const b of this.birds) {
      b.pivot.rotation.y += dt * b.speed;
      const flap = Math.sin(this.time * 9.0 + b.phase) * 0.55;
      b.wingL.rotation.z = flap;
      b.wingR.rotation.z = -flap;
    }
  }
}
