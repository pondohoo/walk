import * as THREE from 'three';
import type { DistrictId } from '../../shared/protocol.ts';
import {
  PLANET_RADIUS,
  buildSurfaceBasis,
  latLonToDir,
  parallelTransport,
} from '../math/SphereMath.ts';
import type { PlanetTerrain } from '../world/PlanetTerrain.ts';
import type { WorldReactivity } from '../world/WorldReactivity.ts';
import type { CharacterRig } from './CharacterRig.ts';

export type CameraMode = 'title' | 'play' | 'wardrobe';

export class PlayerController {
  readonly up = new THREE.Vector3(0, 1, 0);
  readonly forward = new THREE.Vector3(0, 0, 1);
  readonly camForward = new THREE.Vector3(0, 0, -1);

  radius = PLANET_RADIUS + 0.1;
  radialVelocity = 0;
  planarSpeed = 0;
  flying = false;
  sitting = false;
  grounded = true;
  castingTimer = 0;
  currentDistrict: DistrictId = 'neon-yokocho';

  private readonly keys = new Set<string>();
  private readonly rig: CharacterRig;
  private readonly terrain: PlanetTerrain;
  private readonly reactivity: WorldReactivity;
  private readonly camera: THREE.PerspectiveCamera;

  private cameraMode: CameraMode = 'title';
  private titleAngle = 0.35;

  private orbitYaw = 0;
  private orbitPitch = 0.34;
  private zoomDistance = 10.2;
  private wardrobeYaw = 0.38;

  private lastSpaceTime = 0;
  private isDragging = false;
  private dragMoved = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private readonly smoothedCamPos = new THREE.Vector3(0, 18, 86);
  private readonly smoothedLookAt = new THREE.Vector3(0, 0, 0);

  onFlightToggled?: (flying: boolean) => void;
  onJump?: () => void;
  onSitToggled?: (sitting: boolean, spotLabel?: string) => void;
  onCanvasClickCast?: () => void;
  onHotkey?: (key: string) => void;

  constructor(
    rig: CharacterRig,
    terrain: PlanetTerrain,
    reactivity: WorldReactivity,
    camera: THREE.PerspectiveCamera,
    canvas: HTMLCanvasElement,
  ) {
    this.rig = rig;
    this.terrain = terrain;
    this.reactivity = reactivity;
    this.camera = camera;

    // Start near Neon Yokocho / Sakura overlook
    const startDir = latLonToDir(-2, 0);
    this.up.copy(startDir);
    const basis = buildSurfaceBasis(this.up, new THREE.Vector3(0, 1, 0));
    this.forward.copy(basis.forward);
    this.camForward.copy(basis.forward);
    this.radius = this.terrain.getGroundHeight(this.up, PLANET_RADIUS + 5, 0).groundRadius;
    this.syncRigTransform();

    this.attachInput(canvas);
  }

  private attachInput(canvas: HTMLCanvasElement): void {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const code = e.code;

      if (code === 'Tab') {
        e.preventDefault();
        this.onHotkey?.('wardrobe');
        return;
      }

      if (this.cameraMode === 'title') return;

      if (code === 'Space' && !e.repeat) {
        e.preventDefault();
        const now = performance.now();
        if (now - this.lastSpaceTime < 290) {
          this.toggleFlight();
          this.lastSpaceTime = 0;
        } else {
          this.lastSpaceTime = now;
          if (!this.flying && this.grounded) {
            this.sitting = false;
            this.radialVelocity = 8.4;
            this.grounded = false;
            this.onJump?.();
          }
        }
      }

      if (!e.repeat) {
        if (code === 'KeyF') this.toggleFlight();
        else if (code === 'KeyG') this.toggleSit();
        else if (code === 'KeyE') this.onCanvasClickCast?.();
        else if (code === 'KeyO') this.onHotkey?.('wardrobe');
        else if (code === 'KeyH') this.onHotkey?.('emote');
        else if (code === 'Digit1') this.onHotkey?.('power:bloom');
        else if (code === 'Digit2') this.onHotkey?.('power:gale');
        else if (code === 'Digit3') this.onHotkey?.('power:spark');
        else if (code === 'Digit4') this.onHotkey?.('power:skyshift');
      }

      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.isDragging = false;
    });

    canvas.addEventListener('pointerdown', (e) => {
      this.isDragging = true;
      this.dragMoved = false;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      if (Math.hypot(dx, dy) > 4) this.dragMoved = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;

      if (this.cameraMode === 'wardrobe') {
        this.wardrobeYaw -= dx * 0.008;
      } else if (this.cameraMode === 'play') {
        this.orbitYaw -= dx * 0.0055;
        this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.0045, 0.06, 1.25);
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (this.isDragging && !this.dragMoved && e.button === 0 && this.cameraMode === 'play') {
        this.onCanvasClickCast?.();
      }
      this.isDragging = false;
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.cameraMode !== 'play') return;
        e.preventDefault();
        this.zoomDistance = THREE.MathUtils.clamp(
          this.zoomDistance + e.deltaY * 0.015,
          4.4,
          52,
        );
      },
      { passive: false },
    );
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    if (mode === 'wardrobe') {
      this.wardrobeYaw = 0.38;
    }
  }

  toggleFlight(force?: boolean): void {
    const next = force ?? !this.flying;
    if (next === this.flying) return;
    this.flying = next;
    if (this.flying) {
      this.sitting = false;
      if (this.grounded) {
        this.radius += 0.9;
        this.radialVelocity = 2.5;
        this.grounded = false;
      }
    }
    this.onFlightToggled?.(this.flying);
  }

  toggleSit(): void {
    this.sitting = !this.sitting;
    let label: string | undefined;
    if (this.sitting && !this.flying) {
      const spot = this.terrain.findNearestSitSpot(this.up);
      if (spot) {
        this.up.copy(spot.dir).normalize();
        this.radius = spot.radius;
        const toTarget = spot.yawDir.clone().sub(this.up.clone().multiplyScalar(spot.yawDir.dot(this.up)));
        if (toTarget.lengthSq() > 1e-4) {
          this.forward.copy(toTarget.normalize());
        }
        label = spot.label;
      }
    }
    this.onSitToggled?.(this.sitting, label);
  }

  teleportToDistrict(district: DistrictId): void {
    const targetDir =
      district === 'neon-yokocho'
        ? latLonToDir(-2, 0)
        : district === 'torii-shrine'
          ? latLonToDir(7, 82)
          : district === 'sakura-canal'
            ? latLonToDir(2, 174)
            : latLonToDir(58, 12);
    const oldUp = this.up.clone();
    this.up.copy(targetDir);
    parallelTransport(oldUp, this.up, this.camForward, this.camForward);
    this.camForward.addScaledVector(this.up, -this.camForward.dot(this.up)).normalize();
    this.forward.copy(this.camForward);
    this.radius = this.terrain.getGroundHeight(this.up, PLANET_RADIUS + 10, 0).groundRadius;
    this.flying = false;
    this.sitting = false;
    this.radialVelocity = 0;
    this.grounded = true;
    this.syncRigTransform();
  }

  getWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    return target.copy(this.up).multiplyScalar(this.radius);
  }

  update(dt: number): void {
    if (this.castingTimer > 0) this.castingTimer = Math.max(0, this.castingTimer - dt);

    if (this.cameraMode === 'play') {
      this.updateMovement(dt);
    }

    this.syncRigTransform();
    this.rig.update(dt, {
      speed: this.planarSpeed,
      flying: this.flying,
      sitting: this.sitting,
      grounded: this.grounded,
      castingTimer: this.castingTimer,
      tiltForward: 0,
      tiltSide: 0,
    });

    this.updateCamera(dt);
  }

  private updateMovement(dt: number): void {
    let moveZ = 0;
    let moveX = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveZ += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveZ -= 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;

    const hasMove = moveZ !== 0 || moveX !== 0;
    if (hasMove && this.sitting) {
      this.sitting = false;
    }

    // Build movement basis around current camera forward projected onto sphere tangent
    const basis = buildSurfaceBasis(this.up, this.camForward);
    const camViewFwd = basis.forward.clone();
    if (Math.abs(this.orbitYaw) > 1e-4) {
      camViewFwd.applyAxisAngle(this.up, this.orbitYaw).normalize();
    }
    const camRight = new THREE.Vector3().crossVectors(camViewFwd, this.up).normalize();

    const moveDir = new THREE.Vector3();
    if (hasMove) {
      moveDir
        .addScaledVector(camViewFwd, moveZ)
        .addScaledVector(camRight, moveX)
        .normalize();
    }

    const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const targetSpeed = !hasMove
      ? 0
      : this.flying
        ? boost
          ? 14.5
          : 9.2
        : boost
          ? 7.5
          : 4.8;

    this.planarSpeed = THREE.MathUtils.lerp(this.planarSpeed, targetSpeed, Math.min(1, dt * 11));

    if (this.planarSpeed > 0.05 && hasMove) {
      const oldUp = this.up.clone();
      const angle = (this.planarSpeed * dt) / Math.max(this.radius, PLANET_RADIUS);
      const axis = new THREE.Vector3().crossVectors(this.up, moveDir).normalize();
      this.up.applyAxisAngle(axis, angle).normalize();

      // Parallel transport camera reference forward and character facing
      parallelTransport(oldUp, this.up, this.camForward, this.camForward);
      this.camForward.addScaledVector(this.up, -this.camForward.dot(this.up)).normalize();

      parallelTransport(oldUp, this.up, moveDir, moveDir);
      moveDir.addScaledVector(this.up, -moveDir.dot(this.up)).normalize();
      this.forward.lerp(moveDir, Math.min(1, dt * 12)).normalize();
    }

    // Resolve building collisions smoothly
    this.terrain.resolveSolids(this.up, this.radius);

    // Vertical / Radial physics
    const groundInfo = this.terrain.getGroundHeight(this.up, this.radius, this.radialVelocity);
    this.currentDistrict = groundInfo.sample.district;

    if (this.flying) {
      let radialClimb = 0;
      if (this.keys.has('Space')) radialClimb += boost ? 11.5 : 8.2;
      if (this.keys.has('KeyC')) radialClimb -= boost ? 11.5 : 8.2;
      const updraft = this.reactivity.getUpdraftLiftAt(this.up);
      if (updraft > 0 && radialClimb >= 0) radialClimb = Math.max(radialClimb, updraft * 0.75);

      this.radialVelocity = THREE.MathUtils.lerp(this.radialVelocity, radialClimb, Math.min(1, dt * 8));
      this.radius += this.radialVelocity * dt;
      this.radius = THREE.MathUtils.clamp(this.radius, groundInfo.groundRadius, PLANET_RADIUS + 28);

      // Gentle auto-land if descending directly into surface with C
      if (this.keys.has('KeyC') && this.radius <= groundInfo.groundRadius + 0.08) {
        this.flying = false;
        this.grounded = true;
        this.radialVelocity = 0;
        this.onFlightToggled?.(false);
      } else {
        this.grounded = false;
      }
    } else {
      const updraft = this.reactivity.getUpdraftLiftAt(this.up);
      if (updraft > 0) {
        this.radialVelocity = Math.max(this.radialVelocity, updraft);
        this.grounded = false;
      }

      this.radialVelocity -= 21.0 * dt;
      this.radius += this.radialVelocity * dt;

      if (this.radius <= groundInfo.groundRadius) {
        this.radius = groundInfo.groundRadius;
        if (groundInfo.onBouncyPad && this.radialVelocity < -2.2) {
          this.radialVelocity = groundInfo.onBouncyPad.bounceSpeed ?? 13.5;
          this.grounded = false;
          this.onJump?.();
        } else {
          this.radialVelocity = 0;
          this.grounded = true;
        }
      } else if (this.radius > groundInfo.groundRadius + 0.12) {
        this.grounded = false;
      }
    }
  }

  private syncRigTransform(): void {
    const basis = buildSurfaceBasis(this.up, this.forward);
    this.rig.root.position.copy(this.up).multiplyScalar(this.radius);
    this.rig.root.quaternion.copy(basis.quaternion);
  }

  private updateCamera(dt: number): void {
    if (this.cameraMode === 'title') {
      this.titleAngle += dt * 0.16;
      const camPos = new THREE.Vector3(
        Math.sin(this.titleAngle) * 86,
        24 + Math.sin(this.titleAngle * 0.7) * 6,
        Math.cos(this.titleAngle) * 86,
      );
      this.camera.position.lerp(camPos, Math.min(1, dt * 4));
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(0, 0, 0);
      return;
    }

    const playerPos = this.getWorldPosition();

    if (this.cameraMode === 'wardrobe') {
      const basis = buildSurfaceBasis(this.up, this.forward);
      const frontDir = basis.forward.clone().applyAxisAngle(this.up, this.wardrobeYaw).normalize();
      const sideRight = new THREE.Vector3().crossVectors(frontDir, this.up).normalize();
      // Place character on left half of screen so right-side Wardrobe drawer never covers them!
      const targetLook = playerPos.clone().addScaledVector(this.up, 1.05).addScaledVector(sideRight, 0.75);
      const targetCam = playerPos
        .clone()
        .addScaledVector(frontDir, 4.35)
        .addScaledVector(this.up, 1.55)
        .addScaledVector(sideRight, 0.75);

      this.smoothedCamPos.lerp(targetCam, Math.min(1, dt * 7));
      this.smoothedLookAt.lerp(targetLook, Math.min(1, dt * 8));
      this.camera.position.copy(this.smoothedCamPos);
      this.camera.up.lerp(this.up, Math.min(1, dt * 8)).normalize();
      this.camera.lookAt(this.smoothedLookAt);
      return;
    }

    // Play camera: Messenger-style curved-horizon 3/4 elevated follow camera
    const basis = buildSurfaceBasis(this.up, this.camForward);
    const viewDir = basis.forward.clone().applyAxisAngle(this.up, this.orbitYaw).normalize();
    const zoom = this.flying ? Math.max(this.zoomDistance, 12.2) : this.zoomDistance;

    const horizDist = Math.cos(this.orbitPitch) * zoom;
    const heightDist = Math.sin(this.orbitPitch) * zoom + 1.9;

    const targetCamPos = playerPos
      .clone()
      .addScaledVector(viewDir, -horizDist)
      .addScaledVector(this.up, heightDist);

    const targetLookAt = playerPos
      .clone()
      .addScaledVector(this.up, 1.25)
      .addScaledVector(viewDir, 2.2);

    this.smoothedCamPos.lerp(targetCamPos, Math.min(1, dt * 8.5));
    this.smoothedLookAt.lerp(targetLookAt, Math.min(1, dt * 10));

    this.camera.position.copy(this.smoothedCamPos);
    this.camera.up.lerp(this.up, Math.min(1, dt * 7.5)).normalize();
    this.camera.lookAt(this.smoothedLookAt);
  }
}
