import * as THREE from 'three';
import type { ComboId, PowerCastEvent, PowerId } from '../../shared/protocol.ts';
import type { SoundEngine } from '../audio/SoundEngine.ts';
import type { PlayerController } from '../character/PlayerController.ts';
import type { WorldReactivity } from '../world/WorldReactivity.ts';

interface LocalCastRecord {
  power: PowerId;
  dir: THREE.Vector3;
  time: number;
}

const COMBO_LABELS: Record<ComboId, string> = {
  'sakura-vortex': 'Combo! Sakura Petal Vortex 🌸🌀',
  'hanabi-festival': 'Combo! Grand Hanabi Festival 🎆✨',
  'spirit-lanterns': 'Combo! Spirit Lantern Rise 🏮🌸',
  'aurora-flurry': 'Combo! Polar Aurora Flurry 🌌❄️',
};

export class PowerSystem {
  activePower: PowerId = 'bloom';

  private readonly reactivity: WorldReactivity;
  private readonly audio: SoundEngine;
  private readonly recentCasts: LocalCastRecord[] = [];
  private lastCastAt = 0;

  onComboTriggered?: (label: string) => void;
  onActivePowerChanged?: (power: PowerId) => void;

  constructor(reactivity: WorldReactivity, audio: SoundEngine) {
    this.reactivity = reactivity;
    this.audio = audio;
  }

  setActivePower(power: PowerId): void {
    this.activePower = power;
    this.onActivePowerChanged?.(power);
  }

  cast(player: PlayerController): Omit<PowerCastEvent, 'caster' | 'timestamp'> | null {
    const now = performance.now();
    if (now - this.lastCastAt < 260) return null;
    this.lastCastAt = now;

    player.castingTimer = 0.38;
    const payload = this.reactivity.applyLocalCast(
      this.activePower,
      player.up,
      player.radius,
      player.forward,
    );

    this.audio.playPower(this.activePower);

    // Local combo detection (also echoed/confirmed when partner casts via server)
    const combo = this.detectLocalCombo(this.activePower, player.up, now);
    if (combo) {
      payload.combo = combo;
      this.reactivity.triggerCombo(combo, player.up);
      this.onComboTriggered?.(COMBO_LABELS[combo]);
      this.audio.playCombo();
    }

    return payload;
  }

  recordPartnerCast(event: PowerCastEvent): void {
    const dir = new THREE.Vector3(...event.dir).normalize();
    this.recentCasts.push({ power: event.power, dir, time: performance.now() });
    this.audio.playPower(event.power);
    if (event.combo) {
      this.onComboTriggered?.(COMBO_LABELS[event.combo]);
      this.audio.playCombo();
    }
  }

  private detectLocalCombo(power: PowerId, dir: THREE.Vector3, now: number): ComboId | undefined {
    const cutoff = now - 4500;
    while (this.recentCasts.length > 0 && this.recentCasts[0].time < cutoff) {
      this.recentCasts.shift();
    }

    const skyMode = this.reactivity.getSummaryCounts().skyMode;
    if (power === 'spark' && skyMode === 'neon-night') {
      this.recentCasts.push({ power, dir: dir.clone(), time: now });
      return 'hanabi-festival';
    }
    if (power === 'gale' && skyMode === 'snowy-twilight') {
      this.recentCasts.push({ power, dir: dir.clone(), time: now });
      return 'aurora-flurry';
    }

    const cosThresh = Math.cos(0.45);
    for (const prev of this.recentCasts) {
      if (prev.dir.dot(dir) < cosThresh && prev.power !== 'skyshift') continue;
      const pair = new Set([prev.power, power]);
      if (pair.has('bloom') && pair.has('gale')) {
        this.recentCasts.push({ power, dir: dir.clone(), time: now });
        return 'sakura-vortex';
      }
      if (pair.has('bloom') && pair.has('spark')) {
        this.recentCasts.push({ power, dir: dir.clone(), time: now });
        return 'spirit-lanterns';
      }
      if (pair.has('spark') && pair.has('skyshift')) {
        this.recentCasts.push({ power, dir: dir.clone(), time: now });
        return 'hanabi-festival';
      }
      if (pair.has('gale') && pair.has('skyshift')) {
        this.recentCasts.push({ power, dir: dir.clone(), time: now });
        return 'aurora-flurry';
      }
    }

    this.recentCasts.push({ power, dir: dir.clone(), time: now });
    return undefined;
  }
}
