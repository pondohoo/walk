import * as THREE from 'three';
import type { CharacterId, DistrictId } from '../../shared/protocol.ts';
import {
  PLANET_RADIUS,
  buildSurfaceBasis,
  latLonToDir,
  parallelTransport,
} from '../math/SphereMath.ts';
import type { EntitiesSystem } from '../world/EntitiesSystem.ts';
import type { PlanetTerrain } from '../world/PlanetTerrain.ts';
import type { TrainSystem } from '../world/TrainSystem.ts';
import type { WorldReactivity } from '../world/WorldReactivity.ts';
import type { CharacterRig } from './CharacterRig.ts';

export type CameraMode = 'title' | 'play' | 'wardrobe';

export class PlayerController {
  readonly up = new THREE.Vector3(0, 1, 0);
  readonly forward = new THREE.Vector3(0, 0, 1);
  readonly camForward = new THREE.Vector3(0, 0, -1);

  character: CharacterId = 'theo';
  radius = PLANET_RADIUS + 0.1;
  radialVelocity = 0;
  planarSpeed = 0;
  flying = false;
  sitting = false;
  ridingTrain = false;
  grounded = true;
  castingTimer = 0;
  currentDistrict: DistrictId = 'neon-yokocho';

  private readonly keys = new Set<string>();
  private readonly rig: CharacterRig;
  private readonly terrain: PlanetTerrain;
  private readonly reactivity: WorldReactivity;
  private readonly entities: EntitiesSystem;
  private readonly train: TrainSystem;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly canvas: HTMLCanvasElement;
  private readonly raycaster = new THREE.Raycaster();

  private cameraMode: CameraMode = 'title';
  private titleAngle = 0.35;

  private orbitYaw = 0;
  private orbitPitch = 0.34;
  private zoomDistance = 10.6;
  private wardrobeYaw = 0.38;

  private lastSpaceTime = 0;
  private isDragging = false;
  private dragMoved = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private speedBoostTimer = 0;

  private readonly smoothedCamPos = new THREE.Vector3(0, 18, 86);
  private readonly smoothedLookAt = new THREE.Vector3(0, 0, 0);

  onFlightToggled?: (flying: boolean) => void;
  onJump?: () => void;
  onSitToggled?: (sitting: boolean, spotLabel?: string, spotId?: string) => void;
  onCannotSit?: () => void;
  onTrainToggled?: (riding: boolean) => void;
  onTrainTravel?: (deltaRad: number) => void;
  onCastRequested?: (aimTargetWorld: THREE.Vector3) => void;
  onHotkey?: (action: string) => void;

  constructor(
    rig: CharacterRig,
    terrain: PlanetTerrain,
    reactivity: WorldReactivity,
    entities: EntitiesSystem,
    train: TrainSystem,
    camera: THREE.PerspectiveCamera,
    canvas: HTMLCanvasElement,
  ) {
    this.rig = rig;
    this.terrain = terrain;
    this.reactivity = reactivity;
    this.entities = entities;
    this.train = train;
    this.camera = camera;
    this.canvas = canvas;

    const startDir = latLonToDir(-2, 0);
    this.up.copy(startDir);
    const basis = buildSurfaceBasis(this.up, new THREE.Vector3(0, 1, 0));
    this.forward.copy(basis.forward);
    this.camForward.copy(basis.forward);
    this.radius = this.terrain.getGroundHeight(this.up, PLANET_RADIUS + 5, 0).groundRadius;
    this.syncRigTransform();

    this.attachInput(canvas);
  }

  setCharacter(char: CharacterId): void {
    this.character = char;
  }

  grantSpeedBoost(duration = 1.6): void {
    this.speedBoostTimer = Math.max(this.speedBoostTimer, duration);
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
          if (this.ridingTrain) this.exitTrain(true);
          this.toggleFlight();
          this.lastSpaceTime = 0;
        } else {
          this.lastSpaceTime = now;
          if (this.ridingTrain) {
            this.exitTrain(false);
          } else if (!this.flying && this.grounded) {
            if (this.sitting) this.standUp();
            this.radialVelocity = 8.8;
            this.grounded = false;
            this.onJump?.();
          }
        }
      }

      if (!e.repeat) {
        if (code === 'KeyF') {
          if (this.ridingTrain) this.exitTrain(true);
          this.toggleFlight();
        } else if (code === 'KeyG') {
          this.toggleSit();
        } else if (code === 'KeyR') {
          this.onHotkey?.('interact');
        } else if (code === 'KeyE') {
          this.onCastRequested?.(this.computeAimTarget());
        } else if (code === 'KeyO') {
          this.onHotkey?.('wardrobe');
        } else if (code === 'KeyH') {
          this.onHotkey?.('emote');
        } else if (code === 'KeyJ') {
          this.onHotkey?.('journal');
        } else if (code === 'KeyM') {
          this.onHotkey?.('minigames');
        } else if (code === 'KeyT') {
          this.onHotkey?.('sky');
        } else if (code === 'Escape') {
          this.onHotkey?.('escape');
        } else if (code === 'Digit1') {
          this.onHotkey?.('power:laser');
        } else if (code === 'Digit2') {
          this.onHotkey?.('power:aqua');
        } else if (code === 'Digit3') {
          this.onHotkey?.('power:volt');
        } else if (code === 'Digit4') {
          this.onHotkey?.('power:frost');
        }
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
        this.onCastRequested?.(this.computeAimTarget(e.clientX, e.clientY));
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

  /**
   * Computes a crisp 3D aim target point from pointer screen coordinates (or camera forward).
   * Lets you blast monsters, crates, and ground accurately both on foot AND flying overhead!
   */
  computeAimTarget(clientX?: number, clientY?: number): THREE.Vector3 {
    const playerPos = this.getWorldPosition();
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(0, 0.05);
    if (clientX !== undefined && clientY !== undefined && rect.width > 0 && rect.height > 0) {
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    }

    this.raycaster.setFromCamera(ndc, this.camera);
    const rayOrigin = this.raycaster.ray.origin;
    const rayDir = this.raycaster.ray.direction;

    // 1. Direct snap to any Monster under cursor/aim!
    const monHit = this.entities.raycastMonster(rayOrigin, rayDir, 48);
    if (monHit && monHit.distanceTo(playerPos) <= 30) {
      return monHit;
    }

    // 2. Direct snap to any Destructible prop under cursor/aim!
    const propHit = this.reactivity.raycastDestructible(rayOrigin, rayDir, 48);
    if (propHit && propHit.distanceTo(playerPos) <= 30) {
      return propHit;
    }

    // 3. Intersect planet sphere (radius ~ PLANET_RADIUS + 0.35)
    const R = PLANET_RADIUS + 0.35;
    const b = rayOrigin.dot(rayDir);
    const c = rayOrigin.lengthSq() - R * R;
    const disc = b * b - c;
    if (disc >= 0) {
      const t = -b - Math.sqrt(disc);
      if (t > 0.5) {
        const pt = rayOrigin.clone().addScaledVector(rayDir, t);
        const delta = pt.clone().sub(playerPos);
        if (delta.length() <= 28) {
          return pt;
        }
        // Clamp range to 24m while keeping exact direction toward surface
        const clamped = playerPos.clone().addScaledVector(delta.normalize(), 22);
        const dir = clamped.clone().normalize();
        const gr = this.terrain.getGroundHeight(dir, PLANET_RADIUS + 12, 0).groundRadius;
        return dir.multiplyScalar(gr + 0.35);
      }
    }

    // 4. Fallback: shoot 12m ahead along view tangent
    const basis = buildSurfaceBasis(this.up, this.camForward);
    const viewDir = basis.forward.clone().applyAxisAngle(this.up, this.orbitYaw).normalize();
    const targetDir = this.up.clone().addScaledVector(viewDir, 12 / PLANET_RADIUS).normalize();
    const gr = this.terrain.getGroundHeight(targetDir, PLANET_RADIUS + 12, 0).groundRadius;
    return targetDir.multiplyScalar(gr + 0.4);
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
    if (next && this.ridingTrain) {
      this.exitTrain(true);
    }
    this.flying = next;
    if (this.flying) {
      if (this.sitting) this.standUp();
      if (this.grounded) {
        this.radius += 1.0;
        this.radialVelocity = 2.8;
        this.grounded = false;
      }
    }
    this.onFlightToggled?.(this.flying);
  }

  private standUp(): void {
    if (!this.sitting) return;
    this.sitting = false;
    const g = this.terrain.getGroundHeight(this.up, this.radius + 1.2, 0).groundRadius;
    this.radius = Math.max(this.radius, g);
    this.onSitToggled?.(false);
  }

  toggleSit(): void {
    if (this.ridingTrain) {
      this.exitTrain(false);
      return;
    }
    if (this.sitting) {
      this.standUp();
      return;
    }

    // STRICT GROUND CHECK: never allow sitting in mid-air or while flying!
    if (this.flying || !this.grounded) {
      this.onCannotSit?.();
      return;
    }

    const groundInfo = this.terrain.getGroundHeight(this.up, this.radius + 0.5, 0);
    if (this.radius > groundInfo.groundRadius + 0.35) {
      this.onCannotSit?.();
      return;
    }

    this.sitting = true;
    this.planarSpeed = 0;
    this.radialVelocity = 0;

    let label: string | undefined;
    let spotId: string | undefined;

    const spot = this.terrain.findNearestSitSpot(this.up, this.radius, 3.8);
    if (spot) {
      this.up.copy(spot.dir).normalize();
      // CharacterRig shifts hips down by 0.38m when sitting -> underside of seat is ~0.43m above root!
      this.radius = spot.isGroundMat ? spot.seatTopRadius - 0.3 : spot.seatTopRadius - 0.43;
      const toTarget = spot.yawDir
        .clone()
        .sub(this.up.clone().multiplyScalar(spot.yawDir.dot(this.up)));
      if (toTarget.lengthSq() > 1e-4) {
        this.forward.copy(toTarget.normalize());
      }
      label = spot.label;
      spotId = spot.id;
    } else {
      // Sit directly on the ground cleanly without floating!
      this.radius = groundInfo.groundRadius - 0.32;
    }

    this.onSitToggled?.(true, label, spotId);
  }

  boardTrain(): boolean {
    if (this.ridingTrain) return false;
    if (!this.train.isNearTrain(this.up, this.radius)) return false;

    this.ridingTrain = true;
    this.flying = false;
    this.sitting = true;
    this.grounded = true;
    this.radialVelocity = 0;
    this.planarSpeed = 0;

    const seat = this.train.getSeatTransform(this.character);
    const oldUp = this.up.clone();
    this.up.copy(seat.up);
    this.forward.copy(seat.forward);
    this.radius = seat.radius;
    parallelTransport(oldUp, this.up, this.camForward, this.camForward);
    this.camForward.addScaledVector(this.up, -this.camForward.dot(this.up)).normalize();

    this.onFlightToggled?.(false);
    this.onTrainToggled?.(true);
    return true;
  }

  exitTrain(launchIntoFlight = false): void {
    if (!this.ridingTrain) return;
    this.ridingTrain = false;
    this.sitting = false;

    if (launchIntoFlight) {
      this.radius += 2.6;
      this.grounded = false;
    } else {
      const exit = this.train.getExitTransform(this.character);
      const oldUp = this.up.clone();
      this.up.copy(exit.up);
      this.radius = exit.radius;
      this.grounded = true;
      parallelTransport(oldUp, this.up, this.camForward, this.camForward);
      this.camForward.addScaledVector(this.up, -this.camForward.dot(this.up)).normalize();
    }
    this.radialVelocity = 0;
    this.onTrainToggled?.(false);
  }

  teleportToDir(targetDir: THREE.Vector3, altitudeOffset = 0): void {
    if (this.ridingTrain) this.exitTrain(false);
    const oldUp = this.up.clone();
    this.up.copy(targetDir).normalize();
    parallelTransport(oldUp, this.up, this.camForward, this.camForward);
    this.camForward.addScaledVector(this.up, -this.camForward.dot(this.up)).normalize();
    this.forward.copy(this.camForward);
    const gr = this.terrain.getGroundHeight(this.up, PLANET_RADIUS + 14, 0).groundRadius;
    this.radius = gr + altitudeOffset;
    this.flying = altitudeOffset > 1.2;
    this.sitting = false;
    this.radialVelocity = 0;
    this.grounded = !this.flying;
    this.onFlightToggled?.(this.flying);
    this.syncRigTransform();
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
    this.teleportToDir(targetDir, 0);
  }

  getWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    return target.copy(this.up).multiplyScalar(this.radius);
  }

  update(dt: number): void {
    if (this.castingTimer > 0) this.castingTimer = Math.max(0, this.castingTimer - dt);
    if (this.speedBoostTimer > 0) this.speedBoostTimer = Math.max(0, this.speedBoostTimer - dt);

    if (this.cameraMode === 'play') {
      if (this.ridingTrain) {
        this.updateTrainRide();
      } else {
        this.updateMovement(dt);
      }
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

  private updateTrainRide(): void {
    const oldUp = this.up.clone();
    const seat = this.train.getSeatTransform(this.character);
    this.up.copy(seat.up);
    this.forward.copy(seat.forward);
    this.radius = seat.radius;
    this.sitting = true;
    this.grounded = true;
    this.planarSpeed = 0;

    parallelTransport(oldUp, this.up, this.camForward, this.camForward);
    this.camForward.addScaledVector(this.up, -this.camForward.dot(this.up)).normalize();

    const groundInfo = this.terrain.getGroundHeight(this.up, this.radius + 3, 0);
    this.currentDistrict = groundInfo.sample.district;

    const deltaAngle = this.train.getFrameDeltaAngle();
    if (deltaAngle > 0) {
      this.onTrainTravel?.(deltaAngle);
    }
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
      this.standUp();
    }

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
    const ringBoost = this.speedBoostTimer > 0 ? 1.45 : 1.0;
    const targetSpeed = !hasMove
      ? 0
      : (this.flying ? (boost ? 16.5 : 10.5) : boost ? 7.8 : 5.0) * ringBoost;

    this.planarSpeed = THREE.MathUtils.lerp(this.planarSpeed, targetSpeed, Math.min(1, dt * 11));

    if (this.planarSpeed > 0.05 && hasMove) {
      const oldUp = this.up.clone();
      const angle = (this.planarSpeed * dt) / Math.max(this.radius, PLANET_RADIUS);
      const axis = new THREE.Vector3().crossVectors(this.up, moveDir).normalize();
      this.up.applyAxisAngle(axis, angle).normalize();

      parallelTransport(oldUp, this.up, this.camForward, this.camForward);
      this.camForward.addScaledVector(this.up, -this.camForward.dot(this.up)).normalize();

      parallelTransport(oldUp, this.up, moveDir, moveDir);
      moveDir.addScaledVector(this.up, -moveDir.dot(this.up)).normalize();
      this.forward.lerp(moveDir, Math.min(1, dt * 12)).normalize();
    }

    // Resolve all building, prop, tree, torii pillar, and moving train collisions!
    if (!this.sitting) {
      this.terrain.resolveSolids(this.up, this.radius);
      this.train.resolveTrainCollision(this.up, this.radius);
    }

    // Check train roof surfing support!
    const trainRoof = this.train.getTrainRoofSupport(this.up, this.radius);
    const groundInfo = this.terrain.getGroundHeight(this.up, this.radius, this.radialVelocity);
    let effectiveGroundR = groundInfo.groundRadius;
    if (trainRoof && trainRoof.roofRadius > effectiveGroundR) {
      effectiveGroundR = trainRoof.roofRadius;
      // Carry surfer smoothly along with the moving train roof!
      if (!this.flying && this.radius <= trainRoof.roofRadius + 0.25 && Math.abs(trainRoof.deltaYawY) > 1e-6) {
        const oldUp = this.up.clone();
        this.up.applyAxisAngle(new THREE.Vector3(0, 1, 0), trainRoof.deltaYawY).normalize();
        parallelTransport(oldUp, this.up, this.camForward, this.camForward);
        this.camForward.addScaledVector(this.up, -this.camForward.dot(this.up)).normalize();
      }
    }

    this.currentDistrict = groundInfo.sample.district;

    if (this.sitting) {
      // Lock cleanly onto seat height until standing up
      return;
    }

    if (this.flying) {
      let radialClimb = 0;
      if (this.keys.has('Space')) radialClimb += boost ? 12.0 : 8.5;
      if (this.keys.has('KeyC')) radialClimb -= boost ? 12.0 : 8.5;
      const updraft = this.reactivity.getUpdraftLiftAt(this.up);
      if (updraft > 0 && radialClimb >= 0) radialClimb = Math.max(radialClimb, updraft * 0.75);

      this.radialVelocity = THREE.MathUtils.lerp(this.radialVelocity, radialClimb, Math.min(1, dt * 8));
      this.radius += this.radialVelocity * dt;
      this.radius = THREE.MathUtils.clamp(this.radius, effectiveGroundR, PLANET_RADIUS + 28);

      if (this.keys.has('KeyC') && this.radius <= effectiveGroundR + 0.08) {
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

      if (this.radius <= effectiveGroundR) {
        this.radius = effectiveGroundR;
        if (groundInfo.onBouncyPad && this.radialVelocity < -2.2) {
          this.radialVelocity = groundInfo.onBouncyPad.bounceSpeed ?? 13.5;
          this.grounded = false;
          this.onJump?.();
        } else {
          this.radialVelocity = 0;
          this.grounded = true;
        }
      } else if (this.radius > effectiveGroundR + 0.14) {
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

    const basis = buildSurfaceBasis(this.up, this.camForward);
    const viewDir = basis.forward.clone().applyAxisAngle(this.up, this.orbitYaw).normalize();
    const zoom = this.flying
      ? Math.max(this.zoomDistance, 12.8)
      : this.ridingTrain
        ? Math.max(this.zoomDistance, 11.4)
        : this.zoomDistance;

    const horizDist = Math.cos(this.orbitPitch) * zoom;
    const heightDist = Math.sin(this.orbitPitch) * zoom + 2.0;

    const targetCamPos = playerPos
      .clone()
      .addScaledVector(viewDir, -horizDist)
      .addScaledVector(this.up, heightDist);

    const targetLookAt = playerPos
      .clone()
      .addScaledVector(this.up, 1.35)
      .addScaledVector(viewDir, 2.2);

    this.smoothedCamPos.lerp(targetCamPos, Math.min(1, dt * 9));
    this.smoothedLookAt.lerp(targetLookAt, Math.min(1, dt * 10));

    this.camera.position.copy(this.smoothedCamPos);
    this.camera.up.lerp(this.up, Math.min(1, dt * 8)).normalize();
    this.camera.lookAt(this.smoothedLookAt);
  }
}
