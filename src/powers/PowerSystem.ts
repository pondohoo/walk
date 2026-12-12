import * as THREE from 'three';
import type { ComboId, PowerCastEvent, PowerId } from '../../shared/protocol.ts';
import type { SoundEngine } from '../audio/SoundEngine.ts';
import type { PlayerController } from '../character/PlayerController.ts';
import type { WorldReactivity } from '../world/WorldReactivity.ts';

export const COMBO_LABELS: Record<ComboId, string> = {
  'steam-burst': '💨 STEAM DETONATION! (Fire + Water)',
  'plasma-overload': '💥 PLASMA OVERLOAD! (Fire + Volt)',
  'electro-surge': '⚡ ELECTRO-SURGE CHAIN! (Water + Volt)',
  'deep-freeze': '🧊 DEEP FREEZE! (Water + Frost)',
  'thermal-shatter': '🌋 THERMAL SHATTER! (Fire + Frost · 2.5× CRIT)',
  'superconduct-nova': '🌌 SUPERCONDUCT NOVA! (Volt + Frost)',
};

export class PowerSystem {
  activePower: PowerId = 'laser';

  private readonly reactivity: WorldReactivity;
  private readonly audio: SoundEngine;
  private lastCastAt = 0;

  onComboTriggered?: (label: string) => void;
  onActivePowerChanged?: (power: PowerId) => void;

  constructor(reactivity: WorldReactivity, audio: SoundEngine) {
    this.reactivity = reactivity;
    this.audio = audio;

    this.reactivity.onReactionTriggered = (combo) => {
      this.onComboTriggered?.(COMBO_LABELS[combo]);
      this.audio.playCombo();
    };
  }

  setActivePower(power: PowerId): void {
    this.activePower = power;
    this.onActivePowerChanged?.(power);
  }

  cast(
    player: PlayerController,
    aimTargetWorld: THREE.Vector3,
  ): Omit<PowerCastEvent, 'caster' | 'timestamp'> | null {
    const now = performance.now();
    if (now - this.lastCastAt < 230) return null;
    this.lastCastAt = now;

    player.castingTimer = 0.36;

    // Fire straight from the character's hands/chest toward the aimed target!
    const originWorld = player
      .getWorldPosition()
      .addScaledVector(player.up, 1.32)
      .addScaledVector(player.forward, 0.42);

    // Gently face the character toward the shot direction when not seated/riding
    if (!player.sitting && !player.ridingTrain) {
      const toShot = aimTargetWorld.clone().sub(originWorld);
      toShot.addScaledVector(player.up, -toShot.dot(player.up));
      if (toShot.lengthSq() > 1e-4) {
        player.forward.copy(toShot.normalize());
      }
    }

    const payload = this.reactivity.applyLocalCast(
      this.activePower,
      originWorld,
      aimTargetWorld,
      player.forward,
    );

    this.audio.playPower(this.activePower);
    return payload;
  }

  recordPartnerCast(event: PowerCastEvent): void {
    this.audio.playPower(event.power);
    if (event.combo) {
      this.onComboTriggered?.(COMBO_LABELS[event.combo]);
      this.audio.playCombo();
    }
  }
}
