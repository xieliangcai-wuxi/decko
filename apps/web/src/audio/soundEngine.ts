export type SoundEffect =
  | "deal"
  | "chip"
  | "raise"
  | "burn"
  | "fold"
  | "joker"
  | "win"
  | "buy"
  | "turn";

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  setMuted(next: boolean): void {
    this.muted = next;
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Balatro-style escalating pitch chime for chained card/joker triggers */
  playComboPop(stepIndex = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const semitones = Math.min(stepIndex, 8) * 2;
    const root = 523.25 * 2 ** (semitones / 12);
    this.tone(ctx, root, 0.11, "triangle", 0.14, now);
    this.tone(ctx, root * 1.5, 0.18, "sine", 0.13, now + 0.055);
  }

  play(effect: SoundEffect): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    switch (effect) {
      case "chip":
        this.tone(ctx, 1850, 0.06, "triangle", 0.12, now);
        this.tone(ctx, 2740, 0.05, "sine", 0.08, now + 0.015);
        break;
      case "raise":
        this.tone(ctx, 1600, 0.06, "triangle", 0.13, now);
        this.tone(ctx, 2200, 0.07, "triangle", 0.12, now + 0.055);
        this.tone(ctx, 3000, 0.08, "sine", 0.09, now + 0.11);
        break;
      case "deal":
        this.noiseBurst(ctx, 0.065, 2200, 0.09, now);
        break;
      case "burn":
        this.noiseBurst(ctx, 0.22, 650, 0.14, now);
        this.tone(ctx, 210, 0.2, "sawtooth", 0.06, now, 85);
        break;
      case "fold":
        this.tone(ctx, 380, 0.14, "sine", 0.09, now, 220);
        break;
      case "joker":
        this.tone(ctx, 587.33, 0.12, "triangle", 0.12, now);
        this.tone(ctx, 880, 0.14, "triangle", 0.12, now + 0.07);
        this.tone(ctx, 1174.66, 0.22, "sine", 0.13, now + 0.14);
        break;
      case "buy":
        this.tone(ctx, 987.77, 0.08, "sine", 0.12, now);
        this.tone(ctx, 1318.51, 0.18, "sine", 0.14, now + 0.075);
        break;
      case "win":
        this.tone(ctx, 523.25, 0.12, "triangle", 0.13, now);
        this.tone(ctx, 659.25, 0.12, "triangle", 0.13, now + 0.09);
        this.tone(ctx, 783.99, 0.15, "triangle", 0.13, now + 0.18);
        this.tone(ctx, 1046.5, 0.32, "sine", 0.14, now + 0.27);
        break;
      case "turn":
        this.tone(ctx, 698.46, 0.09, "sine", 0.1, now);
        this.tone(ctx, 880, 0.14, "sine", 0.11, now + 0.085);
        break;
    }
  }

  private tone(
    ctx: AudioContext,
    freq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    startTime: number,
    endFreq?: number,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private noiseBurst(
    ctx: AudioContext,
    duration: number,
    cutoffHz: number,
    volume: number,
    startTime: number,
  ): void {
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(cutoffHz, startTime);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(startTime);
    src.stop(startTime + duration + 0.02);
  }
}

export const soundEngine = new SoundEngine();
