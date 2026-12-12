import type { PowerId, SkyMode } from '../../shared/protocol.ts';

const PENTATONIC_HZ = [293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99];

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private muted = false;
  private chimeTimer = 4.5;

  constructor() {
    try {
      this.muted = localStorage.getItem('walk:muted') === '1';
    } catch {
      this.muted = false;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem('walk:muted', this.muted ? '1' : '0');
    } catch {
      // Ignore storage failures
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.35, this.ctx.currentTime, 0.08);
    }
    return this.muted;
  }

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;

    try {
      this.ctx = new AudioCtor();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.35;
      this.masterGain.connect(this.ctx.destination);

      const bufferSize = this.ctx.sampleRate * 2;
      const noiseBuf = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2) * 0.25;
      }

      const src = this.ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;

      this.ambientFilter = this.ctx.createBiquadFilter();
      this.ambientFilter.type = 'bandpass';
      this.ambientFilter.frequency.value = 520;
      this.ambientFilter.Q.value = 0.7;

      this.ambientGain = this.ctx.createGain();
      this.ambientGain.gain.value = 0.06;

      src.connect(this.ambientFilter);
      this.ambientFilter.connect(this.ambientGain);
      this.ambientGain.connect(this.masterGain);
      src.start();
    } catch {
      this.ctx = null;
    }
  }

  setSkyAmbience(mode: SkyMode): void {
    if (!this.ctx || !this.ambientFilter || !this.ambientGain) return;
    const now = this.ctx.currentTime;
    if (mode === 'neon-night') {
      this.ambientFilter.frequency.setTargetAtTime(1250, now, 0.5);
      this.ambientGain.gain.setTargetAtTime(0.11, now, 0.5);
    } else if (mode === 'snowy-twilight') {
      this.ambientFilter.frequency.setTargetAtTime(340, now, 0.5);
      this.ambientGain.gain.setTargetAtTime(0.05, now, 0.5);
    } else {
      this.ambientFilter.frequency.setTargetAtTime(520, now, 0.5);
      this.ambientGain.gain.setTargetAtTime(0.06, now, 0.5);
    }
  }

  update(dt: number): void {
    if (!this.ctx || this.muted) return;
    this.chimeTimer -= dt;
    if (this.chimeTimer <= 0) {
      this.chimeTimer = 6 + Math.random() * 7;
      const hz = PENTATONIC_HZ[Math.floor(Math.random() * PENTATONIC_HZ.length)];
      this.playTone(hz * 2, 0.5, 'sine', 0.03);
    }
  }

  playJump(): void {
    this.playTone(340, 0.14, 'triangle', 0.12, 540);
  }

  playFlightToggle(flying: boolean): void {
    this.playTone(flying ? 380 : 520, 0.22, 'sine', 0.12, flying ? 720 : 280);
  }

  playSwap(): void {
    this.playTone(587.33, 0.1, 'triangle', 0.09, 740);
  }

  playEmote(): void {
    this.playTone(659.25, 0.12, 'sine', 0.1, 880);
  }

  playPower(power: PowerId): void {
    if (power === 'laser') {
      // Punchy sci-fi solar laser zap + low boom!
      this.playTone(980, 0.28, 'sawtooth', 0.13, 180);
      this.playTone(140, 0.34, 'triangle', 0.14, 58);
    } else if (power === 'aqua') {
      // Surging hydro wave sweep
      this.playTone(220, 0.26, 'sine', 0.13, 560);
      setTimeout(() => this.playTone(480, 0.22, 'triangle', 0.1, 190), 80);
    } else if (power === 'volt') {
      // Crackling thunder strike
      this.playTone(1320, 0.1, 'square', 0.09, 260);
      setTimeout(() => this.playTone(190, 0.35, 'sawtooth', 0.12, 55), 70);
    } else {
      // Crystalline cryo shatter
      [1046.5, 1318.5, 1567.98].forEach((hz, i) => {
        setTimeout(() => this.playTone(hz, 0.2, 'triangle', 0.1, hz * 0.72), i * 38);
      });
    }
  }

  playSmash(): void {
    this.playTone(165, 0.16, 'sawtooth', 0.12, 62);
    this.playTone(420, 0.1, 'square', 0.06, 130);
  }

  playMonsterHit(killed: boolean): void {
    if (killed) {
      this.playTone(440, 0.12, 'triangle', 0.13, 880);
      setTimeout(() => this.playTone(659.25, 0.22, 'sine', 0.13, 1046.5), 75);
    } else {
      this.playTone(240, 0.12, 'square', 0.08, 120);
    }
  }

  playCombo(): void {
    [440, 587.33, 783.99, 1046.5, 1318.5].forEach((hz, i) => {
      setTimeout(() => this.playTone(hz, 0.32, 'triangle', 0.13), i * 55);
    });
  }

  playCollect(): void {
    [523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => {
      setTimeout(() => this.playTone(hz, 0.22, 'sine', 0.12), i * 65);
    });
  }

  playAchievement(): void {
    [587.33, 739.99, 880, 1174.66].forEach((hz, i) => {
      setTimeout(() => this.playTone(hz, 0.36, 'triangle', 0.14), i * 80);
    });
  }

  playTrainChime(): void {
    // Classic Japanese JR station departure chime motif!
    [523.25, 659.25, 783.99, 659.25, 1046.5].forEach((hz, i) => {
      setTimeout(() => this.playTone(hz, 0.24, 'sine', 0.11), i * 110);
    });
  }

  playRingChime(index: number): void {
    const hz = PENTATONIC_HZ[index % PENTATONIC_HZ.length] * 1.5;
    this.playTone(hz, 0.22, 'sine', 0.13, hz * 1.25);
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    endFreq?: number,
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }
}
