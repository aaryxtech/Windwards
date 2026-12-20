/**
 * Procedural Web Audio synthesizer for Windward.
 * Generates warm organic flaps, pentatonic chimes, coin bells, wooden impacts,
 * sea splashes, and a gentle ambient breeze bed with zero external audio assets.
 */
const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private masterGain: GainNode | null = null;
  private breezeGain: GainNode | null = null;
  private breezeSource: AudioBufferSourceNode | null = null;
  private muted: boolean;
  private unlocked = false;

  constructor(initialMuted = false) {
    this.muted = initialMuted;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.03);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 2.0);
      this.startBreezeBed();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.unlocked = true;
  }

  public setAmbientIntensity(level: number): void {
    if (!this.ctx || !this.breezeGain) return;
    const target = Math.max(0, Math.min(0.05, level * 0.045));
    this.breezeGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    // Soft pink-ish filtered noise for natural air/water sounds
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.18) * 1.4));
    }
    return buffer;
  }

  private startBreezeBed(): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain || this.breezeSource) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.8;

    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 0.18;
    lfoGain.gain.value = 110;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();

    const gain = this.ctx.createGain();
    gain.gain.value = 0;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start();

    this.breezeSource = src;
    this.breezeGain = gain;
  }

  public playFlap(): void {
    if (!this.unlocked || this.muted || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;

    // 1. Feathery air whoosh
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    const baseFreq = 580 + Math.random() * 140;
    bp.frequency.setValueAtTime(baseFreq * 1.4, t);
    bp.frequency.exponentialRampToValueAtTime(baseFreq * 0.55, t + 0.11);
    bp.Q.value = 1.6;

    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.001, t);
    ng.gain.linearRampToValueAtTime(0.24, t + 0.018);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.13);

    noise.connect(bp);
    bp.connect(ng);
    ng.connect(this.masterGain);
    noise.start(t);
    noise.stop(t + 0.14);

    // 2. Subtle warm lift chirp
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const startHz = 245 + Math.random() * 30;
    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(startHz * 1.68, t + 0.065);

    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.001, t);
    og.gain.linearRampToValueAtTime(0.09, t + 0.01);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.085);

    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.095);
  }

  public playScore(score: number): void {
    if (!this.unlocked || this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const note = PENTATONIC_HZ[score % PENTATONIC_HZ.length];

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(note, t);

    const overtone = this.ctx.createOscillator();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(note * 2, t);

    const g1 = this.ctx.createGain();
    g1.gain.setValueAtTime(0.001, t);
    g1.gain.linearRampToValueAtTime(0.16, t + 0.01);
    g1.gain.exponentialRampToValueAtTime(0.001, t + 0.32);

    const g2 = this.ctx.createGain();
    g2.gain.setValueAtTime(0.001, t);
    g2.gain.linearRampToValueAtTime(0.04, t + 0.01);
    g2.gain.exponentialRampToValueAtTime(0.001, t + 0.16);

    osc.connect(g1);
    overtone.connect(g2);
    g1.connect(this.masterGain);
    g2.connect(this.masterGain);

    osc.start(t);
    overtone.start(t);
    osc.stop(t + 0.34);
    overtone.stop(t + 0.18);
  }

  public playMilestone(): void {
    if (!this.unlocked || this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((hz, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const start = t + idx * 0.055;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, start);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.13, start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.55);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.58);
    });
  }

  public playCoin(streak = 1): void {
    if (!this.unlocked || this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const pitchLift = 1 + Math.min(streak - 1, 5) * 0.06;
    const notes = [880 * pitchLift, 1318.5 * pitchLift];
    notes.forEach((hz, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const start = t + idx * 0.048;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, start);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.14, start + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.28);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  public playHit(): void {
    if (!this.unlocked || this.muted || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;

    // Warm stone/wood thud
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.19);

    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.32, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.21);

    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.23);

    // Crisp feather flutter burst
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(920, t);
    lp.Q.value = 0.9;

    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.18, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.18);

    noise.connect(lp);
    lp.connect(ng);
    ng.connect(this.masterGain);
    noise.start(t);
    noise.stop(t + 0.2);
  }

  public playSplash(): void {
    if (!this.unlocked || this.muted || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1100, t);
    filter.frequency.exponentialRampToValueAtTime(310, t + 0.42);
    filter.Q.value = 0.7;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.28, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.48);

    noise.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    noise.start(t);
    noise.stop(t + 0.5);
  }

  public playClick(): void {
    if (!this.unlocked || this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, t);
    osc.frequency.exponentialRampToValueAtTime(760, t + 0.045);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.09, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.07);
  }

  public dispose(): void {
    if (this.breezeSource) {
      try {
        this.breezeSource.stop();
      } catch {
        // ignore if already stopped
      }
      this.breezeSource = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
