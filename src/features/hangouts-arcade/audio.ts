// Web Audio API sound-effect synthesizer for Google+ Games Arcade and Mr. Jingles

class ArcadeAudio {
  private ctx: AudioContext | null = null;
  public enabled = true;

  private ensureContext(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainLevel = 0.08,
    delay = 0
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freq), now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainLevel, now + Math.min(0.015, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private playNoiseBurst(duration: number, gainLevel = 0.06, cutoff = 1200): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const sampleCount = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, ctx.currentTime);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainLevel, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start();
  }

  playLaunch(): void {
    this.playTone(220, 560, 0.16, 'sawtooth', 0.06);
  }

  playSpecial(): void {
    this.playTone(460, 920, 0.12, 'triangle', 0.08);
    this.playTone(690, 1180, 0.14, 'sine', 0.06, 0.05);
  }

  playSmash(material: 'wood' | 'glass' | 'stone' = 'wood'): void {
    if (material === 'glass') {
      this.playTone(1400, 720, 0.08, 'sine', 0.05);
      this.playNoiseBurst(0.11, 0.05, 4200);
    } else if (material === 'stone') {
      this.playNoiseBurst(0.14, 0.07, 650);
    } else {
      this.playTone(210, 95, 0.09, 'square', 0.045);
      this.playNoiseBurst(0.08, 0.04, 1500);
    }
  }

  playTargetPop(): void {
    this.playTone(340, 880, 0.14, 'sine', 0.09);
    this.playTone(540, 1100, 0.12, 'triangle', 0.06, 0.05);
  }

  playSwap(): void {
    this.playTone(320, 440, 0.07, 'sine', 0.05);
  }

  playInvalidSwap(): void {
    this.playTone(240, 170, 0.12, 'sawtooth', 0.05);
  }

  playMatch(combo = 1): void {
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];
    const base = scale[Math.min(combo - 1, scale.length - 1)] ?? 523.25;
    this.playTone(base, base * 1.02, 0.18, 'sine', 0.08);
    this.playTone(base * 1.25, base * 1.28, 0.2, 'triangle', 0.05, 0.045);
  }

  playLaser(): void {
    this.playTone(880, 260, 0.09, 'square', 0.045);
  }

  playExplosion(): void {
    this.playNoiseBurst(0.18, 0.08, 900);
    this.playTone(160, 52, 0.18, 'sawtooth', 0.06);
  }

  playPowerUp(): void {
    this.playTone(440, 440, 0.08, 'triangle', 0.07, 0);
    this.playTone(554.37, 554.37, 0.08, 'triangle', 0.07, 0.07);
    this.playTone(659.25, 659.25, 0.1, 'triangle', 0.07, 0.14);
    this.playTone(880, 880, 0.18, 'sine', 0.08, 0.21);
  }

  playVictory(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.22, 'triangle', 0.075, idx * 0.09);
    });
  }

  playGameOver(): void {
    const notes = [392, 349.23, 311.13, 261.63];
    notes.forEach((n, idx) => {
      this.playTone(n, n * 0.96, 0.24, 'sawtooth', 0.055, idx * 0.11);
    });
  }

  playChime(): void {
    this.playTone(987.77, 987.77, 0.12, 'sine', 0.05, 0);
    this.playTone(1318.51, 1318.51, 0.2, 'sine', 0.05, 0.09);
  }
}

export const arcadeAudio = new ArcadeAudio();
