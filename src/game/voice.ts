/**
 * Lightweight real-time Web Audio microphone analyzer for Echo (voice-controlled) mode.
 * Computes a smooth RMS loudness envelope (0..1) with zero per-frame heap allocations.
 */
export type VoiceStartResult =
  | { ok: true }
  | { ok: false; reason: 'unsupported' | 'denied' | 'error' };

export const VOICE_LIFT_THRESHOLD = 0.22;

export class VoiceController {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buffer: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(512 * 4));
  private active = false;
  private level = 0;
  private noiseFloor = 0.014;
  private sensitivity = 1.0;

  public isActive(): boolean {
    return this.active;
  }

  public getLevel(): number {
    return this.level;
  }

  public getThreshold(): number {
    return VOICE_LIFT_THRESHOLD;
  }

  public getSensitivity(): number {
    return this.sensitivity;
  }

  public setSensitivity(value: number): void {
    this.sensitivity = Math.max(0.55, Math.min(1.9, value));
  }

  public async start(): Promise<VoiceStartResult> {
    if (this.active && this.stream && this.ctx && this.analyser) {
      if (this.ctx.state === 'suspended') {
        try {
          await this.ctx.resume();
        } catch {
          // ignore resume failure
        }
      }
      return { ok: true };
    }

    if (
      typeof window === 'undefined' ||
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      return { ok: false, reason: 'unsupported' };
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return { ok: false, reason: 'unsupported' };
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      this.stop();

      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.45;
      source.connect(analyser);

      this.stream = stream;
      this.ctx = ctx;
      this.source = source;
      this.analyser = analyser;
      if (this.buffer.length !== analyser.fftSize) {
        this.buffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      }
      this.level = 0;
      this.noiseFloor = 0.014;
      this.active = true;
      return { ok: true };
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        return { ok: false, reason: 'denied' };
      }
      if (name === 'NotFoundError' || name === 'NotSupportedError') {
        return { ok: false, reason: 'unsupported' };
      }
      return { ok: false, reason: 'error' };
    }
  }

  /**
   * Samples live microphone RMS energy and returns smoothed level in [0, 1].
   */
  public sample(dt: number): { level: number; lifted: boolean } {
    if (!this.active || !this.analyser) {
      this.level = 0;
      return { level: 0, lifted: false };
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    this.analyser.getFloatTimeDomainData(this.buffer);
    let sumSq = 0;
    const len = this.buffer.length;
    for (let i = 0; i < len; i++) {
      const v = this.buffer[i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / len);

    // Slowly track quiet room ambient floor so background hiss never locks the bird upward
    if (rms < this.noiseFloor) {
      this.noiseFloor = this.noiseFloor * 0.92 + rms * 0.08;
    } else if (rms < this.noiseFloor + 0.03) {
      this.noiseFloor = this.noiseFloor * 0.996 + rms * 0.004;
    }
    const floor = Math.min(0.055, Math.max(0.008, this.noiseFloor));
    const aboveFloor = Math.max(0, rms - floor);

    // Responsive perceptual gain curve: gentle hum lifts smoothly, loud voice climbs swiftly
    const normalized = Math.min(1, Math.pow(aboveFloor * 6.8 * this.sensitivity, 0.78));

    // Snappy attack for responsive climb, gentle release for smooth controlled glides
    const rate = normalized > this.level ? 20 : 8.5;
    const alpha = Math.min(1, dt * rate);
    this.level += (normalized - this.level) * alpha;
    if (this.level < 0.004) this.level = 0;

    return {
      level: this.level,
      lifted: this.level >= VOICE_LIFT_THRESHOLD,
    };
  }

  public stop(): void {
    this.active = false;
    this.level = 0;
    if (this.source) {
      try {
        this.source.disconnect();
      } catch {
        // ignore
      }
      this.source = null;
    }
    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch {
        // ignore
      }
      this.analyser = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
