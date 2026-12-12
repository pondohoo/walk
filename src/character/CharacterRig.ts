import * as THREE from 'three';
import type { CharacterId, OutfitState } from '../../shared/protocol.ts';
import { createUnlitMaterial } from '../rendering/ToonMaterial.ts';
import { INK_SILHOUETTE_LAYER } from '../rendering/ToonPipeline.ts';
import { anatomyFor, buildHead, type Anatomy } from './geom/Head.ts';
import { buildHair } from './geom/Hair.ts';
import { disposeTree, ellipsoid, limb, mergeStatic, toon } from './geom/Shapes.ts';
import { buildShoe, buildSock } from './geom/Shoes.ts';
import { buildHat, buildPants, buildShirt, type OutfitMounts, type SkirtDeform } from './geom/Wardrobe.ts';

export interface CharacterAnimationState {
  speed: number;
  flying: boolean;
  sitting: boolean;
  grounded: boolean;
  castingTimer: number;
  tiltForward: number;
  tiltSide: number;
  fitting?: boolean;
}

interface Figure {
  root: THREE.Group;
  a: Anatomy;
  hips: THREE.Group;
  spine: THREE.Group;
  headPivot: THREE.Group;
  head: THREE.Group;
  eyes: THREE.Group[];
  hair: THREE.Group;
  backHair: THREE.Group;
  shoulder: [THREE.Group, THREE.Group];
  elbow: [THREE.Group, THREE.Group];
  thigh: [THREE.Group, THREE.Group];
  knee: [THREE.Group, THREE.Group];
  mounts: OutfitMounts;
}

function useSilhouetteInk(o: THREE.Object3D): void {
  if (o instanceof THREE.Mesh && !o.userData.noOutline) o.layers.set(INK_SILHOUETTE_LAYER);
}

const side = (i: number): number => (i === 0 ? -1 : 1);
const damp = (current: number, target: number, k: number): number => current + (target - current) * k;

/**
 * Sculpted procedural Theo & Menthy.
 * Joints: hips → spine → neck/head, shoulders → elbows → hands, thighs → knees → feet.
 * Modular Hat / Shirt / Pants garments are rebuilt into dedicated mounts.
 */
export class CharacterRig {
  readonly root = new THREE.Group();
  readonly bodyGroup = new THREE.Group();

  private character: CharacterId;
  private outfit: OutfitState;
  private fig!: Figure;
  private skirt: SkirtDeform | null = null;

  private readonly emojiSprite: THREE.Sprite;
  private emojiTimer = 0;
  private readonly labelSprite: THREE.Sprite;
  private readonly flightTrailMesh: THREE.Mesh;
  private readonly flightTrailMat: THREE.MeshBasicMaterial;

  private animTime = 0;
  private walkPhase = 0;
  private blinkTimer = 2.5;
  private blinkT = -1;

  constructor(character: CharacterId, initialOutfit: OutfitState, showNameTag = false) {
    this.character = character;
    this.outfit = { ...initialOutfit };
    this.root.add(this.bodyGroup);

    const emojiMat = new THREE.SpriteMaterial({ map: this.makeBubbleTexture('❤️'), transparent: true, depthTest: false });
    this.emojiSprite = new THREE.Sprite(emojiMat);
    this.emojiSprite.position.set(0, 2.56, 0);
    this.emojiSprite.scale.set(0.85, 0.85, 1);
    this.emojiSprite.visible = false;
    this.emojiSprite.userData.noOutline = true;
    this.root.add(this.emojiSprite);

    this.labelSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.makeNameTagTexture(this.displayName()), transparent: true, depthTest: false }),
    );
    this.labelSprite.position.set(0, 2.36, 0);
    this.labelSprite.scale.set(1.2, 0.42, 1);
    this.labelSprite.visible = showNameTag;
    this.labelSprite.userData.noOutline = true;
    this.root.add(this.labelSprite);

    this.flightTrailMat = createUnlitMaterial(this.trailColor(), { transparent: true, opacity: 0, side: THREE.DoubleSide });
    this.flightTrailMesh = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.9, 8, 1, true), this.flightTrailMat);
    this.flightTrailMesh.rotation.x = Math.PI * 0.5;
    this.flightTrailMesh.position.set(0, 1.0, -1.05);
    this.flightTrailMesh.visible = false;
    this.flightTrailMesh.userData.noOutline = true;
    this.root.add(this.flightTrailMesh);

    this.buildFigure();
    this.applyOutfit(this.outfit);
  }

  private displayName(): string {
    return this.character === 'theo' ? 'Theo' : 'Menthy';
  }

  private trailColor(): string {
    return this.character === 'theo' ? '#ffe082' : '#f7b2d9';
  }

  /* -------------------------------------------------------------- building */

  private buildFigure(): void {
    if (this.fig) {
      this.bodyGroup.remove(this.fig.root);
      disposeTree(this.fig.root);
    }
    const a = anatomyFor(this.character);
    const skin = toon(a.skin);
    const root = new THREE.Group();
    root.name = `figure-${this.character}`;

    const hips = new THREE.Group();
    hips.position.y = a.hipY;
    root.add(hips);
    const pelvis = new THREE.Group();
    hips.add(pelvis);

    const spine = new THREE.Group();
    hips.add(spine);
    // Torso + neck skin
    limb(spine, skin, a.torso, a.torsoZ, 28);
    limb(spine, skin, [[a.neckY - 0.06, 0.0], [a.neckY - 0.05, 0.046], [a.neckY + 0.05, 0.044], [a.headPivotY + 0.08, 0.046], [a.headPivotY + 0.1, 0.0]], 0.95, 16);
    const torsoMount = new THREE.Group();
    spine.add(torsoMount);

    // Head
    const headPivot = new THREE.Group();
    headPivot.position.y = a.headPivotY;
    spine.add(headPivot);
    const headParts = buildHead(a);
    headParts.group.position.y = a.headCenter;
    headPivot.add(headParts.group);
    const hair = new THREE.Group();
    hair.name = 'hair';
    headParts.group.add(hair);
    const backHair = new THREE.Group();
    backHair.position.set(0, 0.1, -0.05);
    hair.add(backHair);
    const backInner = new THREE.Group();
    backInner.position.set(0, -0.1, 0.05);
    backHair.add(backInner);
    buildHair(this.character, hair, backInner);

    // Bake the static hair into a handful of meshes; curls above the hat line stay
    // separate so covering hats can hide them.
    mergeStatic(hair, [backHair], m => (m.userData.crown ? 'crown' : 'base'));
    mergeStatic(backInner);
    const hatMount = new THREE.Group();
    hatMount.name = 'hat-mount';
    hatMount.scale.setScalar(this.character === 'theo' ? 1.14 : 1.09);
    hatMount.position.y = 0.016;
    headParts.group.add(hatMount);

    // Arms
    const shoulder: THREE.Group[] = [];
    const elbow: THREE.Group[] = [];
    const upperMount: THREE.Group[] = [];
    const foreMount: THREE.Group[] = [];
    for (let i = 0; i < 2; i++) {
      const s = side(i);
      const sh = new THREE.Group();
      sh.position.set(s * a.shoulderX, a.shoulderY, 0);
      spine.add(sh);
      ellipsoid(sh, skin, [-s * 0.012, -0.004, 0], [a.armR + 0.009, a.armR + 0.01, a.armR + 0.009]);
      limb(sh, skin, [[-a.upperArm - 0.035, 0.0], [-a.upperArm - 0.02, a.armR * 0.7], [-a.upperArm, a.armR * 0.85], [-a.upperArm * 0.5, a.armR * 0.95], [-0.05, a.armR * 1.1], [0.02, a.armR * 1.05], [0.05, 0.0]], 1, 18);
      const um = new THREE.Group();
      sh.add(um);
      const el = new THREE.Group();
      el.position.y = -a.upperArm;
      sh.add(el);
      ellipsoid(el, skin, [0, 0, 0], [a.armR * 0.85, a.armR * 0.85, a.armR * 0.85]);
      limb(el, skin, [[-a.forearm - 0.02, 0.0], [-a.forearm - 0.012, a.armR * 0.62], [-a.forearm + 0.01, a.armR * 0.7], [-a.forearm * 0.5, a.armR * 0.78], [-0.04, a.armR * 0.85], [0.0, a.armR * 0.85], [0.03, a.armR * 0.6], [0.045, 0.0]], 1, 16);
      const fm = new THREE.Group();
      el.add(fm);
      // Flatten the palm and angle the thumb away from the fingers.
      const hand = new THREE.Group();
      hand.position.set(0, -a.forearm - 0.005, 0.004);
      hand.rotation.y = s * -0.52;
      el.add(hand);
      const R = a.armR;
      const palm = limb(hand, skin, [[-R * 2.25, 0.0], [-R * 2.1, R * 0.62], [-R * 1.7, R * 0.95], [-R * 1.05, R * 1.02], [-R * 0.4, R * 0.86], [0.0, R * 0.66], [R * 0.2, 0.0]], 1, 16);
      palm.scale.set(0.72, 1.18, 0.96);
      const thumb = ellipsoid(hand, skin, [-s * R * 0.32, -R * 1.03, R * 0.89], [R * 0.29, R * 0.73, R * 0.33]);
      thumb.rotation.x = -0.42;
      thumb.rotation.z = s * 0.3;
      shoulder.push(sh);
      elbow.push(el);
      upperMount.push(um);
      foreMount.push(fm);
    }

    // Legs
    const thigh: THREE.Group[] = [];
    const knee: THREE.Group[] = [];
    const thighMount: THREE.Group[] = [];
    const shinMount: THREE.Group[] = [];
    const ankleHeight = a.hipY - 0.02 - a.thigh - a.shin;
    for (let i = 0; i < 2; i++) {
      const s = side(i);
      const th = new THREE.Group();
      th.position.set(s * a.hipX, -0.02, 0);
      hips.add(th);
      limb(th, skin, [[-a.thigh - 0.02, 0.0], [-a.thigh, a.legR * 0.8], [-a.thigh * 0.55, a.legR * 0.92], [-0.08, a.legR * 1.08], [0.04, a.legR * 1.1], [0.08, 0.0]], 1, 20);
      const tm = new THREE.Group();
      th.add(tm);
      const kn = new THREE.Group();
      kn.position.y = -a.thigh;
      th.add(kn);
      ellipsoid(kn, skin, [0, 0, 0.005], [a.legR * 0.82, a.legR * 0.85, a.legR * 0.85]);
      limb(kn, skin, [[-a.shin - 0.01, 0.0], [-a.shin, a.legR * 0.6], [-a.shin * 0.8, a.legR * 0.62], [-a.shin * 0.45, a.legR * 0.8], [-0.06, a.legR * 0.8], [0.03, a.legR * 0.7], [0.05, 0.0]], 1, 18);
      const smt = new THREE.Group();
      kn.add(smt);
      if (this.character === 'theo') {
        const sock = new THREE.Group();
        sock.position.y = -a.shin + 0.0;
        kn.add(sock);
        buildSock(sock, a.legR * 0.62);
      }
      const shoe = buildShoe(this.character);
      mergeStatic(shoe);
      shoe.position.y = -a.shin - ankleHeight;
      shoe.rotation.y = s * 0.105;
      kn.add(shoe);
      thigh.push(th);
      knee.push(kn);
      thighMount.push(tm);
      shinMount.push(smt);
    }

    root.traverse(useSilhouetteInk);

    this.fig = {
      root,
      a,
      hips,
      spine,
      headPivot,
      head: headParts.group,
      eyes: headParts.eyes,
      hair,
      backHair,
      shoulder: shoulder as [THREE.Group, THREE.Group],
      elbow: elbow as [THREE.Group, THREE.Group],
      thigh: thigh as [THREE.Group, THREE.Group],
      knee: knee as [THREE.Group, THREE.Group],
      mounts: {
        a,
        torso: torsoMount,
        pelvis,
        upperArm: upperMount as [THREE.Group, THREE.Group],
        forearm: foreMount as [THREE.Group, THREE.Group],
        thigh: thighMount as [THREE.Group, THREE.Group],
        shin: shinMount as [THREE.Group, THREE.Group],
        hat: hatMount,
      },
    };
    this.bodyGroup.add(root);
    this.bodyGroup.scale.setScalar(a.scale);
  }

  setCharacter(character: CharacterId, outfit?: OutfitState): void {
    const changed = character !== this.character;
    this.character = character;
    if (changed) {
      this.flightTrailMat.color.set(this.trailColor());
      const mat = this.labelSprite.material as THREE.SpriteMaterial;
      mat.map?.dispose();
      mat.map = this.makeNameTagTexture(this.displayName());
      mat.needsUpdate = true;
      this.buildFigure();
      this.applyOutfit(outfit ?? this.outfit);
    } else if (outfit) {
      this.applyOutfit(outfit);
    }
  }

  applyOutfit(outfit: OutfitState): void {
    this.outfit = { ...outfit };
    const m = this.fig.mounts;
    const groups = [m.torso, m.pelvis, m.hat, ...m.upperArm, ...m.forearm, ...m.thigh, ...m.shin];
    for (const g of groups) {
      for (const child of [...g.children]) {
        g.remove(child);
        disposeTree(child);
      }
    }
    buildShirt(m, outfit.shirt, outfit.shirtColor);
    const pants = buildPants(m, outfit.pants, outfit.pantsColor, outfit.shirt === 'fitted-top');
    this.skirt = pants.skirt;
    const coversCrown = buildHat(m, outfit.hat, outfit.hatColor).coversCrown;
    // Keep tiny internal seams out of the ink pass at gameplay scale.
    for (const g of groups) g.traverse(useSilhouetteInk);
    // Tuck hair under covering hats.
    for (const o of this.fig.hair.children) {
      if (o.userData.bucket === 'crown') o.visible = !coversCrown;
      if (o.userData.bucket === 'base') o.scale.setScalar(coversCrown ? 0.95 : 1);
    }
  }

  /* ---------------------------------------------------------------- emotes */

  triggerEmote(emoji: string): void {
    const mat = this.emojiSprite.material as THREE.SpriteMaterial;
    mat.map?.dispose();
    mat.map = this.makeBubbleTexture(emoji);
    mat.needsUpdate = true;
    this.emojiSprite.visible = true;
    this.emojiTimer = 2.8;
  }

  private makeBubbleTexture(emoji: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 160;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f8f5ea';
    ctx.strokeStyle = '#1f2a2e';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(80, 72, 54, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(64, 120);
    ctx.lineTo(80, 146);
    ctx.lineTo(96, 120);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.font = '64px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, 80, 74);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private makeNameTagTexture(name: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 84;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f8f5ea';
    ctx.strokeStyle = '#1f2a2e';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(14, 12, 228, 60, 28);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1f2a2e';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 128, 43);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /* ------------------------------------------------------------- animation */

  update(dt: number, anim: CharacterAnimationState): void {
    dt = Math.min(dt, 0.1);
    this.animTime += dt;
    const t = this.animTime;
    const f = this.fig;
    const k = 1 - Math.exp(-dt * 12);
    const kFast = 1 - Math.exp(-dt * 20);

    if (this.emojiTimer > 0) {
      this.emojiTimer -= dt;
      const pop = 0.85 + Math.sin(t * 8) * 0.04;
      this.emojiSprite.scale.set(pop, pop, 1);
      if (this.emojiTimer <= 0) this.emojiSprite.visible = false;
    }

    if (anim.flying && anim.speed > 1.5) {
      this.flightTrailMesh.visible = true;
      this.flightTrailMat.opacity = Math.min(0.55, (anim.speed - 1.5) * 0.07);
      this.flightTrailMesh.scale.set(1, 0.8 + Math.min(1.4, anim.speed * 0.08), 1);
    } else {
      this.flightTrailMesh.visible = false;
    }

    // Targets
    let bodyY = 0;
    let hipsX = 0;
    let hipsZ = 0;
    let spineX = 0;
    let spineY = 0;
    let headX = 0;
    let headY = 0;
    const thighX = [0, 0];
    const thighZ = [0, 0];
    const kneeX = [0.02, 0.02];
    const shX = [0, 0];
    const shZ = [-0.08, 0.08];
    const elX = [-0.14, -0.14];
    const skirtScale = this.skirt && this.outfit.pants === 'maxi-skirt' ? 0.7 : 1;

    if (anim.fitting) {
      shZ[0] = -0.77;
      shZ[1] = 0.77;
      elX[0] = elX[1] = -0.055;
      kneeX[0] = kneeX[1] = 0;
    } else if (anim.sitting) {
      bodyY = -f.a.thigh * (1 - Math.cos(1.45)) * f.a.scale;
      spineX = -0.04;
      thighX[0] = thighX[1] = -1.45;
      thighZ[0] = -0.12;
      thighZ[1] = 0.12;
      kneeX[0] = kneeX[1] = 1.45;
      shX[0] = shX[1] = -0.45;
      shZ[0] = -0.24;
      shZ[1] = 0.24;
      elX[0] = elX[1] = -0.7;
      headY = Math.sin(t * 0.4) * 0.25;
      headX = 0.05 + Math.sin(t * 0.7) * 0.03;
    } else if (anim.flying) {
      const lean = THREE.MathUtils.clamp(anim.speed * 0.075, 0.06, 1.05);
      bodyY = Math.sin(t * 3.2) * 0.07;
      hipsX = lean;
      headX = -lean * 0.65;
      thighX[0] = 0.12 + lean * 0.2 + Math.sin(t * 2.4) * 0.06;
      thighX[1] = 0.3 + lean * 0.2 + Math.sin(t * 2.4 + 1.5) * 0.06;
      kneeX[0] = 0.25 + lean * 0.2;
      kneeX[1] = 0.6 + lean * 0.15;
      thighZ[0] = -0.05;
      thighZ[1] = 0.05;
      if (anim.speed > 5.5) {
        // Superhero: one fist forward, the other along the body.
        shX[1] = -2.95;
        shZ[1] = 0.12;
        elX[1] = -0.05;
        shX[0] = 0.35;
        shZ[0] = -0.2;
        elX[0] = -0.25;
      } else {
        const flap = Math.sin(t * 3.2) * 0.12;
        shX[0] = shX[1] = -0.25;
        shZ[0] = -0.75 - flap;
        shZ[1] = 0.75 + flap;
        elX[0] = elX[1] = -0.35;
      }
    } else if (!anim.grounded) {
      thighX[0] = -0.75;
      kneeX[0] = 1.1;
      thighX[1] = 0.25;
      kneeX[1] = 0.45;
      shX[0] = shX[1] = -0.6;
      shZ[0] = -0.55;
      shZ[1] = 0.55;
      elX[0] = elX[1] = -0.5;
      spineX = 0.08;
      headX = -0.08;
    } else if (anim.speed > 0.25) {
      const run = THREE.MathUtils.smoothstep(anim.speed, 4.8, 7.5);
      this.walkPhase += dt * Math.min(18, 2.6 + anim.speed * 1.75);
      const p = this.walkPhase;
      const amp = Math.min(0.62, 0.2 + anim.speed * 0.075) * skirtScale;
      for (let i = 0; i < 2; i++) {
        const ph = p + (i === 0 ? 0 : Math.PI);
        thighX[i] = Math.sin(ph) * amp - 0.04 * run;
        kneeX[i] = 0.08 + Math.max(0, -Math.cos(ph)) * amp * (1.5 + run * 0.9) + run * 0.12;
        shX[i] = -Math.sin(ph) * amp * (0.85 + run * 0.25);
        elX[i] = -0.25 - run * 0.85 - Math.max(0, -Math.sin(ph)) * 0.25;
        shZ[i] = side(i) * (0.17 + run * 0.06);
      }
      bodyY = Math.abs(Math.cos(p)) * (0.035 + run * 0.03) - 0.01 - run * 0.03;
      spineX = 0.05 + run * 0.12;
      spineY = Math.sin(p) * 0.07;
      hipsZ = Math.sin(p) * 0.03;
      headX = -spineX * 0.5;
      headY = -spineY * 0.7;
    } else {
      const breathe = Math.sin(t * 2.0);
      bodyY = breathe * 0.006;
      spineX = breathe * 0.012;
      headY = Math.sin(t * 0.37) * 0.22 + Math.sin(t * 0.91) * 0.06;
      headX = Math.sin(t * 0.53) * 0.04;
      shZ[0] = -0.195 - breathe * 0.012;
      shZ[1] = 0.195 + breathe * 0.012;
      // Weight shift
      thighZ[0] = -0.02;
      thighZ[1] = 0.03 + Math.sin(t * 0.3) * 0.015;
      kneeX[0] = 0.08;
    }

    if (anim.castingTimer > 0) {
      shX[1] = -2.5;
      shZ[1] = 0.28;
      elX[1] = -0.12;
      headX -= 0.12;
    }

    // Apply
    this.bodyGroup.position.y = damp(this.bodyGroup.position.y, bodyY, kFast);
    f.hips.rotation.x = damp(f.hips.rotation.x, hipsX, k * 0.7);
    f.hips.rotation.z = damp(f.hips.rotation.z, hipsZ, k);
    f.spine.rotation.x = damp(f.spine.rotation.x, spineX, k);
    f.spine.rotation.y = damp(f.spine.rotation.y, spineY, k);
    f.headPivot.rotation.x = damp(f.headPivot.rotation.x, headX, k * 0.6);
    f.headPivot.rotation.y = damp(f.headPivot.rotation.y, headY, k * 0.4);
    const walking = anim.grounded && !anim.flying && !anim.sitting && anim.speed > 0.25;
    const kl = walking ? kFast * 1.4 : k;
    for (let i = 0; i < 2; i++) {
      f.thigh[i].rotation.x = damp(f.thigh[i].rotation.x, thighX[i], Math.min(1, kl));
      f.thigh[i].rotation.z = damp(f.thigh[i].rotation.z, thighZ[i], k);
      f.knee[i].rotation.x = damp(f.knee[i].rotation.x, kneeX[i], Math.min(1, kl));
      f.shoulder[i].rotation.x = damp(f.shoulder[i].rotation.x, shX[i], Math.min(1, kl));
      f.shoulder[i].rotation.z = damp(f.shoulder[i].rotation.z, shZ[i], k);
      f.elbow[i].rotation.x = damp(f.elbow[i].rotation.x, elX[i], k);
    }

    // Blink
    this.blinkTimer -= dt;
    if (!anim.fitting && this.blinkTimer <= 0 && this.blinkT < 0) {
      this.blinkT = 0;
      this.blinkTimer = 2.2 + Math.random() * 3.5;
    }
    let eyeScale = 1;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const b = this.blinkT / 0.14;
      eyeScale = b < 1 ? Math.max(0.08, Math.abs(1 - 2 * b)) : 1;
      if (b >= 1) this.blinkT = -1;
    }
    for (const e of f.eyes) e.scale.y = eyeScale;

    // Hair motion
    if (this.character === 'menthy') {
      const flow = (anim.flying ? 0.12 + Math.min(0.5, anim.speed * 0.045) : 0.02 + Math.min(0.28, anim.speed * 0.035)) + Math.sin(t * 3.1) * 0.02;
      f.backHair.rotation.x = damp(f.backHair.rotation.x, flow, k * 0.6);
    } else {
      const bounce = walking ? Math.abs(Math.cos(this.walkPhase)) * 0.025 : 0;
      f.hair.scale.y = damp(f.hair.scale.y, 1 - bounce, kFast);
    }

    this.deformSkirt();
  }

  /** Skin each side of the skirt to the corresponding leg. Blend from the
   * waist into the thighs, then wrap the lower panel around both knees. */
  private deformSkirt(): void {
    const sk = this.skirt;
    if (!sk) return;
    const { a, thigh, knee } = this.fig;
    const pos = sk.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const p = sk.base;
    const angles = thigh.map(t => t.rotation.x);
    const bends = knee.map(k => k.rotation.x);
    for (let i = 0; i < pos.count; i++) {
      const x = p[3 * i];
      const y = p[3 * i + 1] - sk.pivotY;
      const z = p[3 * i + 2];
      if (y >= 0) continue;
      const mix = THREE.MathUtils.smoothstep(x, -a.hipX, a.hipX);
      const hip = THREE.MathUtils.lerp(angles[0], angles[1], mix);
      const bend = THREE.MathUtils.lerp(bends[0], bends[1], mix);
      const spread = THREE.MathUtils.lerp(thigh[0].rotation.z, thigh[1].rotation.z, mix);
      const fall = THREE.MathUtils.smoothstep(-y, 0, 0.09);
      const upper = Math.max(y, -a.thigh);
      const lower = y - upper;
      const turn = THREE.MathUtils.smoothstep(-y, a.thigh - 0.14, a.thigh + 0.14);
      const normal = hip * fall + bend * turn;
      const cy = upper * Math.cos(hip * fall) + lower * Math.cos(hip + bend);
      const cz = upper * Math.sin(hip * fall) + lower * Math.sin(hip + bend);
      // Broaden the cloth where the two legs pull in opposite directions.
      const depth = z * (1 + Math.abs(angles[0] - angles[1]) * fall * 0.28);
      pos.setXYZ(i, x - upper * Math.sin(spread), sk.pivotY + cy - depth * Math.sin(normal), cz + depth * Math.cos(normal));
    }
    pos.needsUpdate = true;
    sk.mesh.geometry.computeVertexNormals();
    sk.mesh.geometry.computeBoundingSphere();
  }
}
