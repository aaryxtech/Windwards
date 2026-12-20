import { SoundEngine } from './audio';
import { blendPalettes, getPaletteAtProgress, rgbCss } from './palettes';
import { createProceduralTextures, ProceduralTextures } from './textures';
import {
  BirdState,
  Cloud,
  CloudPuff,
  Coin,
  DifficultyMode,
  DistantBird,
  Feather,
  FloatingCallout,
  GamePhase,
  HudSnapshot,
  IslandProp,
  IvyStrand,
  MedalTier,
  Obstacle,
  Particle,
  Sailboat,
  SkyPalette,
  Star,
} from './types';
import classicSkyUrl from '../assets/images/coastal_sky_classic_1797803794533.jpg';
import breezeSkyUrl from '../assets/images/coastal_sky_breeze_1797803795165.jpg';
import limestoneUrl from '../assets/images/limestone_column_tex_1797803794157.jpg';
import kingfisherUpUrl from '../assets/images/kingfisher_up_1797804301202.jpg';
import kingfisherMidUrl from '../assets/images/kingfisher_mid_1797804329547.jpg';
import kingfisherDownUrl from '../assets/images/kingfisher_down_1797804328293.jpg';

const STORAGE_BEST_CLASSIC = 'windward_best_classic_v1';
const STORAGE_BEST_BREEZE = 'windward_best_breeze_v1';
const STORAGE_COINS = 'windward_total_coins_v1';
const STORAGE_MUTED = 'windward_muted_v1';
const STORAGE_MODE = 'windward_mode_v1';

const BANNER_COLORS = ['#C94E3D', '#2D6D8C', '#D99B38', '#3F7558', '#A64D62'];

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function getMedal(score: number): MedalTier {
  if (score >= 100) return 'sunlit';
  if (score >= 50) return 'gold';
  if (score >= 25) return 'silver';
  if (score >= 10) return 'bronze';
  if (score >= 5) return 'driftwood';
  return 'none';
}

function safeReadInt(key: string): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return 0;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

function safeWrite(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

const PHOTO_CACHE = {
  images: new Map<string, HTMLImageElement>(),
  strips: new Map<string, HTMLCanvasElement>(),
  birdFrames: new Map<string, HTMLCanvasElement>(),
};

export class WindwardEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private onHudChange: (snapshot: HudSnapshot) => void;
  private onLoadChange?: (progress: number, ready: boolean) => void;
  private audio: SoundEngine;
  private textures: ProceduralTextures;

  private rafId: number | null = null;
  private lastTs = 0;
  private elapsed = 0;
  private worldScroll = 0;

  // Viewport & normalized scale
  private w = 1280;
  private h = 720;
  private dpr = 1;
  private scale = 1;
  private seaY = 620;

  // Core game state
  private phase: GamePhase = 'TITLE';
  private prePausePhase: GamePhase = 'PLAYING';
  private mode: DifficultyMode = 'classic';
  private score = 0;
  private coinsRun = 0;
  private totalCoins = 0;
  private bestClassic = 0;
  private bestBreeze = 0;
  private streak = 0;
  private isNewBest = false;
  private obstacleCounter = 0;
  private deathLockTimer = 0;

  // Feel & juice
  private hitstopTimer = 0;
  private shakeTime = 0;
  private shakeMag = 0;
  private flashAlpha = 0;
  private inputBufferTimer = 0;
  private splashTriggered = false;
  private skyProgress = 0;
  private targetSkyProgress = 0;
  private titleCycleStart = 0;

  // Entities
  private bird: BirdState;
  private obstacles: Obstacle[] = [];
  private coins: Coin[] = [];
  private clouds: Cloud[] = [];
  private distantBirds: DistantBird[] = [];
  private islands: IslandProp[] = [];
  private sailboats: Sailboat[] = [];
  private stars: Star[] = [];
  private particles: Particle[] = [];
  private feathers: Feather[] = [];
  private callouts: FloatingCallout[] = [];
  private windStreaks: { x: number; y: number; len: number; speed: number; alpha: number }[] = [];
  private breezeMotes: { x: number; y: number; size: number; speed: number; phase: number; color: string }[] = [];

  private currentPalette: SkyPalette = getPaletteAtProgress(0, 'classic');
  private lastHudKey = '';
  private disposed = false;

  // Photorealistic 4K coastal assets & pre-baked seamless mirrored offscreen canvases (zero runtime decode/flicker)
  private classicSkyImg: HTMLImageElement | null = null;
  private breezeSkyImg: HTMLImageElement | null = null;
  private sunsetSkyImg: HTMLImageElement | null = null;
  private nightSkyImg: HTMLImageElement | null = null;
  private limestoneImg: HTMLImageElement | null = null;
  private oceanImg: HTMLImageElement | null = null;
  private classicSkyStrip: HTMLCanvasElement | null = null;
  private breezeSkyStrip: HTMLCanvasElement | null = null;
  private sunsetSkyStrip: HTMLCanvasElement | null = null;
  private nightSkyStrip: HTMLCanvasElement | null = null;
  private oceanStrip: HTMLCanvasElement | null = null;
  // Chroma-keyed transparent 4K Kingfisher animation frames (0: UP, 1: MID/GLIDE, 2: DOWN)
  private kingfisherFrames: (HTMLCanvasElement | null)[] = [null, null, null];
  private repeatXPatterns = new WeakMap<CanvasImageSource, CanvasPattern>();
  private deferredTimers: number[] = [];
  private bakeQueue: (() => void)[] = [];
  private bakeScheduled = false;
  private modeBlend = 0; // 0 = classic, 1 = breeze

  private lastLoadReady = false;
  private lastLoadProgress = 0;

  constructor(
    canvas: HTMLCanvasElement,
    onHudChange: (snapshot: HudSnapshot) => void,
    onLoadChange?: (progress: number, ready: boolean) => void
  ) {
    this.canvas = canvas;
    // Opaque canvas eliminates unnecessary alpha compositing over body background on mobile GPUs
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context.');
    }
    this.ctx = ctx;
    this.onHudChange = onHudChange;
    this.onLoadChange = onLoadChange;

    // Load persisted preferences & high scores
    this.bestClassic = safeReadInt(STORAGE_BEST_CLASSIC);
    this.bestBreeze = safeReadInt(STORAGE_BEST_BREEZE);
    this.totalCoins = safeReadInt(STORAGE_COINS);
    let savedMuted = false;
    try {
      savedMuted = window.localStorage.getItem(STORAGE_MUTED) === 'true';
      const savedMode = window.localStorage.getItem(STORAGE_MODE);
      if (savedMode === 'breeze' || savedMode === 'classic') {
        this.mode = savedMode;
      }
    } catch {
      // ignore
    }

    this.modeBlend = this.mode === 'breeze' ? 1 : 0;
    this.audio = new SoundEngine(savedMuted);
    this.textures = createProceduralTextures(ctx);
    this.currentPalette = getPaletteAtProgress(0, this.mode);
    this.bird = this.createBirdState();

    this.loadPhotoAssets();
    this.resize();
    this.initScenery();
    this.seedInitialTitleObstacles();
    this.emitHud(true);

    this.bindEvents();
    this.lastTs = performance.now();
    this.loop(this.lastTs);
  }

  private getRepeatXPattern(
    ctx: CanvasRenderingContext2D,
    source: HTMLCanvasElement | HTMLImageElement
  ): CanvasPattern | null {
    const cached = this.repeatXPatterns.get(source);
    if (cached) return cached;
    const pat = ctx.createPattern(source, 'repeat-x');
    if (pat) {
      this.repeatXPatterns.set(source, pat);
    }
    return pat;
  }

  private enqueueBakeTask(task: () => void): void {
    this.bakeQueue.push(task);
    if (this.bakeScheduled) return;
    this.bakeScheduled = true;
    const pump = () => {
      if (this.disposed) {
        this.bakeQueue.length = 0;
        this.bakeScheduled = false;
        return;
      }
      const next = this.bakeQueue.shift();
      if (next) next();
      if (this.bakeQueue.length > 0) {
        const id = window.setTimeout(pump, 16);
        this.deferredTimers.push(id);
      } else {
        this.bakeScheduled = false;
      }
    };
    const id = window.setTimeout(pump, 8);
    this.deferredTimers.push(id);
  }

  /**
   * Builds a 2x-wide smoothly blended ping-pong continuation [A | rev(A)] from the exact same
   * 4K photograph so every meeting edge flows directly into its own related scenery
   * (cliff -> cliff, sunlit sea -> sunlit sea, sunset -> sunset, night -> night) with zero
   * abrupt scene jump and cosine-feathered seam softening to prevent harsh butterfly creases.
   */
  private bakeSeamlessStrip(
    img: HTMLImageElement,
    halfMaxW = 1024,
    featherTopRatio = 0
  ): HTMLCanvasElement {
    const scale = img.naturalWidth > halfMaxW ? halfMaxW / img.naturalWidth : 1;
    const rawW = Math.max(48, Math.round(img.naturalWidth * scale));
    const h = Math.max(16, Math.round(img.naturalHeight * scale));
    // Trim a tiny margin from left/right edges so raw JPEG borders never form a vertical seam line
    const trim = Math.min(8, Math.floor(rawW * 0.012));
    const halfW = rawW - trim * 2;
    const totalW = halfW * 2;

    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = rawW;
    srcCanvas.height = h;
    const sctx = srcCanvas.getContext('2d', { willReadFrequently: true });
    if (!sctx) return srcCanvas;
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(img, 0, 0, rawW, h);

    const srcData = sctx.getImageData(0, 0, rawW, h).data;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = totalW;
    outCanvas.height = h;
    const octx = outCanvas.getContext('2d');
    if (!octx) return outCanvas;

    const outImg = octx.createImageData(totalW, h);
    const out = outImg.data;
    const fadeH = featherTopRatio > 0 ? Math.max(1, Math.round(h * featherTopRatio)) : 0;
    // Soft multi-sample cushion width around each mirrored join so symmetry creases dissolve organically
    const softHalf = Math.max(10, Math.round(halfW * 0.075));

    const sampleMirrored = (rowOff: number, x: number): [number, number, number, number] => {
      // Map any x cleanly in the periodic 2*halfW ping-pong domain
      const wx = ((x % totalW) + totalW) % totalW;
      const sx = wx < halfW ? wx : totalW - 1 - wx;
      const idx = rowOff + (trim + sx) * 4;
      return [srcData[idx], srcData[idx + 1], srcData[idx + 2], srcData[idx + 3]];
    };

    for (let y = 0; y < h; y++) {
      const topAlpha = fadeH > 0 && y < fadeH ? 0.5 - 0.5 * Math.cos((Math.PI * (y + 0.5)) / fadeH) : 1;
      const rowOffSrc = y * rawW * 4;
      const rowOffOut = y * totalW * 4;

      for (let x = 0; x < totalW; x++) {
        // Distance to nearest join seam (x = 0/totalW or x = halfW)
        const dMid = Math.abs(x - halfW);
        const dEdge = Math.min(x, totalW - x);
        const dSeam = Math.min(dMid, dEdge);
        const di = rowOffOut + x * 4;

        if (dSeam < softHalf) {
          // Gentle horizontal cosine softening right over the join erases sharp butterfly fold lines
          const u = 1 - dSeam / softHalf; // 1 at seam, 0 at cushion edge
          const blend = 0.5 - 0.5 * Math.cos(u * Math.PI);
          const span = Math.max(2, Math.round(blend * softHalf * 0.55));
          const c0 = sampleMirrored(rowOffSrc, x);
          const cL = sampleMirrored(rowOffSrc, x - span);
          const cR = sampleMirrored(rowOffSrc, x + span);
          const wSoft = blend * 0.58;
          const wCenter = 1 - wSoft;
          const avgR = (cL[0] + cR[0]) * 0.5;
          const avgG = (cL[1] + cR[1]) * 0.5;
          const avgB = (cL[2] + cR[2]) * 0.5;
          const avgA = (cL[3] + cR[3]) * 0.5;
          out[di] = Math.round(c0[0] * wCenter + avgR * wSoft);
          out[di + 1] = Math.round(c0[1] * wCenter + avgG * wSoft);
          out[di + 2] = Math.round(c0[2] * wCenter + avgB * wSoft);
          out[di + 3] = Math.round((c0[3] * wCenter + avgA * wSoft) * topAlpha);
        } else {
          const sx = x < halfW ? x : totalW - 1 - x;
          const si = rowOffSrc + (trim + sx) * 4;
          out[di] = srcData[si];
          out[di + 1] = srcData[si + 1];
          out[di + 2] = srcData[si + 2];
          out[di + 3] = Math.round(srcData[si + 3] * topAlpha);
        }
      }
    }

    octx.putImageData(outImg, 0, 0);
    return outCanvas;
  }

  private scheduleDeferred(ms: number, fn: () => void): void {
    const id = window.setTimeout(() => {
      if (!this.disposed) fn();
    }, ms);
    this.deferredTimers.push(id);
  }

  private emitLoadProgress(): void {
    if (!this.onLoadChange || this.disposed) return;
    const activeSkyReady = this.mode === 'breeze'
      ? Boolean(this.breezeSkyStrip)
      : Boolean(this.classicSkyStrip);
    const stoneReady = this.isImgReady(this.limestoneImg);
    const f0 = Boolean(this.kingfisherFrames[0]);
    const f1 = Boolean(this.kingfisherFrames[1]);
    const f2 = Boolean(this.kingfisherFrames[2]);
    const doneCount =
      (activeSkyReady ? 1 : 0) +
      (stoneReady ? 1 : 0) +
      (f0 ? 1 : 0) +
      (f1 ? 1 : 0) +
      (f2 ? 1 : 0);
    const progress = doneCount / 5;
    const ready = doneCount === 5;
    if (progress !== this.lastLoadProgress || ready !== this.lastLoadReady) {
      this.lastLoadProgress = progress;
      this.lastLoadReady = ready;
      this.onLoadChange(progress, ready);
    }
  }

  private loadPhotoAssets(): void {
    const isCompactScreen = this.w < 768;
    // Keep full crisp 4K coastal sharpness on both phone and PC — all heavy baking completes behind the splash screen
    const skyHalfW = isCompactScreen ? 960 : 1280;

    const loadBaked = (
      src: string,
      assignImg: (img: HTMLImageElement) => void,
      assignStrip?: (strip: HTMLCanvasElement) => void,
      halfMaxW = skyHalfW,
      featherTopRatio = 0,
      highPriority = false
    ) => {
      const stripKey = `${src}|pp|${halfMaxW}|${featherTopRatio}`;
      const cachedImg = PHOTO_CACHE.images.get(src);
      const cachedStrip = PHOTO_CACHE.strips.get(stripKey);
      const scheduleBake = (img: HTMLImageElement) => {
        if (!assignStrip) {
          this.emitLoadProgress();
          return;
        }
        if (!img.naturalWidth) return;
        const existing = PHOTO_CACHE.strips.get(stripKey);
        if (existing) {
          assignStrip(existing);
          this.emitLoadProgress();
          return;
        }
        this.enqueueBakeTask(() => {
          if (this.disposed || !img.naturalWidth) return;
          const done = PHOTO_CACHE.strips.get(stripKey);
          const baked = done ?? this.bakeSeamlessStrip(img, halfMaxW, featherTopRatio);
          PHOTO_CACHE.strips.set(stripKey, baked);
          assignStrip(baked);
          this.emitLoadProgress();
        });
      };

      if (cachedImg) {
        assignImg(cachedImg);
        if (cachedStrip && assignStrip) {
          assignStrip(cachedStrip);
        } else if (cachedImg.complete && cachedImg.naturalWidth) {
          scheduleBake(cachedImg);
        } else if (assignStrip) {
          cachedImg.addEventListener('load', () => {
            if (!this.disposed) scheduleBake(cachedImg);
          }, { once: true });
        }
        return;
      }

      const img = new Image();
      img.decoding = 'async';
      if (highPriority && 'fetchPriority' in img) {
        (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = 'high';
      }
      PHOTO_CACHE.images.set(src, img);
      assignImg(img);
      const onReady = () => {
        if (!this.disposed && img.naturalWidth) scheduleBake(img);
      };
      img.onload = onReady;
      img.src = src;
      if (img.complete && img.naturalWidth) {
        onReady();
      }
    };

    const loadBirdFrame = (src: string, idx: number, highPriority: boolean) => {
      const cachedFrame = PHOTO_CACHE.birdFrames.get(src);
      if (cachedFrame) {
        this.kingfisherFrames[idx] = cachedFrame;
        return;
      }
      const cachedImg = PHOTO_CACHE.images.get(src);
      const img = cachedImg ?? new Image();
      const scheduleExtract = () => {
        if (this.disposed || !img.naturalWidth) return;
        const existing = PHOTO_CACHE.birdFrames.get(src);
        if (existing) {
          this.kingfisherFrames[idx] = existing;
          this.emitLoadProgress();
          return;
        }
        this.enqueueBakeTask(() => {
          if (this.disposed || !img.naturalWidth) return;
          const done = PHOTO_CACHE.birdFrames.get(src);
          const cutout = done ?? this.extractChromaCutout(img);
          PHOTO_CACHE.birdFrames.set(src, cutout);
          this.kingfisherFrames[idx] = cutout;
          this.emitLoadProgress();
        });
      };
      if (!cachedImg) {
        img.decoding = 'async';
        if (highPriority && 'fetchPriority' in img) {
          (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = 'high';
        }
        PHOTO_CACHE.images.set(src, img);
        img.onload = scheduleExtract;
        img.src = src;
      }
      if (img.complete && img.naturalWidth) {
        scheduleExtract();
      } else if (cachedImg) {
        img.addEventListener('load', scheduleExtract, { once: true });
      }
    };

    // Tier 1 (Immediate high-priority): active mode continuous sky+ocean photo, mid bird pose, limestone, then remaining bird poses
    const startClassic = this.mode === 'classic';
    if (startClassic) {
      loadBaked(classicSkyUrl, (img) => { this.classicSkyImg = img; }, (strip) => { this.classicSkyStrip = strip; }, skyHalfW, 0, true);
    } else {
      loadBaked(breezeSkyUrl, (img) => { this.breezeSkyImg = img; }, (strip) => { this.breezeSkyStrip = strip; }, skyHalfW, 0, true);
    }
    loadBirdFrame(kingfisherMidUrl, 1, true);
    loadBaked(limestoneUrl, (img) => { this.limestoneImg = img; }, undefined, skyHalfW, 0, true);
    loadBirdFrame(kingfisherUpUrl, 0, true);
    loadBirdFrame(kingfisherDownUrl, 2, true);
    this.emitLoadProgress();

    // Tier 2 (Quiet idle preload right after first paint): alternate mode sky so Classic <-> Breeze stays instant
    // (Day -> Evening Sunset -> Moonlit Night all grade inside this SAME continuous scene — zero extra downloads!)
    this.scheduleDeferred(420, () => {
      if (startClassic) {
        loadBaked(breezeSkyUrl, (img) => { this.breezeSkyImg = img; }, (strip) => { this.breezeSkyStrip = strip; }, skyHalfW, 0, false);
      } else {
        loadBaked(classicSkyUrl, (img) => { this.classicSkyImg = img; }, (strip) => { this.classicSkyStrip = strip; }, skyHalfW, 0, false);
      }
    });
  }

  /**
   * Studio-grade soft chroma-key + magenta edge despill extractor.
   * Uses min(R - G, B - G) so cobalt blues, turquoises, rufous oranges,
   * dark beak, and white throat/catchlight stay 100% intact while pure
   * #FF00FF studio background dissolves into a crisp feathered alpha matte.
   */
  private extractChromaCutout(img: HTMLImageElement): HTMLCanvasElement {
    const maxW = 1024;
    const ratio = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
    const w = Math.max(1, Math.round(img.naturalWidth * ratio));
    const h = Math.max(1, Math.round(img.naturalHeight * ratio));

    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d', { willReadFrequently: true });
    if (!octx) return off;

    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(img, 0, 0, w, h);

    const imgData = octx.getImageData(0, 0, w, h);
    const data = imgData.data;

    const keyLow = 20;   // <= 20: 100% opaque real plumage
    const keyHigh = 86;  // >= 86: 100% transparent background
    const range = keyHigh - keyLow;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      const magentaScore = Math.min(r - g, b - g);
      if (magentaScore >= keyHigh) {
        data[i + 3] = 0;
        continue;
      }

      if (magentaScore > keyLow) {
        // Smoothstep anti-aliased edge feathering across individual feather barbs
        const u = (keyHigh - magentaScore) / range;
        const smooth = u * u * (3 - 2 * u);
        data[i + 3] = Math.round(smooth * 255);
      }

      // Clean magenta spill on edge pixels without distorting genuine cobalt/orange plumage
      if (magentaScore > 6) {
        const spill = Math.min(1, (magentaScore - 6) / 68);
        // Pull red channel back cleanly toward max(g, ...) on pink-fringed rims
        const targetR = g + Math.max(0, r - b) * 0.65;
        data[i] = Math.round(r + (Math.min(r, targetR) - r) * spill);
        // Pull excess magenta blue back only if pixel isn't clearly blue feathering
        if (r >= b * 0.85) {
          const targetB = g + Math.max(0, b - r) * 0.5;
          data[i + 2] = Math.round(b + (Math.min(b, targetB) - b) * spill * 0.85);
        }
      }
    }

    octx.putImageData(imgData, 0, 0);
    return off;
  }

  private isImgReady(img: HTMLImageElement | null): img is HTMLImageElement {
    return Boolean(img && img.complete && img.naturalWidth > 0);
  }

  private createBirdState(): BirdState {
    const startX = this.getBirdAnchorX();
    const startY = this.seaY * 0.45;
    return {
      x: startX,
      y: startY,
      vy: 0,
      angle: 0,
      targetAngle: 0,
      wingPhase: 0,
      wingFlapBoost: 0,
      squashX: 1,
      squashY: 1,
      crestLag: 0,
      blinkTimer: 2.4 + Math.random() * 2.5,
      blinking: false,
      stunned: false,
      shimmer: 0,
      trail: [],
      trailAccum: 0,
    };
  }

  private getBirdAnchorX(): number {
    // Keep bird comfortably left-of-center with wide forward sightline
    return clamp(this.w * 0.27, 96, 360);
  }

  private getBestScore(): number {
    return this.mode === 'breeze' ? this.bestBreeze : this.bestClassic;
  }

  private setBestScore(val: number): void {
    if (this.mode === 'breeze') {
      this.bestBreeze = val;
      safeWrite(STORAGE_BEST_BREEZE, String(val));
    } else {
      this.bestClassic = val;
      safeWrite(STORAGE_BEST_CLASSIC, String(val));
    }
  }

  private getPhysics() {
    const s = this.scale;
    if (this.mode === 'breeze') {
      const ramp = Math.min(this.score / 60, 1);
      return {
        gravityUp: 820 * s,
        gravityDown: 610 * s,
        flapVy: -335 * s,
        maxFall: 350 * s,
        speed: (175 + ramp * 55) * s,
        gapSize: (232 - ramp * 44) * s,
        spawnDist: (360 - ramp * 22) * s,
        driftStartScore: 16,
      };
    }
    const ramp = Math.min(this.score / 55, 1);
    return {
      gravityUp: 980 * s,
      gravityDown: 760 * s,
      flapVy: -365 * s,
      maxFall: 430 * s,
      speed: (204 + ramp * 68) * s,
      gapSize: (208 - ramp * 46) * s,
      spawnDist: (342 - ramp * 24) * s,
      driftStartScore: 10,
    };
  }

  // --- Public API for thin React shell ---

  public startGame(): void {
    this.audio.unlock();
    this.audio.playClick();
    this.beginReadyRun();
  }

  public restartGame(): void {
    this.audio.unlock();
    this.audio.playClick();
    this.beginReadyRun();
  }

  public returnToTitle(): void {
    this.audio.unlock();
    this.audio.playClick();
    this.phase = 'TITLE';
    this.score = 0;
    this.coinsRun = 0;
    this.streak = 0;
    this.isNewBest = false;
    this.hitstopTimer = 0;
    this.shakeTime = 0;
    this.flashAlpha = 0;
    this.splashTriggered = false;
    this.obstacles = [];
    this.coins = [];
    this.particles = [];
    this.feathers = [];
    this.callouts = [];
    this.bird = this.createBirdState();
    this.targetSkyProgress = 0;
    this.seedInitialTitleObstacles();
    this.audio.setAmbientIntensity(0.25);
    this.emitHud(true);
  }

  public setMode(mode: DifficultyMode): void {
    if (this.mode === mode) return;
    this.audio.unlock();
    this.audio.playClick();
    this.mode = mode;
    safeWrite(STORAGE_MODE, mode);
    if (this.phase === 'TITLE') {
      // Smoothly ease toward Daytime only if currently near Day; never hard-snap mid-Sunset/Night!
      this.titleCycleStart = this.elapsed;
      this.targetSkyProgress = 0;
    }
    this.emitHud(true);
  }

  public toggleMute(): boolean {
    this.audio.unlock();
    const muted = this.audio.toggleMute();
    safeWrite(STORAGE_MUTED, String(muted));
    if (!muted) {
      this.audio.playClick();
    }
    this.emitHud(true);
    return muted;
  }

  public togglePause(): void {
    if (this.phase === 'PLAYING' || this.phase === 'READY') {
      this.audio.playClick();
      this.prePausePhase = this.phase;
      this.phase = 'PAUSED';
      this.audio.setAmbientIntensity(0.15);
      this.emitHud(true);
    } else if (this.phase === 'PAUSED') {
      this.audio.playClick();
      this.phase = this.prePausePhase === 'READY' ? 'READY' : 'PLAYING';
      this.lastTs = performance.now();
      this.audio.setAmbientIntensity(this.phase === 'READY' ? 0.5 : 0.8);
      this.emitHud(true);
    }
  }

  public triggerPrimaryAction(): void {
    this.audio.unlock();
    if (this.phase === 'TITLE') {
      this.beginReadyRun();
      return;
    }
    if (this.phase === 'READY') {
      this.phase = 'PLAYING';
      this.performFlap();
      this.audio.setAmbientIntensity(0.85);
      this.emitHud(true);
      return;
    }
    if (this.phase === 'PLAYING') {
      // Immediate zero-latency flap so taps & Space feel ultra-responsive
      this.performFlap();
      this.inputBufferTimer = 0;
      return;
    }
    if (this.phase === 'GAME_OVER' && this.deathLockTimer <= 0) {
      this.beginReadyRun();
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    for (const id of this.deferredTimers) {
      window.clearTimeout(id);
    }
    this.deferredTimers.length = 0;
    this.bakeQueue.length = 0;
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.audio.dispose();
  }

  // --- Events ---

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('blur', this.handleBlur);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
  }

  private handleResize = (): void => {
    this.resize();
  };

  private handleBlur = (): void => {
    // Auto-pause active flights so tab switching never causes unfair collisions
    if (this.phase === 'PLAYING') {
      this.prePausePhase = 'PLAYING';
      this.phase = 'PAUSED';
      this.audio.setAmbientIntensity(0.15);
      this.emitHud(true);
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    if (this.phase === 'READY' || this.phase === 'PLAYING') {
      this.triggerPrimaryAction();
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    const code = e.code;

    if (code === 'KeyM') {
      this.toggleMute();
      return;
    }

    if (code === 'Escape' || code === 'KeyP') {
      if (this.phase === 'PLAYING' || this.phase === 'READY' || this.phase === 'PAUSED') {
        e.preventDefault();
        this.togglePause();
      }
      return;
    }

    if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW') {
      e.preventDefault();
      if (this.phase === 'PAUSED') {
        this.togglePause();
        return;
      }
      this.triggerPrimaryAction();
      return;
    }

    if (code === 'Enter') {
      if (this.phase === 'TITLE' || (this.phase === 'GAME_OVER' && this.deathLockTimer <= 0)) {
        e.preventDefault();
        this.beginReadyRun();
      } else if (this.phase === 'PAUSED') {
        e.preventDefault();
        this.togglePause();
      }
    }
  };

  private resize(): void {
    const parent = this.canvas.parentElement;
    const rectW = parent ? parent.clientWidth : window.innerWidth;
    const rectH = parent ? parent.clientHeight : window.innerHeight;
    this.w = Math.max(320, rectW);
    this.h = Math.max(420, rectH);
    // Crisp retina DPR (1.75 on phones, 2 on desktops) cuts mobile GPU fill-rate heavily with zero visible blur
    const maxDpr = this.w < 768 ? 1.75 : 2;
    this.dpr = Math.min(window.devicePixelRatio || 1, maxDpr);

    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;

    // Balanced scale: consistent jump & column ratios across portrait phones and wide desktops
    this.scale = clamp(this.h / 760, 0.72, 1.24);
    this.seaY = this.h * 0.865;

    if (this.bird) {
      this.bird.x = this.getBirdAnchorX();
      this.bird.y = clamp(this.bird.y, 48 * this.scale, this.seaY - 40 * this.scale);
    }
  }

  // --- Initialization & Spawning ---

  private initScenery(): void {
    this.clouds = [];
    for (let i = 0; i < 8; i++) {
      this.clouds.push(this.makeCloud((i / 8) * (this.w + 360) - 140, i % 2 === 0 ? 0 : 1));
    }

    this.distantBirds = [];
    for (let i = 0; i < 6; i++) {
      this.distantBirds.push({
        x: Math.random() * this.w,
        yRatio: 0.14 + Math.random() * 0.36,
        speed: 18 + Math.random() * 24,
        scale: 0.6 + Math.random() * 0.65,
        phase: Math.random() * Math.PI * 2,
        flapRate: 4.5 + Math.random() * 2.2,
      });
    }

    this.islands = [];
    let ix = -80;
    for (let i = 0; i < 6; i++) {
      const width = 260 + Math.random() * 220;
      const hasLighthouse = i % 3 === 1;
      const hasVillage = !hasLighthouse && i % 2 === 0;
      const cypressOffsets: number[] = [];
      const treeCount = 3 + Math.floor(Math.random() * 4);
      for (let t = 0; t < treeCount; t++) {
        cypressOffsets.push(0.18 + Math.random() * 0.64);
      }
      this.islands.push({
        x: ix,
        width,
        height: 85 + Math.random() * 90,
        seed: i * 17.3,
        hasLighthouse,
        hasVillage,
        cypressOffsets,
      });
      ix += width * 0.85 + 90 + Math.random() * 110;
    }

    this.sailboats = [
      { x: this.w * 0.35, scale: 0.82, speed: 12, sailColor: '#F6EFE2', phase: 0.4 },
      { x: this.w * 0.78, scale: 1.05, speed: 16, sailColor: '#D67C5E', phase: 2.1 },
    ];

    this.stars = [];
    for (let i = 0; i < 72; i++) {
      this.stars.push({
        x: Math.random(),
        y: Math.random() * 0.68,
        size: 0.9 + Math.random() * 1.9,
        phase: Math.random() * Math.PI * 2,
        speed: 1.1 + Math.random() * 2.2,
      });
    }

    this.windStreaks = [];
    for (let i = 0; i < 7; i++) {
      this.windStreaks.push({
        x: Math.random() * this.w,
        y: this.h * (0.12 + Math.random() * 0.66),
        len: 46 + Math.random() * 68,
        speed: 90 + Math.random() * 120,
        alpha: 0.08 + Math.random() * 0.14,
      });
    }

    const moteColors = ['#FFFDF2', '#FFE8D2', '#D8F5EE', '#FFF6CC'];
    this.breezeMotes = [];
    for (let i = 0; i < 18; i++) {
      this.breezeMotes.push({
        x: Math.random() * this.w,
        y: this.h * (0.08 + Math.random() * 0.72),
        size: 2.2 + Math.random() * 2.8,
        speed: 24 + Math.random() * 34,
        phase: Math.random() * Math.PI * 2,
        color: moteColors[i % moteColors.length],
      });
    }
  }

  private makeCloud(x: number, layer: 0 | 1): Cloud {
    const puffs: CloudPuff[] = [];
    if (layer === 0) {
      // High sunlit wispy cirrus bank
      const count = 9 + Math.floor(Math.random() * 4);
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1) - 0.5;
        puffs.push({
          dx: t * 185 + (Math.random() - 0.5) * 26,
          dy: Math.sin(t * Math.PI * 1.4) * 6 + (Math.random() - 0.5) * 9,
          rx: 28 + (1 - Math.abs(t)) * 32 + Math.random() * 14,
          ry: 7 + (1 - Math.abs(t)) * 6 + Math.random() * 4,
        });
      }
    } else {
      // Volumetric billowing cumulus cloud with broad flat-ish base + soaring sunlit towers
      const baseCount = 6;
      for (let i = 0; i < baseCount; i++) {
        const t = i / (baseCount - 1) - 0.5;
        puffs.push({
          dx: t * 150 + (Math.random() - 0.5) * 16,
          dy: 8 + (Math.random() - 0.5) * 4,
          rx: 34 + (1 - Math.abs(t) * 0.7) * 20 + Math.random() * 10,
          ry: 16 + (1 - Math.abs(t) * 0.5) * 8 + Math.random() * 5,
        });
      }
      // Mid billowing body
      const midCount = 5;
      for (let i = 0; i < midCount; i++) {
        const t = i / (midCount - 1) - 0.5;
        const arch = 1 - Math.abs(t) * 1.3;
        puffs.push({
          dx: t * 106 + (Math.random() - 0.5) * 18,
          dy: -6 - Math.max(0, arch) * 14 + (Math.random() - 0.5) * 6,
          rx: 26 + Math.max(0, arch) * 18 + Math.random() * 10,
          ry: 18 + Math.max(0, arch) * 12 + Math.random() * 6,
        });
      }
      // Towering sunlit crown domes
      const topCount = 3;
      for (let i = 0; i < topCount; i++) {
        const t = (i / (topCount - 1) - 0.5) * 0.75;
        const arch = 1 - Math.abs(t) * 1.5;
        puffs.push({
          dx: t * 84 + (Math.random() - 0.5) * 14,
          dy: -22 - Math.max(0, arch) * 18 + (Math.random() - 0.5) * 5,
          rx: 22 + Math.max(0, arch) * 16 + Math.random() * 8,
          ry: 19 + Math.max(0, arch) * 13 + Math.random() * 6,
        });
      }
    }
    return {
      x,
      yRatio: layer === 0 ? 0.08 + Math.random() * 0.19 : 0.17 + Math.random() * 0.23,
      scale: layer === 0 ? 0.8 + Math.random() * 0.42 : 0.82 + Math.random() * 0.5,
      speed: layer === 0 ? 9 + Math.random() * 5 : 19 + Math.random() * 11,
      puffs,
      layer,
    };
  }

  private seedInitialTitleObstacles(): void {
    this.obstacles = [];
    this.coins = [];
    this.obstacleCounter = 0;
    const phys = this.getPhysics();
    let x = this.w * 0.58;
    while (x < this.w + 340 * this.scale) {
      this.spawnObstacleAt(x, phys.gapSize, false);
      x += phys.spawnDist * 1.08;
    }
  }

  private beginReadyRun(): void {
    this.phase = 'READY';
    this.score = 0;
    this.coinsRun = 0;
    this.streak = 0;
    this.isNewBest = false;
    this.obstacleCounter = 0;
    this.hitstopTimer = 0;
    this.shakeTime = 0;
    this.shakeMag = 0;
    this.flashAlpha = 0;
    this.inputBufferTimer = 0;
    this.splashTriggered = false;
    this.deathLockTimer = 0;
    this.targetSkyProgress = this.skyProgress;

    this.obstacles = [];
    this.coins = [];
    this.particles = [];
    this.feathers = [];
    this.callouts = [];
    this.bird = this.createBirdState();
    this.bird.y = this.seaY * 0.44;

    // Seed first columns generously far ahead for a calm opening beat
    const phys = this.getPhysics();
    const firstX = Math.max(this.bird.x + 420 * this.scale, this.w * 0.72);
    this.spawnObstacleAt(firstX, phys.gapSize, false);
    this.spawnObstacleAt(firstX + phys.spawnDist, phys.gapSize, false);

    this.audio.setAmbientIntensity(0.5);
    this.emitHud(true);
  }

  private makeIvy(count: number, width: number, seed: number): IvyStrand[] {
    const strands: IvyStrand[] = [];
    for (let i = 0; i < count; i++) {
      const frac = 0.14 + ((i + 0.35 + Math.sin(seed + i * 3.1) * 0.18) / count) * 0.72;
      strands.push({
        offsetX: clamp(frac, 0.1, 0.9) * width,
        length: (28 + Math.abs(Math.sin(seed * 1.7 + i * 2.3)) * 52) * this.scale,
        phase: Math.random() * Math.PI * 2,
        leaves: 3 + Math.floor(Math.random() * 4),
      });
    }
    return strands;
  }

  private spawnObstacleAt(x: number, gapSize: number, allowCoins: boolean): void {
    this.obstacleCounter += 1;
    const width = 76 * this.scale;
    const minTop = 98 * this.scale + gapSize * 0.5;
    const maxBottom = this.seaY - 96 * this.scale - gapSize * 0.5;
    const prev = this.obstacles[this.obstacles.length - 1];

    // Smooth vertical stepping so consecutive gaps are always physically fair and rhythmic
    let gapY: number;
    if (prev) {
      const maxDelta = 158 * this.scale;
      const target = prev.baseGapY + (Math.random() * 2 - 1) * maxDelta;
      gapY = clamp(target, minTop, maxBottom);
      // Avoid flat boring repetition
      if (Math.abs(gapY - prev.baseGapY) < 28 * this.scale) {
        gapY = clamp(
          prev.baseGapY + (prev.baseGapY > (minTop + maxBottom) * 0.5 ? -72 : 72) * this.scale,
          minTop,
          maxBottom
        );
      }
    } else {
      gapY = this.seaY * 0.45 + (Math.random() - 0.5) * 90 * this.scale;
      gapY = clamp(gapY, minTop, maxBottom);
    }

    const phys = this.getPhysics();
    const isMilestone = allowCoins && this.obstacleCounter > 0 && this.obstacleCounter % 10 === 0;
    const canDrift =
      allowCoins && !isMilestone && this.obstacleCounter >= phys.driftStartScore && Math.random() < 0.32;
    const driftAmp = canDrift ? (20 + Math.random() * 20) * this.scale : 0;
    const clampedBase = canDrift ? clamp(gapY, minTop + driftAmp, maxBottom - driftAmp) : gapY;

    const stoneSeed = this.obstacleCounter * 13.7;
    const obs: Obstacle = {
      id: this.obstacleCounter,
      x,
      width,
      baseGapY: clampedBase,
      gapY: clampedBase,
      gapSize,
      scored: false,
      isMilestone,
      milestoneTriggered: false,
      bannerColor: BANNER_COLORS[this.obstacleCounter % BANNER_COLORS.length],
      driftAmp,
      driftSpeed: 1.05 + Math.random() * 0.55,
      driftPhase: Math.random() * Math.PI * 2,
      ivyTop: this.makeIvy(2, width, stoneSeed),
      ivyBottom: this.makeIvy(2, width, stoneSeed + 5),
      stoneSeed,
    };
    this.obstacles.push(obs);

    // Optional risk-reward Sun Coin inside selected gaps
    if (allowCoins && !isMilestone && this.obstacleCounter >= 2 && Math.random() < 0.48) {
      const offsetY = (Math.random() - 0.5) * gapSize * 0.34;
      this.coins.push({
        x: x + width * 0.5,
        y: clampedBase + offsetY,
        baseY: clampedBase + offsetY,
        bobPhase: Math.random() * Math.PI * 2,
        collected: false,
        collectAnim: 0,
        radius: 14 * this.scale,
      });
    }
  }

  // --- Gameplay Actions & FX ---

  private performFlap(): void {
    const phys = this.getPhysics();
    this.bird.vy = phys.flapVy;
    this.bird.wingFlapBoost = 1;
    this.bird.wingPhase = 0;
    this.bird.squashX = 0.9;
    this.bird.squashY = 1.14;
    this.bird.crestLag = 1;
    this.audio.playFlap();

    // Crisp airy wing-puff particles underneath bird
    for (let i = 0; i < 4; i++) {
      this.particles.push({
        x: this.bird.x - (8 + Math.random() * 12) * this.scale,
        y: this.bird.y + (6 + Math.random() * 10) * this.scale,
        vx: (-60 - Math.random() * 75) * this.scale,
        vy: (35 + Math.random() * 65) * this.scale,
        size: (4 + Math.random() * 5) * this.scale,
        rot: 0,
        vRot: 0,
        life: 0.32 + Math.random() * 0.16,
        maxLife: 0.48,
        color: 'rgba(255, 252, 244, 0.72)',
        kind: 'puff',
        gravity: -40 * this.scale,
        drag: 2.8,
      });
    }
  }

  private triggerCollision(hitGround: boolean): void {
    if (this.phase === 'DYING' || this.phase === 'GAME_OVER') return;
    this.phase = 'DYING';
    this.bird.stunned = true;
    this.deathLockTimer = 0.45;
    this.hitstopTimer = hitGround ? 0.04 : 0.06;
    this.shakeTime = 0.34;
    this.shakeMag = 11 * this.scale;
    this.flashAlpha = 0.24;

    if (!hitGround) {
      this.audio.playHit();
      this.bird.vy = -195 * this.scale;
    }

    // Burst of vivid kingfisher feathers
    const featherPalette = [
      { base: '#1E6E9E', tip: '#0F3654' },
      { base: '#2EA3BF', tip: '#185A75' },
      { base: '#E47E3A', tip: '#A84722' },
      { base: '#FBF5E8', tip: '#D5C3A8' },
    ];
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (90 + Math.random() * 210) * this.scale;
      const c = featherPalette[i % featherPalette.length];
      this.feathers.push({
        x: this.bird.x,
        y: this.bird.y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 60 * this.scale,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 8,
        swayPhase: Math.random() * Math.PI * 2,
        length: (9 + Math.random() * 9) * this.scale,
        color: c.base,
        tipColor: c.tip,
        life: 1.5 + Math.random() * 0.9,
        maxLife: 2.4,
      });
    }

    if (hitGround) {
      this.triggerWaterSplash(this.bird.x);
      this.finalizeGameOver();
    } else {
      this.audio.setAmbientIntensity(0.25);
      this.emitHud(true);
    }
  }

  private triggerWaterSplash(x: number): void {
    if (this.splashTriggered) return;
    this.splashTriggered = true;
    this.audio.playSplash();
    this.shakeTime = Math.max(this.shakeTime, 0.2);
    this.shakeMag = Math.max(this.shakeMag, 6 * this.scale);

    for (let i = 0; i < 18; i++) {
      const spread = (i / 17 - 0.5) * 2;
      this.particles.push({
        x: x + spread * 14 * this.scale,
        y: this.seaY,
        vx: spread * (135 + Math.random() * 75) * this.scale,
        vy: -(160 + (1 - Math.abs(spread) * 0.6) * 190 + Math.random() * 80) * this.scale,
        size: (3.5 + Math.random() * 5) * this.scale,
        rot: 0,
        vRot: 0,
        life: 0.55 + Math.random() * 0.35,
        maxLife: 0.9,
        color: i % 3 === 0 ? '#FFFFFF' : rgbCss(this.currentPalette.seaHighlight),
        kind: 'drop',
        gravity: 780 * this.scale,
        drag: 0.6,
      });
    }
    this.particles.push({
      x,
      y: this.seaY + 2 * this.scale,
      vx: 0,
      vy: 0,
      size: 16 * this.scale,
      rot: 0,
      vRot: 0,
      life: 0.45,
      maxLife: 0.45,
      color: '#FFFFFF',
      kind: 'ring',
      gravity: 0,
      drag: 0,
    });
  }

  private finalizeGameOver(): void {
    this.phase = 'GAME_OVER';
    this.deathLockTimer = Math.max(this.deathLockTimer, 0.38);
    if (this.score > this.getBestScore()) {
      this.setBestScore(this.score);
      this.isNewBest = true;
    }
    this.audio.setAmbientIntensity(0.18);
    this.emitHud(true);
  }

  private burstMilestoneConfetti(x: number, y: number): void {
    const colors = ['#F7C957', '#DF6D4B', '#FBF5E8', '#52B6C4', '#E59A38'];
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (95 + Math.random() * 210) * this.scale;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 90 * this.scale,
        size: (4 + Math.random() * 5) * this.scale,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 12,
        life: 0.9 + Math.random() * 0.6,
        maxLife: 1.5,
        color: colors[i % colors.length],
        kind: 'confetti',
        gravity: 340 * this.scale,
        drag: 1.8,
      });
    }
  }

  // --- Main Simulation Loop ---

  private loop = (ts: number): void => {
    if (this.disposed) return;
    const rawDt = (ts - this.lastTs) / 1000;
    this.lastTs = ts;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    this.update(dt);
    this.render();

    this.rafId = requestAnimationFrame(this.loop);
  };

  private update(dt: number): void {
    if (this.phase === 'PAUSED') return;

    this.elapsed += dt;

    if (this.deathLockTimer > 0) {
      this.deathLockTimer -= dt;
    }

    if (this.flashAlpha > 0) {
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.4);
    }

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }

    // Brief freeze frame on heavy impacts while keeping ambient screen shake active
    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      return;
    }

    // Slow cinematic time-of-day cycle: each phase (Day -> Evening Sunset -> Night) holds 60s, then crossfades over 15s
    if (this.phase === 'TITLE' || this.phase === 'READY' || this.phase === 'PLAYING') {
      const PHASE_DURATION_SEC = 75;
      this.skyProgress += dt / PHASE_DURATION_SEC;
      this.targetSkyProgress = this.skyProgress;
    }
    const { warpedPhase } = this.getTimeOfDayState();
    const palProgress = warpedPhase <= 1 ? warpedPhase : warpedPhase <= 2 ? 1 + (warpedPhase - 1) * 2 : 3 + (warpedPhase - 2);
    const desiredPalette = getPaletteAtProgress(palProgress, this.mode);
    // Smooth live crossfade when switching Classic <-> Breeze or cycling Day/Evening/Night
    this.currentPalette = blendPalettes(this.currentPalette, desiredPalette, Math.min(1, dt * 4.5));
    const targetModeBlend = this.mode === 'breeze' ? 1 : 0;
    this.modeBlend += (targetModeBlend - this.modeBlend) * Math.min(1, dt * 3.8);
    if (this.phase === 'TITLE' || this.phase === 'PLAYING') {
      this.emitHud(false);
    }

    const phys = this.getPhysics();
    const isMovingWorld = this.phase === 'TITLE' || this.phase === 'READY' || this.phase === 'PLAYING';
    const worldSpeed = isMovingWorld
      ? this.phase === 'TITLE'
        ? phys.speed * 0.68
        : this.phase === 'READY'
          ? phys.speed * 0.52
          : phys.speed
      : 0;

    this.worldScroll += worldSpeed * dt;

    // Scenery updates
    this.updateScenery(dt, worldSpeed);
    this.updateParticles(dt, worldSpeed);
    this.updateFeathers(dt);
    this.updateCallouts(dt);

    // State-specific simulation
    if (this.phase === 'TITLE') {
      this.updateTitleAutopilot(dt, worldSpeed, phys.gapSize, phys.spawnDist);
    } else if (this.phase === 'READY') {
      this.updateReadyHover(dt, worldSpeed);
    } else if (this.phase === 'PLAYING') {
      this.updatePlaying(dt, phys);
    } else if (this.phase === 'DYING') {
      this.updateDying(dt, phys.gravityDown * 1.15);
    } else if (this.phase === 'GAME_OVER') {
      // Gentle bobbing wing idle decay & settled sea
      this.bird.wingFlapBoost *= Math.max(0, 1 - dt * 5);
    }

    this.updateBirdSecondaryMotion(dt, worldSpeed);
  }

  private updateScenery(dt: number, worldSpeed: number): void {
    for (const c of this.clouds) {
      c.x -= (c.speed + worldSpeed * (c.layer === 0 ? 0.04 : 0.09)) * dt;
      if (c.x < -220 * c.scale) {
        c.x = this.w + 180 * c.scale + Math.random() * 140;
        c.yRatio = c.layer === 0 ? 0.09 + Math.random() * 0.2 : 0.18 + Math.random() * 0.25;
      }
    }

    for (const b of this.distantBirds) {
      b.x -= (b.speed + worldSpeed * 0.12) * dt;
      b.phase += b.flapRate * dt;
      if (b.x < -40) {
        b.x = this.w + 40 + Math.random() * 160;
        b.yRatio = 0.14 + Math.random() * 0.34;
      }
    }

    for (const isl of this.islands) {
      isl.x -= worldSpeed * 0.16 * dt;
    }
    const maxIslandRight = this.islands.reduce((m, isl) => Math.max(m, isl.x + isl.width), 0);
    for (const isl of this.islands) {
      if (isl.x + isl.width < -120) {
        isl.x = Math.max(this.w + 60, maxIslandRight + 70 + Math.random() * 120);
      }
    }

    for (const sb of this.sailboats) {
      sb.x -= (sb.speed + worldSpeed * 0.2) * dt;
      sb.phase += dt * 1.8;
      if (sb.x < -80) {
        sb.x = this.w + 80 + Math.random() * 240;
      }
    }

    for (const ws of this.windStreaks) {
      ws.x -= (ws.speed + worldSpeed * 0.9) * dt;
      if (ws.x + ws.len < -20) {
        ws.x = this.w + 40 + Math.random() * 180;
        ws.y = this.h * (0.1 + Math.random() * 0.68);
      }
    }

    for (const m of this.breezeMotes) {
      m.phase += dt * 1.9;
      m.x -= (m.speed + worldSpeed * 0.25) * dt;
      m.y += Math.sin(m.phase) * 14 * dt;
      if (m.x < -16) {
        m.x = this.w + 16 + Math.random() * 60;
        m.y = this.h * (0.08 + Math.random() * 0.72);
      }
    }
  }

  private updateTitleAutopilot(dt: number, worldSpeed: number, gapSize: number, spawnDist: number): void {
    // Scroll decorative columns smoothly and morph gap width live when toggling Classic <-> Breeze
    for (const obs of this.obstacles) {
      obs.x -= worldSpeed * dt;
      obs.gapSize += (gapSize - obs.gapSize) * Math.min(1, dt * 4.5);
    }
    this.obstacles = this.obstacles.filter((o) => o.x + o.width > -120);
    const rightMost = this.obstacles.reduce((m, o) => Math.max(m, o.x), 0);
    if (rightMost < this.w + 180 * this.scale) {
      this.spawnObstacleAt(Math.max(this.w + 160 * this.scale, rightMost + spawnDist * 1.08), gapSize, false);
    }

    // Look ahead to upcoming obstacle gap center
    const upcoming = this.obstacles.find((o) => o.x + o.width > this.bird.x - 16 * this.scale);
    const targetY = upcoming ? upcoming.gapY + Math.sin(this.elapsed * 2.2) * 14 * this.scale : this.seaY * 0.44 + Math.sin(this.elapsed * 1.8) * 28 * this.scale;
    const diff = targetY - this.bird.y;
    this.bird.vy += diff * 8.5 * dt;
    this.bird.vy *= Math.max(0, 1 - dt * 3.8);
    this.bird.y += this.bird.vy * dt;
    this.bird.y = clamp(this.bird.y, 70 * this.scale, this.seaY - 68 * this.scale);

    // Subtle autopilot wingbeats when ascending
    if (this.bird.vy < -35 * this.scale) {
      this.bird.wingFlapBoost = Math.min(1, this.bird.wingFlapBoost + dt * 3.2);
    }
  }

  private updateReadyHover(dt: number, worldSpeed: number): void {
    this.bird.y = this.seaY * 0.44 + Math.sin(this.elapsed * 3.6) * 11 * this.scale;
    this.bird.vy = Math.cos(this.elapsed * 3.6) * 38 * this.scale;
    this.bird.targetAngle = clamp(this.bird.vy * 0.0018, -0.18, 0.18);
    // Keep columns softly idling ahead off-screen / waiting for first flap
    for (const obs of this.obstacles) {
      if (obs.x > this.bird.x + 360 * this.scale) {
        obs.x -= worldSpeed * 0.1 * dt;
      }
    }
  }

  private updatePlaying(dt: number, phys: ReturnType<WindwardEngine['getPhysics']>): void {
    // Handle buffered flap input cleanly
    if (this.inputBufferTimer > 0) {
      this.inputBufferTimer -= dt;
      this.performFlap();
      this.inputBufferTimer = 0;
    }

    // Asymmetric buoyant flight physics: crisp climb, airy apex hang-time, gentle controlled descent
    const absVy = Math.abs(this.bird.vy);
    const baseGravity = this.bird.vy < 0 ? phys.gravityUp : phys.gravityDown;
    const apexFactor = absVy < 95 * this.scale ? 0.62 : 1;
    this.bird.vy = Math.min(this.bird.vy + baseGravity * apexFactor * dt, phys.maxFall);
    this.bird.y += this.bird.vy * dt;

    // Gentle sky ceiling clamp so players never lose sight of the bird
    const ceiling = 26 * this.scale;
    if (this.bird.y < ceiling) {
      this.bird.y = ceiling;
      if (this.bird.vy < 0) this.bird.vy *= 0.2;
    }

    // Scroll & update obstacles
    for (const obs of this.obstacles) {
      obs.x -= phys.speed * dt;
      if (obs.driftAmp > 0) {
        obs.gapY = obs.baseGapY + Math.sin(this.elapsed * obs.driftSpeed + obs.driftPhase) * obs.driftAmp;
      }

      // Check score clearance
      if (!obs.scored && obs.x + obs.width * 0.55 < this.bird.x) {
        obs.scored = true;
        this.score += 1;
        if (obs.isMilestone && !obs.milestoneTriggered) {
          obs.milestoneTriggered = true;
          this.audio.playMilestone();
          this.burstMilestoneConfetti(this.bird.x + 28 * this.scale, obs.gapY);
          this.callouts.push({
            x: this.bird.x,
            y: this.bird.y - 38 * this.scale,
            vy: -55 * this.scale,
            text: `${this.score}!`,
            color: '#FFE082',
            life: 1.0,
            maxLife: 1.0,
            scale: 1.32,
          });
        } else {
          this.audio.playScore(this.score);
        }
        this.emitHud(false);
      }
    }

    // Spawn next obstacle cleanly
    this.obstacles = this.obstacles.filter((o) => o.x + o.width > -120);
    const rightMost = this.obstacles.reduce((m, o) => Math.max(m, o.x), 0);
    if (rightMost < this.w + 180 * this.scale) {
      this.spawnObstacleAt(rightMost + phys.spawnDist, phys.gapSize, true);
    }

    // Coins update & pickup + forgiving inner core hitbox
    const birdR = 12 * this.scale;
    for (const coin of this.coins) {
      coin.x -= phys.speed * dt;
      coin.bobPhase += dt * 3.4;
      coin.y = coin.baseY + Math.sin(coin.bobPhase) * 6 * this.scale;
      if (coin.collected) {
        coin.collectAnim += dt * 4.5;
        continue;
      }
      const dx = coin.x - this.bird.x;
      const dy = coin.y - this.bird.y;
      const hitDist = birdR + coin.radius + 6 * this.scale;
      if (dx * dx + dy * dy <= hitDist * hitDist) {
        coin.collected = true;
        this.coinsRun += 1;
        this.totalCoins += 1;
        this.streak += 1;
        this.bird.shimmer = 1;
        safeWrite(STORAGE_COINS, String(this.totalCoins));
        this.audio.playCoin(this.streak);
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          this.particles.push({
            x: coin.x,
            y: coin.y,
            vx: Math.cos(a) * (70 + Math.random() * 80) * this.scale,
            vy: Math.sin(a) * (70 + Math.random() * 80) * this.scale,
            size: (3 + Math.random() * 3) * this.scale,
            rot: 0,
            vRot: 0,
            life: 0.42 + Math.random() * 0.2,
            maxLife: 0.62,
            color: i % 2 === 0 ? '#FFE590' : '#FFFFFF',
            kind: 'glint',
            gravity: 40 * this.scale,
            drag: 2.4,
          });
        }
        this.callouts.push({
          x: coin.x,
          y: coin.y - 16 * this.scale,
          vy: -48 * this.scale,
          text: this.streak > 1 ? `×${this.streak}` : '+1',
          color: '#FFE590',
          life: 0.72,
          maxLife: 0.72,
          scale: 1,
        });
        this.emitHud(false);
      }
    }
    this.coins = this.coins.filter((c) => c.x > -80 && (!c.collected || c.collectAnim < 1));

    // Check forgiving sea collision
    if (this.bird.y + birdR >= this.seaY) {
      this.bird.y = this.seaY - birdR * 0.4;
      this.triggerCollision(true);
      return;
    }

    // Check forgiving aqueduct column collisions (inner core circle vs pillar rects)
    for (const obs of this.obstacles) {
      if (this.bird.x + birdR < obs.x + 2 * this.scale || this.bird.x - birdR > obs.x + obs.width - 2 * this.scale) {
        continue;
      }
      const gapTop = obs.gapY - obs.gapSize * 0.5;
      const gapBottom = obs.gapY + obs.gapSize * 0.5;
      if (this.bird.y - birdR < gapTop || this.bird.y + birdR > gapBottom) {
        this.triggerCollision(false);
        return;
      }
    }
  }

  private updateDying(dt: number, gravity: number): void {
    this.bird.vy = Math.min(this.bird.vy + gravity * 0.92 * dt, 860 * this.scale);
    this.bird.y += this.bird.vy * dt;
    this.bird.angle += dt * 7.5;

    if (this.bird.y + 8 * this.scale >= this.seaY) {
      this.bird.y = this.seaY - 4 * this.scale;
      this.triggerWaterSplash(this.bird.x);
      this.finalizeGameOver();
    }
  }

  private updateBirdSecondaryMotion(dt: number, worldSpeed: number): void {
    const b = this.bird;
    // Realistic aerodynamic wingbeat cadence: strong quick beats when climbing, relaxed rhythmic strokes gliding
    const baseRate =
      this.phase === 'READY'
        ? 8.2
        : this.phase === 'TITLE'
          ? 6.4
          : b.vy < -60 * this.scale
            ? 14.5
            : b.vy < 140 * this.scale
              ? 6.8
              : 4.4;
    b.wingPhase += dt * (baseRate + b.wingFlapBoost * 11);
    b.wingFlapBoost = Math.max(0, b.wingFlapBoost - dt * 2.65);

    // Subtle organic squash/stretch spring return
    b.squashX += (1 - b.squashX) * Math.min(1, dt * 11);
    b.squashY += (1 - b.squashY) * Math.min(1, dt * 11);

    // Crest & nape feather aerodynamic lag
    b.crestLag += (clamp(-b.vy * 0.0024, -0.85, 1.05) - b.crestLag) * Math.min(1, dt * 8.5);

    // Shimmer fade
    if (b.shimmer > 0) {
      b.shimmer = Math.max(0, b.shimmer - dt * 0.9);
    }

    // Smooth inertia-damped body pitch aligned naturally with flight path
    if (this.phase !== 'DYING' && this.phase !== 'GAME_OVER') {
      const noseUp = clamp(b.vy / (410 * this.scale), -0.54, 0.8);
      b.targetAngle = noseUp > 0 ? noseUp * 0.72 : noseUp * 0.56;
      const turnRate = b.targetAngle < b.angle ? 12.5 : 6.0;
      b.angle += (b.targetAngle - b.angle) * Math.min(1, dt * turnRate);
    }

    // Natural blinking timer
    if (!b.stunned) {
      b.blinkTimer -= dt;
      if (b.blinkTimer <= 0) {
        if (b.blinking) {
          b.blinking = false;
          b.blinkTimer = 2.6 + Math.random() * 3.2;
        } else {
          b.blinking = true;
          b.blinkTimer = 0.1;
        }
      }
    }

    // Delicate wingtip slipstream trail points
    const tailX = b.x - Math.cos(b.angle) * 20 * this.scale;
    const tailY = b.y - Math.sin(b.angle) * 20 * this.scale;
    if (this.phase === 'TITLE' || this.phase === 'READY' || this.phase === 'PLAYING') {
      b.trailAccum += dt;
      if (b.trailAccum >= 0.018) {
        b.trailAccum = 0;
        b.trail.unshift({ x: tailX, y: tailY, life: 1 });
        if (b.trail.length > 18) b.trail.pop();
      }
    }
    for (let i = b.trail.length - 1; i >= 0; i--) {
      b.trail[i].x -= worldSpeed * dt;
      b.trail[i].life -= dt * 2.8;
      if (b.trail[i].life <= 0) b.trail.splice(i, 1);
    }
  }

  private updateParticles(dt: number, worldSpeed: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.kind === 'ring') {
        p.size += dt * 135 * this.scale;
        continue;
      }
      p.vx -= worldSpeed * 0.15 * dt;
      p.vy += p.gravity * dt;
      const damp = Math.max(0, 1 - p.drag * dt);
      p.vx *= damp;
      p.vy *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vRot * dt;
    }
  }

  private updateFeathers(dt: number): void {
    for (let i = this.feathers.length - 1; i >= 0; i--) {
      const f = this.feathers[i];
      f.life -= dt;
      if (f.life <= 0) {
        this.feathers.splice(i, 1);
        continue;
      }
      f.swayPhase += dt * 4.2;
      f.vx += Math.sin(f.swayPhase) * 65 * this.scale * dt;
      f.vx *= Math.max(0, 1 - dt * 1.9);
      f.vy = (f.vy + 115 * this.scale * dt) * Math.max(0, 1 - dt * 1.3);
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.rot = Math.sin(f.swayPhase) * 0.8 + f.vRot * (1 - f.life / f.maxLife) * 0.5;
    }
  }

  private updateCallouts(dt: number): void {
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.life -= dt;
      if (c.life <= 0) {
        this.callouts.splice(i, 1);
        continue;
      }
      c.y += c.vy * dt;
      c.vy *= Math.max(0, 1 - dt * 2.5);
    }
  }

  private emitHud(force: boolean): void {
    const isNightUi = this.currentPalette.uiInkLight;
    const key = `${this.phase}|${this.score}|${this.coinsRun}|${this.streak}|${this.mode}|${this.audio.isMuted()}|${isNightUi}|${this.isNewBest}`;
    if (!force && key === this.lastHudKey) return;
    this.lastHudKey = key;
    this.onHudChange({
      phase: this.phase,
      score: this.score,
      bestScore: this.getBestScore(),
      coins: this.coinsRun,
      totalCoins: this.totalCoins,
      streak: this.streak,
      isNewBest: this.isNewBest,
      isNightUi,
      mode: this.mode,
      muted: this.audio.isMuted(),
      medal: getMedal(this.score),
      horizonName: this.currentPalette.name,
    });
  }

  // --- Rendering ---

  private render(): void {
    const ctx = this.ctx;
    const pal = this.currentPalette;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Decaying camera shake
    if (this.shakeTime > 0) {
      const intensity = this.shakeTime / 0.34;
      const ox = (Math.random() * 2 - 1) * this.shakeMag * intensity;
      const oy = (Math.random() * 2 - 1) * this.shakeMag * intensity;
      ctx.translate(ox, oy);
    }

    // 1. Photorealistic 4K coastal sky, clouds & distant mountain panorama with time-of-day grading
    this.drawSky(ctx, pal);

    // 2. Soft sunlit distant soaring gulls (zero harsh strokes)
    this.drawDistantBirds(ctx, pal);

    // 3. Base animated photographic ocean surface & sunlit perspective glitter path
    this.drawBackSea(ctx, pal);

    // 4. Delicate atmospheric wind streaks / pollen motes
    this.drawWindStreaks(ctx, pal);

    // 5. Photorealistic weathered travertine limestone aqueduct columns
    for (const obs of this.obstacles) {
      this.drawColumnPair(ctx, obs, pal);
    }

    // 6. Brushed-gold Sun Coin medallions
    for (const coin of this.coins) {
      this.drawCoin(ctx, coin, pal);
    }

    // 7. Subtle soft bird shadow cast onto the water surface
    this.drawBirdWaterShadow(ctx);

    // 8. Soft slipstream wake + zero-outline photorealistic articulated Kingfisher
    this.drawBirdTrail(ctx);
    this.drawKingfisher(ctx);

    // 9. Atmospheric particles, tapered feathers & refined callouts
    this.drawParticles(ctx);
    this.drawFeathers(ctx);
    this.drawCallouts(ctx);

    // 10. Foreground undulating photographic ocean swells, reflections & lacy spray
    this.drawFrontSea(ctx, pal);

    // 11. Subtle natural cinematic vignette for depth framing
    const vig = ctx.createRadialGradient(
      this.w * 0.5,
      this.h * 0.48,
      Math.min(this.w, this.h) * 0.42,
      this.w * 0.5,
      this.h * 0.5,
      Math.hypot(this.w, this.h) * 0.62
    );
    vig.addColorStop(0, 'rgba(8, 18, 28, 0)');
    vig.addColorStop(1, 'rgba(6, 16, 26, 0.24)');
    ctx.fillStyle = vig;
    ctx.fillRect(-20, -20, this.w + 40, this.h + 40);

    // 12. Brief crisp collision flash
    if (this.flashAlpha > 0) {
      ctx.fillStyle = `rgba(255, 250, 240, ${this.flashAlpha.toFixed(3)})`;
      ctx.fillRect(-20, -20, this.w + 40, this.h + 40);
    }

    ctx.restore();
  }

  private getTimeOfDayState(): { day: number; sunset: number; night: number; warpedPhase: number } {
    const p = ((this.skyProgress % 3) + 3) % 3;
    const slot = Math.floor(p);
    const frac = p - slot;
    // Hold each time of day purely for 80% of its 75s slot (= 60s), then smoothly crossfade over the remaining 15s
    const HOLD_FRACTION = 0.8;
    const t = frac <= HOLD_FRACTION
      ? 0
      : 0.5 - 0.5 * Math.cos(((frac - HOLD_FRACTION) / (1 - HOLD_FRACTION)) * Math.PI);
    const warpedPhase = slot + t;
    if (slot === 0) return { day: 1 - t, sunset: t, night: 0, warpedPhase };
    if (slot === 1) return { day: 0, sunset: 1 - t, night: t, warpedPhase };
    return { day: t, sunset: 0, night: 1 - t, warpedPhase };
  }

  private getTimeOfDayWeights(): { day: number; sunset: number; night: number } {
    const { day, sunset, night } = this.getTimeOfDayState();
    return { day, sunset, night };
  }

  private drawPhotoStrip(
    ctx: CanvasRenderingContext2D,
    strip: HTMLCanvasElement | HTMLImageElement,
    horizonRatio: number,
    scrollFactor: number,
    driftSpeed: number,
    alpha: number,
    isPingPong = true
  ): void {
    if (alpha <= 0.004) return;
    const srcW = strip instanceof HTMLImageElement ? strip.naturalWidth : strip.width;
    const srcH = strip instanceof HTMLImageElement ? strip.naturalHeight : strip.height;
    if (!srcW || !srcH) return;
    const singleW = isPingPong ? srcW * 0.5 : srcW;
    // Size the single continuous photo to cover BOTH sky (0..seaY) AND full ocean (seaY..h) seamlessly on any screen!
    const neededH = Math.max(
      this.seaY / horizonRatio,
      (this.h - this.seaY + 36) / Math.max(0.08, 1 - horizonRatio),
      this.h + 32
    );
    const scale = Math.max(neededH / srcH, (this.w * 1.18) / singleW);
    const tileW = srcW * scale;
    const drawH = srcH * scale;
    const topY = this.seaY - drawH * horizonRatio;
    const scroll = ((this.worldScroll * scrollFactor + this.elapsed * driftSpeed) % tileW + tileW) % tileW;

    ctx.save();
    ctx.globalAlpha *= alpha;
    // Single-pass GPU repeat-x pattern eliminates double-alpha overlap seams and sub-pixel vertical lines completely
    const pattern = this.getRepeatXPattern(ctx, strip);
    if (pattern) {
      ctx.translate(-scroll, topY);
      ctx.scale(scale, scale);
      ctx.fillStyle = pattern;
      ctx.fillRect(scroll / scale - 2, 0, this.w / scale + 4, srcH);
    } else {
      const snapW = Math.round(tileW);
      for (let x = Math.floor(-scroll); x < this.w + 2; x += snapW) {
        ctx.drawImage(strip, x, topY, snapW, drawH);
      }
    }
    ctx.restore();
  }

  private drawDaySkyComposite(
    ctx: CanvasRenderingContext2D,
    parallaxScroll: number,
    parallaxDrift: number,
    bAlpha: number
  ): void {
    // Show raw loaded image immediately while seamless ping-pong strip finishes baking off-thread
    const cSrc = this.classicSkyStrip ?? (this.isImgReady(this.classicSkyImg) ? this.classicSkyImg : null);
    const bSrc = this.breezeSkyStrip ?? (this.isImgReady(this.breezeSkyImg) ? this.breezeSkyImg : null);
    const cPP = Boolean(this.classicSkyStrip);
    const bPP = Boolean(this.breezeSkyStrip);
    if (bSrc && bAlpha >= 0.996) {
      this.drawPhotoStrip(ctx, bSrc, 0.755, parallaxScroll, parallaxDrift, 1, bPP);
      return;
    }
    if (cSrc && bAlpha <= 0.004) {
      this.drawPhotoStrip(ctx, cSrc, 0.785, parallaxScroll, parallaxDrift, 1, cPP);
      return;
    }
    if (cSrc && bSrc) {
      // Exact opaque base + linear crossfade (zero background bleed, zero decode stall!)
      this.drawPhotoStrip(ctx, cSrc, 0.785, parallaxScroll, parallaxDrift, 1, cPP);
      this.drawPhotoStrip(ctx, bSrc, 0.755, parallaxScroll, parallaxDrift, bAlpha, bPP);
    } else if (cSrc) {
      this.drawPhotoStrip(ctx, cSrc, 0.785, parallaxScroll, parallaxDrift, 1, cPP);
    } else if (bSrc) {
      this.drawPhotoStrip(ctx, bSrc, 0.755, parallaxScroll, parallaxDrift, 1, bPP);
    }
  }

  private drawMovingHazeLayers(
    ctx: CanvasRenderingContext2D,
    tod: { day: number; sunset: number; night: number }
  ): void {
    const s = this.scale;
    const span = this.w + 460 * s;
    ctx.save();
    const hazeColor =
      tod.night > 0.55
        ? '142, 168, 214'
        : tod.sunset > 0.45
          ? '255, 174, 118'
          : '255, 252, 245';

    // Secondary soft atmospheric mist banks gliding faster than distant mountains for live 3D depth
    const hazeCount = this.w < 768 ? 3 : 5;
    for (let i = 0; i < hazeCount; i++) {
      const speedMul = i < 3 ? 0.22 : 0.34;
      const drift = 24 + i * 7;
      const rx = ((i * 360 * s - this.worldScroll * speedMul - this.elapsed * drift) % span + span) % span - 230 * s;
      const ry = (0.14 + (i % 3) * 0.19) * this.seaY + Math.sin(this.elapsed * 0.32 + i * 1.8) * 9 * s;
      const rw = (220 + (i % 3) * 110) * s;
      const rh = (36 + (i % 2) * 22) * s;
      const alpha = (i < 3 ? 0.08 : 0.055) * (1 - tod.night * 0.25);

      const g = ctx.createRadialGradient(rx, ry, rw * 0.08, rx, ry, rw * 0.6);
      g.addColorStop(0, `rgba(${hazeColor}, ${alpha.toFixed(3)})`);
      g.addColorStop(1, `rgba(${hazeColor}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(rx, ry, rw * 0.6, rh, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSky(ctx: CanvasRenderingContext2D, pal: SkyPalette): void {
    // 1. Clean atmospheric gradient fallback underneath while active photo finishes decoding
    const grad = ctx.createLinearGradient(0, 0, 0, this.seaY);
    grad.addColorStop(0, rgbCss(pal.skyTop));
    grad.addColorStop(0.56, rgbCss(pal.skyMid));
    grad.addColorStop(1, rgbCss(pal.skyBottom));
    ctx.fillStyle = grad;
    ctx.fillRect(-24, -24, this.w + 48, this.seaY + 34);

    // 2. ONE single continuous 4K sky+coast+ocean photograph per mode (Classic <-> Breeze crossfade cleanly!)
    // Day, Evening Sunset, and Moonlit Night ALL happen right inside this exact same scene — zero mismatched stitching!
    const tod = this.getTimeOfDayWeights();
    const bAlpha = clamp(this.modeBlend, 0, 1);
    const cAlpha = 1 - bAlpha;
    const parallaxScroll = 0.14;
    const parallaxDrift = 22;

    this.drawDaySkyComposite(ctx, parallaxScroll, parallaxDrift, bAlpha);

    // 3. Drifting multi-plane translucent coastal cloud-haze moving across the same sky
    this.drawMovingHazeLayers(ctx, tod);

    // 4. Unified in-place Evening Golden-Hour Sunset & Moonlit Night lighting grades (works smoothly on both Classic & Breeze!)
    const sunX = this.w * (0.8 * cAlpha + 0.48 * bAlpha);
    if (tod.sunset > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      const sMult = ctx.createLinearGradient(0, 0, 0, this.seaY + 24);
      sMult.addColorStop(0, `rgba(148, 86, 134, ${(tod.sunset * 0.72).toFixed(3)})`);
      sMult.addColorStop(0.48, `rgba(255, 148, 96, ${(tod.sunset * 0.68).toFixed(3)})`);
      sMult.addColorStop(1, `rgba(255, 178, 108, ${(tod.sunset * 0.56).toFixed(3)})`);
      ctx.fillStyle = sMult;
      ctx.fillRect(-24, -24, this.w + 48, this.seaY + 48);
      ctx.restore();

      // Warm golden-hour atmospheric scatter washing over the exact same clouds and distant coast
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const sGlow = ctx.createLinearGradient(0, this.seaY * 0.25, 0, this.seaY + 12);
      sGlow.addColorStop(0, 'rgba(255, 132, 72, 0)');
      sGlow.addColorStop(0.68, `rgba(255, 146, 78, ${(tod.sunset * 0.24).toFixed(3)})`);
      sGlow.addColorStop(1, `rgba(255, 198, 118, ${(tod.sunset * 0.34).toFixed(3)})`);
      ctx.fillStyle = sGlow;
      ctx.fillRect(-24, this.seaY * 0.25, this.w + 48, this.seaY * 0.75 + 24);
      ctx.restore();
    }

    if (tod.night > 0.01) {
      // Hollywood day-for-night sapphire moonlight grade keeping all real 4K clouds & cliffs razor-sharp!
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      const nMult = ctx.createLinearGradient(0, 0, 0, this.seaY + 24);
      nMult.addColorStop(0, `rgba(22, 38, 86, ${(0.9 * tod.night).toFixed(3)})`);
      nMult.addColorStop(0.58, `rgba(38, 62, 114, ${(0.86 * tod.night).toFixed(3)})`);
      nMult.addColorStop(1, `rgba(52, 78, 128, ${(0.78 * tod.night).toFixed(3)})`);
      ctx.fillStyle = nMult;
      ctx.fillRect(-24, -24, this.w + 48, this.seaY + 48);
      ctx.restore();

      ctx.save();
      ctx.fillStyle = `rgba(6, 14, 34, ${(0.34 * tod.night).toFixed(3)})`;
      ctx.fillRect(-24, -24, this.w + 48, this.seaY + 34);
      ctx.restore();

      // Delicate twinkling starfield in the upper sky
      ctx.save();
      for (const s of this.stars) {
        const twinkle = 0.35 + 0.65 * Math.sin(this.elapsed * (s.speed * 1.2) + s.phase);
        const sx = ((s.x * this.w - this.worldScroll * 0.03 - this.elapsed * 2) % this.w + this.w) % this.w;
        const sy = s.y * this.seaY * 0.66;
        const heightFade = Math.max(0, 1 - sy / (this.seaY * 0.72));
        ctx.fillStyle = `rgba(255, 250, 236, ${(tod.night * twinkle * 0.72 * heightFade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, s.size * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Luminous soft full moon high over the same coastline
      const moonX = sunX;
      const moonY = this.seaY * 0.28;
      const moonR = Math.min(this.w, this.h) * 0.032;
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const moonHalo = ctx.createRadialGradient(moonX, moonY, moonR * 0.3, moonX, moonY, moonR * 5.2);
      moonHalo.addColorStop(0, `rgba(220, 236, 255, ${(0.36 * tod.night).toFixed(3)})`);
      moonHalo.addColorStop(0.32, `rgba(142, 178, 228, ${(0.18 * tod.night).toFixed(3)})`);
      moonHalo.addColorStop(1, 'rgba(92, 134, 198, 0)');
      ctx.fillStyle = moonHalo;
      ctx.beginPath();
      ctx.arc(moonX, moonY, moonR * 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = clamp(tod.night * 0.95, 0, 1);
      const moonDisc = ctx.createRadialGradient(moonX - moonR * 0.22, moonY - moonR * 0.22, moonR * 0.1, moonX, moonY, moonR);
      moonDisc.addColorStop(0, '#FFFDF6');
      moonDisc.addColorStop(0.75, '#E4EEFA');
      moonDisc.addColorStop(1, 'rgba(202, 220, 245, 0.92)');
      ctx.fillStyle = moonDisc;
      ctx.beginPath();
      ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 5. Subtle living atmospheric sun glare pulsing softly during Day & Evening Sunset
    const sunGlareWeight = tod.day * 0.5 + tod.sunset * 0.95;
    if (sunGlareWeight > 0.05) {
      const sunY = this.seaY * (tod.sunset * 0.86 + tod.day * 0.65);
      const r = Math.min(this.w, this.h) * 0.088;
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const glare = ctx.createRadialGradient(sunX, sunY, r * 0.1, sunX, sunY, r * 3.8);
      if (tod.sunset > tod.day) {
        glare.addColorStop(0, `rgba(255, 212, 132, ${(0.34 * sunGlareWeight).toFixed(3)})`);
        glare.addColorStop(0.38, `rgba(255, 134, 68, ${(0.18 * sunGlareWeight).toFixed(3)})`);
        glare.addColorStop(1, 'rgba(255, 108, 48, 0)');
      } else {
        glare.addColorStop(0, `rgba(255, 245, 214, ${(0.18 * sunGlareWeight).toFixed(3)})`);
        glare.addColorStop(0.38, rgbCss(pal.sunHalo, 0.1 * sunGlareWeight));
        glare.addColorStop(1, rgbCss(pal.sunHalo, 0));
      }
      ctx.fillStyle = glare;
      ctx.beginPath();
      ctx.arc(sunX, sunY, r * 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawClouds(ctx: CanvasRenderingContext2D, pal: SkyPalette, layer: 0 | 1): void {
    for (const c of this.clouds) {
      if (c.layer !== layer) continue;
      const y = c.yRatio * this.seaY;
      ctx.save();
      ctx.translate(c.x, y);
      ctx.scale(c.scale * this.scale, c.scale * this.scale);

      if (layer === 0) {
        // Feathered high-altitude cirrus wisps
        for (const p of c.puffs) {
          const g = ctx.createRadialGradient(p.dx + p.rx * 0.12, p.dy - p.ry * 0.15, p.ry * 0.2, p.dx, p.dy, p.rx);
          g.addColorStop(0, rgbCss(pal.cloudLit, 0.52));
          g.addColorStop(0.55, rgbCss(pal.cloudLit, 0.24));
          g.addColorStop(1, rgbCss(pal.cloudLit, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.ellipse(p.dx, p.dy, p.rx, p.ry, -0.04, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        continue;
      }

      // Pass 1: Cool translucent ambient-occlusion underbelly shadow
      for (const p of c.puffs) {
        const g = ctx.createRadialGradient(
          p.dx - p.rx * 0.15,
          p.dy + p.ry * 0.55,
          p.ry * 0.1,
          p.dx,
          p.dy + 9,
          Math.max(p.rx, p.ry) * 1.08
        );
        g.addColorStop(0, rgbCss(pal.cloudShadow, 0.55));
        g.addColorStop(0.6, rgbCss(pal.cloudShadow, 0.28));
        g.addColorStop(1, rgbCss(pal.cloudShadow, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(p.dx, p.dy + 7, p.rx * 1.04, p.ry * 0.96, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Pass 2: Soft volumetric cloud core (blended mid-tone)
      for (const p of c.puffs) {
        const g = ctx.createRadialGradient(
          p.dx + p.rx * 0.18,
          p.dy - p.ry * 0.28,
          p.ry * 0.12,
          p.dx,
          p.dy,
          Math.max(p.rx, p.ry) * 1.02
        );
        g.addColorStop(0, rgbCss(pal.cloudLit, 0.94));
        g.addColorStop(0.62, rgbCss(pal.cloudLit, 0.72));
        g.addColorStop(1, rgbCss(pal.cloudShadow, 0.08));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(p.dx, p.dy, p.rx, p.ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Pass 3: Warm sunlit upper-right crown rim highlights (oriented toward the sun)
      for (const p of c.puffs) {
        if (p.dy > 4) continue;
        const hx = p.dx + p.rx * 0.22;
        const hy = p.dy - p.ry * 0.34;
        const hr = Math.max(p.rx, p.ry) * 0.72;
        const g = ctx.createRadialGradient(hx, hy, 1, hx, hy, hr);
        g.addColorStop(0, rgbCss(pal.sunCore, 0.56));
        g.addColorStop(0.5, rgbCss(pal.cloudLit, 0.22));
        g.addColorStop(1, rgbCss(pal.sunCore, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(hx, hy, p.rx * 0.7, p.ry * 0.58, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  private drawDistantBirds(ctx: CanvasRenderingContext2D, pal: SkyPalette): void {
    ctx.save();
    for (const b of this.distantBirds) {
      const y = b.yRatio * this.seaY * 0.85 + Math.sin(b.phase * 0.28) * 7 * this.scale;
      // Asymmetric soaring gull stroke (glides gracefully between beats)
      const beatRaw = Math.sin(b.phase);
      const lift = beatRaw > 0 ? Math.pow(beatRaw, 0.75) : -Math.pow(-beatRaw, 1.35);
      const span = 10 * b.scale * this.scale;
      const wingY = lift * 5.2 * b.scale * this.scale;
      const alpha = 0.24 + 0.18 * b.scale;

      ctx.fillStyle = rgbCss(pal.mountainFar, alpha);
      ctx.beginPath();
      ctx.moveTo(b.x, y - 0.8 * b.scale);
      ctx.quadraticCurveTo(b.x - span * 0.48, y - wingY - 2.2 * b.scale, b.x - span, y - wingY * 0.7);
      ctx.quadraticCurveTo(b.x - span * 0.42, y - wingY * 0.45 + 0.8 * b.scale, b.x, y + 1.1 * b.scale);
      ctx.quadraticCurveTo(b.x + span * 0.42, y - wingY * 0.45 + 0.8 * b.scale, b.x + span, y - wingY * 0.7);
      ctx.quadraticCurveTo(b.x + span * 0.48, y - wingY - 2.2 * b.scale, b.x, y - 0.8 * b.scale);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawMountainRange(ctx: CanvasRenderingContext2D, pal: SkyPalette): void {
    const baseY = this.seaY - 4 * this.scale;
    const s = this.scale;

    // Layer A: Far hazy alpine peaks with faceted sunlit/shaded ridges
    this.drawFacetedRange(ctx, baseY, this.worldScroll * 0.055, 290 * s, 165 * s, 13.4, pal, true);

    // Layer B: Mid coastal mountain ridge with deeper color & subtle lower mist
    this.drawFacetedRange(ctx, baseY + 2 * s, this.worldScroll * 0.095, 220 * s, 118 * s, 47.9, pal, false);
  }

  private drawFacetedRange(
    ctx: CanvasRenderingContext2D,
    baseY: number,
    scroll: number,
    span: number,
    maxHeight: number,
    seed: number,
    pal: SkyPalette,
    isFar: boolean
  ): void {
    const startIdx = Math.floor(scroll / span) - 1;
    const endIdx = Math.ceil((scroll + this.w) / span) + 2;

    const peakColor = isFar ? pal.mountainFar : pal.mountainMid;
    const baseAlpha = isFar ? 0.56 : 0.78;

    ctx.save();
    for (let i = startIdx; i < endIdx; i++) {
      const hRand = Math.abs(Math.sin(i * 12.71 + seed));
      const hRand2 = Math.abs(Math.cos(i * 5.37 + seed * 1.4));
      const peakH = (0.48 + hRand * 0.52) * maxHeight;
      const center = i * span - scroll + (hRand2 - 0.5) * span * 0.32;
      const leftX = center - span * (0.64 + hRand2 * 0.2);
      const rightX = center + span * (0.66 + (1 - hRand2) * 0.18);
      const topY = baseY - peakH;
      const ridgeMidX = center - span * 0.08 + (hRand - 0.5) * span * 0.08;
      const ridgeMidY = baseY - peakH * 0.44;
      const subLeftX = center - span * 0.26;
      const subLeftY = baseY - peakH * (0.58 + hRand2 * 0.12);
      const subRightX = center + span * 0.24;
      const subRightY = baseY - peakH * (0.52 + hRand * 0.14);

      // Left shaded face (away from upper-right sun)
      const shadeGrad = ctx.createLinearGradient(center, topY, leftX, baseY);
      shadeGrad.addColorStop(0, rgbCss(peakColor, baseAlpha * 1.05));
      shadeGrad.addColorStop(0.65, rgbCss(peakColor, baseAlpha * 0.85));
      shadeGrad.addColorStop(1, rgbCss(pal.skyBottom, isFar ? 0.35 : 0.16));
      ctx.fillStyle = shadeGrad;
      ctx.beginPath();
      ctx.moveTo(leftX, baseY + 12);
      ctx.lineTo(subLeftX, subLeftY);
      ctx.lineTo(center, topY);
      ctx.lineTo(ridgeMidX, ridgeMidY);
      ctx.lineTo(center - span * 0.04, baseY + 12);
      ctx.closePath();
      ctx.fill();

      // Right sunlit face (catching warm horizon light)
      const litGrad = ctx.createLinearGradient(center, topY, rightX, baseY);
      litGrad.addColorStop(0, rgbCss(pal.cloudLit, isFar ? 0.44 : 0.34));
      litGrad.addColorStop(0.28, rgbCss(pal.sunHalo, isFar ? 0.22 : 0.14));
      litGrad.addColorStop(0.55, rgbCss(peakColor, baseAlpha * 0.72));
      litGrad.addColorStop(1, rgbCss(pal.skyBottom, isFar ? 0.3 : 0.12));
      ctx.fillStyle = litGrad;
      ctx.beginPath();
      ctx.moveTo(center, topY);
      ctx.lineTo(subRightX, subRightY);
      ctx.lineTo(rightX, baseY + 12);
      ctx.lineTo(center - span * 0.04, baseY + 12);
      ctx.lineTo(ridgeMidX, ridgeMidY);
      ctx.closePath();
      ctx.fill();

      // Delicate ridge spine highlight & sunlit snow/limestone crest on tallest far peaks
      if (isFar && hRand > 0.32) {
        ctx.fillStyle = rgbCss(pal.sunCore, 0.32);
        ctx.beginPath();
        ctx.moveTo(center, topY);
        ctx.lineTo(center + span * 0.08, topY + peakH * 0.18);
        ctx.lineTo(center + span * 0.015, topY + peakH * 0.14);
        ctx.lineTo(center - span * 0.02, topY + peakH * 0.22);
        ctx.lineTo(center - span * 0.06, topY + peakH * 0.14);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Soft horizon aerial-perspective mist veil at base of mountains
    const mistH = (isFar ? 54 : 34) * this.scale;
    const mist = ctx.createLinearGradient(0, baseY - mistH, 0, baseY + 6);
    mist.addColorStop(0, rgbCss(pal.skyBottom, 0));
    mist.addColorStop(1, rgbCss(pal.skyBottom, isFar ? 0.36 : 0.18));
    ctx.fillStyle = mist;
    ctx.fillRect(-10, baseY - mistH, this.w + 20, mistH + 10);
    ctx.restore();
  }

  private getIslandContourY(isl: IslandProp, t: number, baseY: number, h: number): number {
    // Matches the exact quadratic/cubic ridge silhouette so trees & houses never float
    const u = Math.max(0, Math.min(1, t));
    const arch = Math.pow(Math.sin(u * Math.PI), 0.78);
    const terraceRipple = Math.sin(u * Math.PI * 3 + isl.seed) * 0.06;
    return baseY - h * Math.max(0.05, arch + terraceRipple);
  }

  private drawIslands(ctx: CanvasRenderingContext2D, pal: SkyPalette): void {
    const baseY = this.seaY - 1 * this.scale;
    const s = this.scale;

    for (const isl of this.islands) {
      const w = isl.width * s;
      const h = isl.height * s;
      if (isl.x + w < -80 || isl.x > this.w + 80) continue;

      ctx.save();

      // 1. Detailed cliff silhouette built from smooth contour samples
      const steps = 18;
      ctx.beginPath();
      ctx.moveTo(isl.x, baseY + 12 * s);
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        ctx.lineTo(isl.x + w * t, this.getIslandContourY(isl, t, baseY, h));
      }
      ctx.lineTo(isl.x + w, baseY + 12 * s);
      ctx.closePath();

      // Warm rocky coastal cliff gradient
      const cliffGrad = ctx.createLinearGradient(isl.x, baseY - h, isl.x + w, baseY);
      cliffGrad.addColorStop(0, rgbCss(pal.stoneShade, 0.92));
      cliffGrad.addColorStop(0.55, rgbCss(pal.mountainMid, 0.95));
      cliffGrad.addColorStop(1, rgbCss(pal.stoneLit, 0.76));
      ctx.fillStyle = cliffGrad;
      ctx.fill();

      // Clip interior for geological rock facets, strata cracks, & lush grassy crown
      ctx.save();
      ctx.clip();

      // Sunlit right-side limestone rock facet bands
      for (let f = 0; f < 5; f++) {
        const fx = isl.x + w * (0.2 + f * 0.16);
        const topY = this.getIslandContourY(isl, 0.2 + f * 0.16, baseY, h);
        ctx.fillStyle = f % 2 === 0 ? rgbCss(pal.stoneLit, 0.16) : 'rgba(20, 34, 46, 0.14)';
        ctx.beginPath();
        ctx.moveTo(fx, topY);
        ctx.lineTo(fx + w * 0.09, topY + h * 0.12);
        ctx.lineTo(fx + w * 0.14, baseY + 12 * s);
        ctx.lineTo(fx - w * 0.04, baseY + 12 * s);
        ctx.closePath();
        ctx.fill();
      }

      // Lush Mediterranean hillside turf cap hugging the upper contour
      ctx.fillStyle = rgbCss(pal.ivy, 0.72);
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        ctx.lineTo(isl.x + w * t, this.getIslandContourY(isl, t, baseY, h));
      }
      for (let i = steps; i >= 0; i--) {
        const t = i / steps;
        const drop = (12 + Math.sin(t * Math.PI * 5 + isl.seed) * 4) * s;
        ctx.lineTo(isl.x + w * t, this.getIslandContourY(isl, t, baseY, h) + drop);
      }
      ctx.closePath();
      ctx.fill();

      // Subtle golden rim highlight along sunward ridge edge
      ctx.strokeStyle = rgbCss(pal.sunHalo, 0.26);
      ctx.lineWidth = 2.2 * s;
      ctx.beginPath();
      for (let i = 6; i <= steps; i++) {
        const t = i / steps;
        const px = isl.x + w * t;
        const py = this.getIslandContourY(isl, t, baseY, h) + 1 * s;
        if (i === 6) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();

      ctx.restore();

      // Subtle rocky shoreline foam strip right where cliff meets the sea
      ctx.fillStyle = rgbCss(pal.foam, 0.42);
      ctx.beginPath();
      ctx.roundRect(isl.x + w * 0.04, baseY - 1.5 * s, w * 0.92, 3.2 * s, 2 * s);
      ctx.fill();

      // 2. Varied Mediterranean trees (Tuscan cypress, umbrella stone pine, olive tree) anchored into cliff turf
      isl.cypressOffsets.forEach((off, idx) => {
        const tx = isl.x + w * off;
        const ty = this.getIslandContourY(isl, off, baseY, h) + 6 * s;
        const sizeMod = 0.85 + Math.abs(Math.sin(isl.seed + off * 14)) * 0.42;
        // Soft ground contact shadow anchoring tree firmly to hillside
        ctx.fillStyle = 'rgba(18, 34, 26, 0.28)';
        ctx.beginPath();
        ctx.ellipse(tx, ty + 0.5 * s, 7 * sizeMod * s, 2.2 * sizeMod * s, 0, 0, Math.PI * 2);
        ctx.fill();
        const kind = idx % 3;
        if (kind === 0) {
          this.drawCypressTree(ctx, tx, ty, sizeMod * s, pal);
        } else if (kind === 1) {
          this.drawStonePine(ctx, tx, ty, sizeMod * s, pal);
        } else {
          this.drawOliveTree(ctx, tx, ty, sizeMod * s, pal);
        }
      });

      // 3. Cohesive Amalfi / Cinque Terre coastal village sitting directly on the green hillside
      if (isl.hasVillage) {
        const houseSpecs = [
          { t: 0.27, hw: 24, hh: 18, sink: 8, variant: 0 },
          { t: 0.40, hw: 29, hh: 22, sink: 10, variant: 1 },
          { t: 0.54, hw: 25, hh: 19, sink: 9, variant: 2 },
          { t: 0.66, hw: 21, hh: 16, sink: 8, variant: 3 },
        ];
        for (const spec of houseSpecs) {
          const hx = isl.x + w * spec.t - (spec.hw * s) * 0.5;
          const yLeft = this.getIslandContourY(isl, spec.t - 0.05, baseY, h);
          const yMid = this.getIslandContourY(isl, spec.t, baseY, h);
          const yRight = this.getIslandContourY(isl, spec.t + 0.05, baseY, h);
          const groundY = Math.max(yLeft, yMid, yRight) + spec.sink * s;
          this.drawMediterraneanHouse(ctx, hx, groundY, spec.hw * s, spec.hh * s, spec.variant, pal, s);
        }
      }

      // 4. Classic coastal stone lighthouse with keeper's cottage resting cleanly on the green ridge
      if (isl.hasLighthouse) {
        const t = 0.48;
        const lx = isl.x + w * t;
        const ly = this.getIslandContourY(isl, t, baseY, h) + 7 * s;
        const lh = 56 * s;
        const lw = 14 * s;

        // Keeper's cottage resting right beside the lighthouse
        this.drawMediterraneanHouse(ctx, lx - 26 * s, ly + 3 * s, 20 * s, 14 * s, 1, pal, s);

        // Tapered tower with sunlit/shaded split
        ctx.fillStyle = rgbCss(pal.villageWall);
        ctx.beginPath();
        ctx.moveTo(lx - lw * 0.65, ly + 3 * s);
        ctx.lineTo(lx - lw * 0.36, ly - lh);
        ctx.lineTo(lx + lw * 0.36, ly - lh);
        ctx.lineTo(lx + lw * 0.65, ly + 3 * s);
        ctx.closePath();
        ctx.fill();

        // Shaded left vertical half for 3D cylindrical form
        ctx.fillStyle = 'rgba(20, 34, 48, 0.16)';
        ctx.beginPath();
        ctx.moveTo(lx - lw * 0.65, ly + 3 * s);
        ctx.lineTo(lx - lw * 0.36, ly - lh);
        ctx.lineTo(lx, ly - lh);
        ctx.lineTo(lx, ly + 3 * s);
        ctx.closePath();
        ctx.fill();

        // Terracotta stripes
        ctx.fillStyle = rgbCss(pal.villageRoof);
        ctx.fillRect(lx - lw * 0.48, ly - lh * 0.68, lw * 0.96, lh * 0.18);
        ctx.fillRect(lx - lw * 0.56, ly - lh * 0.32, lw * 1.12, lh * 0.15);

        // Observation gallery ledge
        ctx.fillStyle = rgbCss(pal.stoneShade);
        ctx.fillRect(lx - lw * 0.52, ly - lh - 3 * s, lw * 1.04, 3.5 * s);

        // Glowing glass lantern room
        ctx.fillStyle = pal.lanternGlow > 0.25 ? '#FFE59B' : '#DCEEF2';
        ctx.fillRect(lx - lw * 0.36, ly - lh - 11 * s, lw * 0.72, 8 * s);

        // Dome cupola roof
        ctx.fillStyle = rgbCss(pal.villageRoof);
        ctx.beginPath();
        ctx.arc(lx, ly - lh - 11 * s, lw * 0.4, Math.PI, 0);
        ctx.fill();
        ctx.fillRect(lx - 0.8 * s, ly - lh - 16 * s, 1.6 * s, 4 * s);

        // Warm rotating light beam
        if (pal.lanternGlow > 0.18) {
          const beam = 0.5 + 0.5 * Math.sin(this.elapsed * 1.45 + isl.seed);
          const beamLen = (95 + beam * 85) * s;
          ctx.save();
          ctx.translate(lx, ly - lh - 7 * s);
          const bGrad = ctx.createLinearGradient(0, 0, -beamLen, 0);
          bGrad.addColorStop(0, `rgba(255, 232, 160, ${(pal.lanternGlow * 0.5).toFixed(3)})`);
          bGrad.addColorStop(1, 'rgba(255, 232, 160, 0)');
          ctx.fillStyle = bGrad;
          ctx.beginPath();
          ctx.moveTo(0, -2.5 * s);
          ctx.lineTo(-beamLen, -20 * s);
          ctx.lineTo(-beamLen, 16 * s);
          ctx.lineTo(0, 2.5 * s);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }

      ctx.restore();
    }
  }

  private drawCypressTree(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, pal: SkyPalette): void {
    // Trunk
    ctx.fillStyle = '#4A3628';
    ctx.fillRect(x - 1.3 * s, y - 7 * s, 2.6 * s, 8 * s);

    // Tapered flame-shaped Tuscan cypress silhouette
    ctx.fillStyle = rgbCss(pal.ivy, 0.94);
    ctx.beginPath();
    ctx.moveTo(x, y - 30 * s);
    ctx.bezierCurveTo(x + 5.8 * s, y - 19 * s, x + 6 * s, y - 8 * s, x, y - 5 * s);
    ctx.bezierCurveTo(x - 6 * s, y - 8 * s, x - 5.8 * s, y - 19 * s, x, y - 30 * s);
    ctx.closePath();
    ctx.fill();

    // Shaded left side & sunlit right edge
    ctx.fillStyle = 'rgba(18, 36, 28, 0.28)';
    ctx.beginPath();
    ctx.moveTo(x, y - 30 * s);
    ctx.bezierCurveTo(x - 5.8 * s, y - 19 * s, x - 6 * s, y - 8 * s, x, y - 5 * s);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(210, 232, 160, 0.24)';
    ctx.beginPath();
    ctx.moveTo(x + 0.5 * s, y - 27 * s);
    ctx.bezierCurveTo(x + 4.4 * s, y - 19 * s, x + 4.2 * s, y - 11 * s, x + 1 * s, y - 8 * s);
    ctx.closePath();
    ctx.fill();
  }

  private drawStonePine(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, pal: SkyPalette): void {
    // Graceful slightly curved woody trunk + forked upper limbs
    ctx.strokeStyle = '#563D2D';
    ctx.lineWidth = 2.6 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y + 1 * s);
    ctx.quadraticCurveTo(x - 2 * s, y - 12 * s, x + 1 * s, y - 21 * s);
    ctx.stroke();

    ctx.lineWidth = 1.6 * s;
    ctx.beginPath();
    ctx.moveTo(x + 0.5 * s, y - 15 * s);
    ctx.lineTo(x - 6 * s, y - 20 * s);
    ctx.moveTo(x + 0.5 * s, y - 16 * s);
    ctx.lineTo(x + 7 * s, y - 20 * s);
    ctx.stroke();

    // Underside deep canopy shadow
    ctx.fillStyle = 'rgba(22, 42, 34, 0.85)';
    ctx.beginPath();
    ctx.ellipse(x, y - 20 * s, 13 * s, 4.8 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // Layered sunlit umbrella foliage clumps
    const clumps = [
      { dx: -7, dy: -22, rx: 6.5, ry: 4.5 },
      { dx: 7, dy: -22, rx: 6.5, ry: 4.5 },
      { dx: 0, dy: -24.5, rx: 9.5, ry: 5.5 },
    ];
    ctx.fillStyle = rgbCss(pal.ivy, 0.96);
    for (const c of clumps) {
      ctx.beginPath();
      ctx.ellipse(x + c.dx * s, y + c.dy * s, c.rx * s, c.ry * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Sunlit top leaf highlights
    ctx.fillStyle = 'rgba(218, 236, 165, 0.28)';
    ctx.beginPath();
    ctx.ellipse(x + 2 * s, y - 26.5 * s, 7.5 * s, 2.8 * s, -0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + 7 * s, y - 23.5 * s, 4.2 * s, 2 * s, 0.1, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawOliveTree(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, pal: SkyPalette): void {
    // Gnarled short trunk
    ctx.strokeStyle = '#5E4A3A';
    ctx.lineWidth = 2.4 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y + 1 * s);
    ctx.quadraticCurveTo(x + 1.5 * s, y - 6 * s, x - 0.5 * s, y - 10 * s);
    ctx.stroke();

    // Soft rounded dappled silvery-sage olive crown
    ctx.fillStyle = 'rgba(42, 68, 56, 0.85)';
    ctx.beginPath();
    ctx.ellipse(x - 1 * s, y - 11.5 * s, 8.5 * s, 6.2 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = rgbCss(pal.ivy, 0.88);
    ctx.beginPath();
    ctx.ellipse(x - 3 * s, y - 13 * s, 5.5 * s, 4.5 * s, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + 3.5 * s, y - 13.5 * s, 6 * s, 4.8 * s, 0.12, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(210, 228, 198, 0.34)';
    ctx.beginPath();
    ctx.ellipse(x + 3 * s, y - 15.5 * s, 4.5 * s, 2.5 * s, 0.1, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawMediterraneanHouse(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    hw: number,
    hh: number,
    variant: number,
    pal: SkyPalette,
    s: number
  ): void {
    const sideW = hw * 0.42;
    const roofPeak = Math.max(8.5 * s, hh * 0.52);
    const totalLeft = x - sideW;

    // 1. Classic 3D pitched-gable house body: shaded side gable wall + sunlit main facade
    const leftWallX = totalLeft;
    const midWallX = x;
    const rightWallX = x + hw;
    const topWallY = y - hh;
    const ridgeY = topWallY - roofPeak;
    const sidePeakX = leftWallX + sideW * 0.5;

    // Shaded left gable end wall (true peaked house shape!)
    ctx.fillStyle = rgbCss(pal.villageWall);
    ctx.beginPath();
    ctx.moveTo(leftWallX, y);
    ctx.lineTo(leftWallX, topWallY);
    ctx.lineTo(sidePeakX, ridgeY);
    ctx.lineTo(midWallX, topWallY);
    ctx.lineTo(midWallX, y);
    ctx.closePath();
    ctx.fill();

    // Cool directional shadow tint on left gable face
    ctx.fillStyle = 'rgba(20, 36, 52, 0.22)';
    ctx.beginPath();
    ctx.moveTo(leftWallX, y);
    ctx.lineTo(leftWallX, topWallY);
    ctx.lineTo(sidePeakX, ridgeY);
    ctx.lineTo(midWallX, topWallY);
    ctx.lineTo(midWallX, y);
    ctx.closePath();
    ctx.fill();

    // Tiny attic round window on the shaded gable wall
    ctx.fillStyle = pal.windowGlow > 0.25 ? `rgba(255, 224, 140, ${(0.4 + pal.windowGlow * 0.6).toFixed(3)})` : '#263D52';
    ctx.beginPath();
    ctx.arc(sidePeakX, topWallY - roofPeak * 0.34, 1.9 * s, 0, Math.PI * 2);
    ctx.fill();

    // Sunlit front stucco facade (subtle warm cream tint variation per house)
    const wallTints = [
      rgbCss(pal.villageWall),
      this.mode === 'breeze' ? '#F3ECE0' : '#F4DFC8',
      this.mode === 'breeze' ? '#EBF2EF' : '#F6EADF',
      this.mode === 'breeze' ? '#F5EAE4' : '#ECD6C4',
    ];
    ctx.fillStyle = wallTints[variant % wallTints.length];
    ctx.fillRect(midWallX, topWallY, hw, hh);

    // Subtle crisp corner vertical shadow seam where shaded gable meets sunlit front
    ctx.fillStyle = 'rgba(24, 38, 52, 0.14)';
    ctx.fillRect(midWallX, topWallY, 1.2 * s, hh);

    // 3. Seated stone chimney behind roof plane
    if (variant % 2 === 0) {
      const chX = midWallX + hw * 0.72;
      const chY = ridgeY + roofPeak * 0.18;
      ctx.fillStyle = rgbCss(pal.stoneLit, 0.96);
      ctx.fillRect(chX, chY - 5 * s, 3.8 * s, 8 * s);
      ctx.fillStyle = rgbCss(pal.villageRoof);
      ctx.fillRect(chX - 0.9 * s, chY - 6 * s, 5.6 * s, 1.8 * s);

      // Soft drifting hearth smoke wisps rising smoothly
      const drift = Math.sin(this.elapsed * 1.25 + variant * 2.1) * 3.5 * s;
      ctx.fillStyle = rgbCss(pal.cloudLit, 0.3);
      ctx.beginPath();
      ctx.arc(chX + 1.5 * s - drift * 0.4, chY - 9 * s, 2.2 * s, 0, Math.PI * 2);
      ctx.arc(chX + 3.8 * s - drift * 0.9, chY - 13.5 * s, 2.9 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Pitched terracotta tiled roof slope with crisp overhang & tile ribs
    const roofOver = 2.2 * s;
    ctx.fillStyle = rgbCss(pal.villageRoof);
    ctx.beginPath();
    ctx.moveTo(sidePeakX - 0.5 * s, ridgeY - 0.5 * s);
    ctx.lineTo(rightWallX + roofOver, ridgeY - 0.5 * s);
    ctx.lineTo(rightWallX + roofOver + 1 * s, topWallY + 1.2 * s);
    ctx.lineTo(midWallX - 0.6 * s, topWallY + 1.2 * s);
    ctx.closePath();
    ctx.fill();

    // Subtle sunlit diagonal terracotta tile ribs
    ctx.strokeStyle = 'rgba(255, 224, 196, 0.24)';
    ctx.lineWidth = 1 * s;
    const ribStep = 4.2 * s;
    for (let rx = midWallX + 2.5 * s; rx < rightWallX + roofOver - 1 * s; rx += ribStep) {
      ctx.beginPath();
      ctx.moveTo(rx - 1.5 * s, ridgeY + 0.5 * s);
      ctx.lineTo(rx + 0.5 * s, topWallY + 1 * s);
      ctx.stroke();
    }

    // Crisp left roof gable bargeboard trim (dark eaves give true 3D shape!)
    ctx.strokeStyle = 'rgba(58, 28, 18, 0.72)';
    ctx.lineWidth = 1.8 * s;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(leftWallX - roofOver, topWallY + 1 * s);
    ctx.lineTo(sidePeakX, ridgeY - 0.5 * s);
    ctx.lineTo(midWallX + 0.8 * s, topWallY + 1 * s);
    ctx.stroke();

    // Top ridge cap highlight
    ctx.strokeStyle = 'rgba(255, 232, 206, 0.45)';
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath();
    ctx.moveTo(sidePeakX, ridgeY - 0.5 * s);
    ctx.lineTo(rightWallX + roofOver, ridgeY - 0.5 * s);
    ctx.stroke();

    // Soft cast shadow directly beneath the front roof eave
    ctx.fillStyle = 'rgba(30, 20, 14, 0.24)';
    ctx.fillRect(midWallX, topWallY + 1 * s, hw, 2.2 * s);

    // 5. Recessed arched doorway + stone doorstep
    const doorW = Math.max(4 * s, hw * 0.22);
    const doorH = Math.max(6 * s, hh * 0.42);
    const doorX = midWallX + hw * 0.18;
    ctx.fillStyle = pal.windowGlow > 0.45 ? '#7E4527' : '#3C4854';
    ctx.beginPath();
    ctx.roundRect(doorX, y - doorH, doorW, doorH, [doorW * 0.5, doorW * 0.5, 0, 0]);
    ctx.fill();
    ctx.strokeStyle = rgbCss(pal.stoneShade, 0.65);
    ctx.lineWidth = 0.9 * s;
    ctx.stroke();

    // 6. Shuttered paned windows (with warm evening candle glow at dusk/night)
    const winW = Math.max(3.6 * s, hw * 0.19);
    const winH = Math.max(4 * s, hh * 0.25);
    const winY = topWallY + hh * 0.3;
    const winPositions = hw >= 22 * s ? [midWallX + hw * 0.18, midWallX + hw * 0.6] : [midWallX + hw * 0.58];
    const shutterColor = this.mode === 'breeze' ? '#468785' : '#345E78';

    winPositions.forEach((wx, wi) => {
      if (wi === 0 && hh < 17 * s) return;
      // Left & right painted wooden shutters
      ctx.fillStyle = shutterColor;
      ctx.fillRect(wx - 1.4 * s, winY, 1.3 * s, winH);
      ctx.fillRect(wx + winW + 0.1 * s, winY, 1.3 * s, winH);

      // Window glass
      ctx.fillStyle =
        pal.windowGlow > 0.12
          ? `rgba(255, 224, 140, ${(0.38 + pal.windowGlow * 0.62).toFixed(3)})`
          : '#223A4E';
      ctx.fillRect(wx, winY, winW, winH);

      // Delicate window mullion crossbar
      ctx.strokeStyle = 'rgba(255, 250, 240, 0.55)';
      ctx.lineWidth = 0.6 * s;
      ctx.beginPath();
      ctx.moveTo(wx + winW * 0.5, winY);
      ctx.lineTo(wx + winW * 0.5, winY + winH);
      ctx.moveTo(wx, winY + winH * 0.5);
      ctx.lineTo(wx + winW, winY + winH * 0.5);
      ctx.stroke();

      // Tiny cream stone sill
      ctx.fillStyle = 'rgba(255, 250, 240, 0.8)';
      ctx.fillRect(wx - 1 * s, winY + winH, winW + 2 * s, 1 * s);
    });

    // Small wrought-iron balcony railing on taller village homes
    if (hh >= 20 * s && hw >= 24 * s) {
      const bx = midWallX + hw * 0.54;
      const by = topWallY + hh * 0.58;
      ctx.strokeStyle = 'rgba(30, 38, 48, 0.68)';
      ctx.lineWidth = 1 * s;
      ctx.strokeRect(bx, by, hw * 0.3, 3.2 * s);
    }

    // 7. Ground-hugging coastal bushes & bougainvillea flowers anchoring base to hillside
    ctx.fillStyle = rgbCss(pal.ivy, 0.95);
    ctx.beginPath();
    ctx.ellipse(leftWallX + 2.5 * s, y + 0.5 * s, 4.2 * s, 2.6 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(rightWallX - 1.5 * s, y + 0.5 * s, 4.6 * s, 2.8 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    if (variant % 2 === 1) {
      ctx.fillStyle = '#C8526B';
      ctx.beginPath();
      ctx.arc(midWallX + hw * 0.44, y - 2.6 * s, 2 * s, 0, Math.PI * 2);
      ctx.arc(midWallX + hw * 0.48, y - 4.4 * s, 1.5 * s, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * Animates live undulating wave motion directly from the bottom ocean band [horizonRatio .. 1]
   * of the EXACT SAME Classic/Breeze photo used for the sky. Zero separate ocean image, so color,
   * horizon line, lighting, and reflections match the background 100% continuously!
   */
  private drawUnifiedPhotoOcean(
    ctx: CanvasRenderingContext2D,
    source: HTMLCanvasElement | HTMLImageElement,
    horizonRatio: number,
    isPingPong: boolean,
    alpha: number,
    waveAmp: number,
    sliceCount: number,
    phaseOffset: number,
    extraParallax: number
  ): void {
    const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    if (!srcW || !srcH || alpha <= 0.004) return;
    const singleW = isPingPong ? srcW * 0.5 : srcW;
    const neededH = Math.max(
      this.seaY / horizonRatio,
      (this.h - this.seaY + 36) / Math.max(0.08, 1 - horizonRatio),
      this.h + 32
    );
    const scale = Math.max(neededH / srcH, (this.w * 1.18) / singleW);
    const tileW = srcW * scale;
    const drawH = srcH * scale;
    const seaSrcStart = srcH * horizonRatio;
    const seaSrcSpan = Math.max(12, srcH - seaSrcStart);
    const seaDstH = Math.max(24, this.h - this.seaY + 28);
    const sliceDstH = seaDstH / sliceCount;
    const srcBandH = seaSrcSpan / sliceCount;
    const yScale = (sliceDstH + 4.5) / srcBandH;
    const baseScroll = this.worldScroll * 0.14 + this.elapsed * 22;

    const pattern = this.getRepeatXPattern(ctx, source);
    ctx.save();
    ctx.globalAlpha *= alpha;
    for (let i = 0; i < sliceCount; i++) {
      const t = i / sliceCount;
      // Lock horizon slice (t=0) smoothly to the coastline photo, accelerating gently into foreground ripples
      const depthCurve = t * t;
      const swayX =
        Math.sin(this.elapsed * (1.15 + t * 1.05) + t * 3.8 + phaseOffset) * waveAmp * (0.1 + t * 0.9);
      const heaveY =
        Math.cos(this.elapsed * (1.35 + t * 0.75) + t * 3.1 + phaseOffset) * (waveAmp * 0.16) * t;
      const rowScroll =
        ((baseScroll + this.worldScroll * (extraParallax * depthCurve) + this.elapsed * (t * 24) + swayX) % tileW + tileW) %
        tileW;
      const srcY = seaSrcStart + i * srcBandH;
      const destY = this.seaY + i * sliceDstH + heaveY;

      if (pattern) {
        ctx.save();
        ctx.translate(-rowScroll, destY - srcY * yScale);
        ctx.scale(scale, yScale);
        ctx.fillStyle = pattern;
        ctx.fillRect(rowScroll / scale - 2, srcY, this.w / scale + 4, srcBandH);
        ctx.restore();
      } else {
        const snapW = Math.round(tileW);
        for (let x = Math.floor(-rowScroll); x < this.w + 4; x += snapW) {
          ctx.drawImage(source, 0, srcY, srcW, srcBandH, x, destY, snapW, sliceDstH + 4.5);
        }
      }
    }
    ctx.restore();
  }

  private drawUnifiedOceanComposite(
    ctx: CanvasRenderingContext2D,
    bAlpha: number,
    alpha: number,
    waveAmp: number,
    sliceCount: number,
    phaseOffset: number,
    extraParallax: number
  ): void {
    const cSrc = this.classicSkyStrip ?? (this.isImgReady(this.classicSkyImg) ? this.classicSkyImg : null);
    const bSrc = this.breezeSkyStrip ?? (this.isImgReady(this.breezeSkyImg) ? this.breezeSkyImg : null);
    const cPP = Boolean(this.classicSkyStrip);
    const bPP = Boolean(this.breezeSkyStrip);
    if (bSrc && bAlpha >= 0.996) {
      this.drawUnifiedPhotoOcean(ctx, bSrc, 0.755, bPP, alpha, waveAmp, sliceCount, phaseOffset, extraParallax);
      return;
    }
    if (cSrc && bAlpha <= 0.004) {
      this.drawUnifiedPhotoOcean(ctx, cSrc, 0.785, cPP, alpha, waveAmp, sliceCount, phaseOffset, extraParallax);
      return;
    }
    if (cSrc && bSrc) {
      this.drawUnifiedPhotoOcean(ctx, cSrc, 0.785, cPP, alpha, waveAmp, sliceCount, phaseOffset, extraParallax);
      this.drawUnifiedPhotoOcean(ctx, bSrc, 0.755, bPP, alpha * bAlpha, waveAmp, sliceCount, phaseOffset, extraParallax);
    } else if (cSrc) {
      this.drawUnifiedPhotoOcean(ctx, cSrc, 0.785, cPP, alpha, waveAmp, sliceCount, phaseOffset, extraParallax);
    } else if (bSrc) {
      this.drawUnifiedPhotoOcean(ctx, bSrc, 0.755, bPP, alpha, waveAmp, sliceCount, phaseOffset, extraParallax);
    }
  }

  private drawBackSea(ctx: CanvasRenderingContext2D, pal: SkyPalette): void {
    const s = this.scale;
    const seaTop = this.seaY;
    const seaH = this.h - seaTop + 34;
    const tod = this.getTimeOfDayWeights();
    const bAlpha = clamp(this.modeBlend, 0, 1);
    const hasPhoto = Boolean(this.classicSkyStrip || this.breezeSkyStrip || this.isImgReady(this.classicSkyImg) || this.isImgReady(this.breezeSkyImg));

    // 1. Live animated ocean rippling DIRECTLY from the exact same Classic/Breeze photo's own water!
    if (hasPhoto) {
      const waveMult = this.mode === 'breeze' ? 0.78 : 1.08;
      const backSlices = this.w < 768 ? 10 : 15;
      this.drawUnifiedOceanComposite(ctx, bAlpha, 1, 9.5 * s * waveMult, backSlices, 0, 0.34);
    } else {
      const grad = ctx.createLinearGradient(0, seaTop, 0, this.h + 28);
      grad.addColorStop(0, rgbCss(pal.seaHighlight));
      grad.addColorStop(0.55, rgbCss(pal.seaMid));
      grad.addColorStop(1, rgbCss(pal.seaDeep));
      ctx.fillStyle = grad;
      ctx.fillRect(-24, seaTop, this.w + 48, seaH);
    }

    // 2. Unified Evening Sunset / Moonlit Night water grading matching the EXACT sky lighting above!
    if (tod.sunset > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      const sSeaMult = ctx.createLinearGradient(0, seaTop, 0, this.h + 18);
      sSeaMult.addColorStop(0, `rgba(255, 178, 108, ${(tod.sunset * 0.56).toFixed(3)})`);
      sSeaMult.addColorStop(0.45, `rgba(222, 118, 96, ${(tod.sunset * 0.68).toFixed(3)})`);
      sSeaMult.addColorStop(1, `rgba(128, 72, 92, ${(tod.sunset * 0.74).toFixed(3)})`);
      ctx.fillStyle = sSeaMult;
      ctx.fillRect(-24, seaTop - 2, this.w + 48, seaH + 2);
      ctx.restore();

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const sSeaGlow = ctx.createLinearGradient(0, seaTop, 0, seaTop + seaH * 0.55);
      sSeaGlow.addColorStop(0, `rgba(255, 184, 104, ${(tod.sunset * 0.24).toFixed(3)})`);
      sSeaGlow.addColorStop(1, 'rgba(255, 132, 72, 0)');
      ctx.fillStyle = sSeaGlow;
      ctx.fillRect(-24, seaTop, this.w + 48, seaH * 0.55);
      ctx.restore();
    }

    if (tod.night > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      const nSeaMult = ctx.createLinearGradient(0, seaTop, 0, this.h + 18);
      nSeaMult.addColorStop(0, `rgba(52, 78, 128, ${(0.78 * tod.night).toFixed(3)})`);
      nSeaMult.addColorStop(0.55, `rgba(26, 48, 96, ${(0.88 * tod.night).toFixed(3)})`);
      nSeaMult.addColorStop(1, `rgba(12, 24, 58, ${(0.92 * tod.night).toFixed(3)})`);
      ctx.fillStyle = nSeaMult;
      ctx.fillRect(-24, seaTop - 2, this.w + 48, seaH + 2);
      ctx.restore();

      ctx.save();
      ctx.fillStyle = `rgba(6, 14, 34, ${(0.34 * tod.night).toFixed(3)})`;
      ctx.fillRect(-24, seaTop - 2, this.w + 48, seaH + 2);
      ctx.restore();
    }

    // 3. Soft horizon shimmer line blending the static coast seamlessly into rippling water
    const hGlow = ctx.createLinearGradient(0, this.seaY - 12 * s, 0, this.seaY + 18 * s);
    const mistRgb =
      tod.night > 0.5
        ? '34, 56, 98'
        : tod.sunset > 0.45
          ? '248, 162, 102'
          : `${Math.round(pal.skyBottom.r)}, ${Math.round(pal.skyBottom.g)}, ${Math.round(pal.skyBottom.b)}`;
    hGlow.addColorStop(0, `rgba(${mistRgb}, 0)`);
    hGlow.addColorStop(0.45, `rgba(${mistRgb}, ${(tod.night > 0.5 ? 0.24 : 0.16).toFixed(3)})`);
    hGlow.addColorStop(1, `rgba(${mistRgb}, 0)`);
    ctx.fillStyle = hGlow;
    ctx.fillRect(-24, this.seaY - 12 * s, this.w + 48, 30 * s);

    // 4. Shimmering sun / sunset-amber / moonlight-silver glitter path aligned exactly with the sky glow & moon
    const sunX = this.w * (0.8 * (1 - bAlpha) + 0.48 * bAlpha);
    const glintRgb =
      tod.night > 0.55
        ? '216, 232, 255'
        : tod.sunset > 0.45
          ? '255, 188, 102'
          : `${Math.round(pal.sunCore.r)}, ${Math.round(pal.sunCore.g)}, ${Math.round(pal.sunCore.b)}`;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 38; i++) {
      const t = i / 37;
      const depth = t * t;
      const y = this.seaY + 2 * s + depth * Math.min(seaH * 0.88, 122 * s);
      if (y > this.h) break;
      const fanWidth = (28 + depth * 250) * s;
      const wavePhase = this.elapsed * (2.6 + (i % 5) * 0.55) + i * 2.13;
      const sx = sunX + Math.sin(i * 4.17 + this.elapsed * 0.72) * fanWidth * 0.48;
      const shimmer = 0.5 + 0.5 * Math.sin(wavePhase);
      if (shimmer < 0.26) continue;

      const glintW = (10 + depth * 48) * shimmer * s;
      const glintH = (1 + depth * 2.2) * s;
      const alpha = (0.12 + shimmer * 0.56) * (1 - t * 0.45);

      ctx.fillStyle = `rgba(${glintRgb}, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(sx, y, glintW * 0.5, glintH * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();

      if (shimmer > 0.86 && i % 2 === 0) {
        ctx.fillStyle = `rgba(255, 255, 252, ${(alpha * 0.95).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, y, (1.1 + depth * 1.15) * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawSailboats(ctx: CanvasRenderingContext2D, pal: SkyPalette): void {
    for (const sb of this.sailboats) {
      const s = sb.scale * this.scale;
      const y = this.seaY + 4 * this.scale + Math.sin(sb.phase) * 2.5 * this.scale;
      const tilt = Math.cos(sb.phase) * 0.055;
      ctx.save();
      ctx.translate(sb.x, y);
      ctx.rotate(tilt);

      // Wooden hull
      ctx.fillStyle = rgbCss(pal.stoneMortar);
      ctx.beginPath();
      ctx.moveTo(-18 * s, 0);
      ctx.lineTo(18 * s, 0);
      ctx.lineTo(13 * s, 7 * s);
      ctx.lineTo(-14 * s, 7 * s);
      ctx.closePath();
      ctx.fill();

      // Main lateen sail
      ctx.fillStyle = sb.sailColor;
      ctx.beginPath();
      ctx.moveTo(0, -34 * s);
      ctx.quadraticCurveTo(-15 * s, -16 * s, -11 * s, -2 * s);
      ctx.lineTo(2 * s, -2 * s);
      ctx.closePath();
      ctx.fill();

      // Small jib sail
      ctx.fillStyle = rgbCss(pal.cloudLit, 0.88);
      ctx.beginPath();
      ctx.moveTo(2 * s, -26 * s);
      ctx.lineTo(14 * s, -3 * s);
      ctx.lineTo(4 * s, -3 * s);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }
  }

  private drawWindStreaks(ctx: CanvasRenderingContext2D, pal: SkyPalette): void {
    if (this.mode === 'breeze') {
      // Gentle drifting sunlit blossom/pollen motes for calm Breeze ambiance
      ctx.save();
      for (const m of this.breezeMotes) {
        const pulse = 0.45 + 0.45 * Math.sin(m.phase * 1.4);
        ctx.globalAlpha = pulse;
        ctx.fillStyle = m.color;
        ctx.beginPath();
        ctx.ellipse(
          m.x,
          m.y,
          m.size * this.scale * 1.25,
          m.size * this.scale * 0.65,
          Math.sin(m.phase) * 0.6,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.strokeStyle = rgbCss(pal.cloudLit, 0.24);
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.6 * this.scale;
    for (const ws of this.windStreaks) {
      ctx.globalAlpha = ws.alpha;
      ctx.beginPath();
      ctx.moveTo(ws.x, ws.y);
      ctx.lineTo(ws.x + ws.len * this.scale, ws.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawColumnPair(ctx: CanvasRenderingContext2D, obs: Obstacle, pal: SkyPalette): void {
    const gapTop = obs.gapY - obs.gapSize * 0.5;
    const gapBottom = obs.gapY + obs.gapSize * 0.5;

    // Top column (hangs from above the sky)
    this.drawSingleColumn(ctx, obs.x, -28, obs.width, gapTop + 28, true, obs, pal);

    // Bottom column (rises cleanly from the sea)
    this.drawSingleColumn(ctx, obs.x, gapBottom, obs.width, this.seaY - gapBottom + 18, false, obs, pal);

    // Milestone archway pennant line & warm glowing brass lantern
    if (obs.isMilestone) {
      ctx.save();
      const midX = obs.x + obs.width * 0.5;
      // Subtle festive pennant ribbon strung across top inside gap edge
      ctx.strokeStyle = rgbCss(pal.brass, 0.9);
      ctx.lineWidth = 2 * this.scale;
      ctx.beginPath();
      ctx.moveTo(obs.x - 6 * this.scale, gapTop + 2 * this.scale);
      ctx.quadraticCurveTo(midX, gapTop + 18 * this.scale, obs.x + obs.width + 6 * this.scale, gapTop + 2 * this.scale);
      ctx.stroke();

      // Tiny triangular pennants
      const pCount = 5;
      for (let i = 0; i < pCount; i++) {
        const t = (i + 0.5) / pCount;
        const px = obs.x + t * obs.width;
        const sag = 4 * t * (1 - t) * 16 * this.scale;
        const py = gapTop + 2 * this.scale + sag;
        ctx.fillStyle = i % 2 === 0 ? obs.bannerColor : rgbCss(pal.sunCore);
        ctx.beginPath();
        ctx.moveTo(px - 5 * this.scale, py);
        ctx.lineTo(px + 5 * this.scale, py);
        ctx.lineTo(px, py + 11 * this.scale + Math.sin(this.elapsed * 5 + i) * 2 * this.scale);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Subtle brass wind-brackets for drifting columns so motion is instantly readable
    if (obs.driftAmp > 0) {
      ctx.save();
      const arrowYTop = gapTop - 22 * this.scale;
      const arrowYBot = gapBottom + 22 * this.scale;
      const bob = Math.sin(this.elapsed * 4 + obs.driftPhase) * 2.5 * this.scale;
      ctx.fillStyle = rgbCss(pal.brass, 0.85);
      // Small brass chevron on top cornice face
      ctx.beginPath();
      ctx.moveTo(obs.x + obs.width * 0.5, arrowYTop - 5 * this.scale + bob);
      ctx.lineTo(obs.x + obs.width * 0.5 - 6 * this.scale, arrowYTop + 2 * this.scale + bob);
      ctx.lineTo(obs.x + obs.width * 0.5 + 6 * this.scale, arrowYTop + 2 * this.scale + bob);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(obs.x + obs.width * 0.5, arrowYBot + 5 * this.scale - bob);
      ctx.lineTo(obs.x + obs.width * 0.5 - 6 * this.scale, arrowYBot - 2 * this.scale - bob);
      ctx.lineTo(obs.x + obs.width * 0.5 + 6 * this.scale, arrowYBot - 2 * this.scale - bob);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  private drawSingleColumn(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    isTop: boolean,
    obs: Obstacle,
    pal: SkyPalette
  ): void {
    if (h <= 0) return;
    const s = this.scale;
    const capH = 24 * s;
    const capOverhang = 9 * s;
    const capY = isTop ? y + h - capH : y;
    const nightWeight = clamp(1 - pal.celestialAlpha, 0, 1);

    ctx.save();

    // Subtle soft atmospheric depth shadow behind shaft so stone floats in 3D daylight
    ctx.fillStyle = 'rgba(10, 22, 34, 0.22)';
    ctx.fillRect(x + 5 * s, y, w, h);

    // 1. Real 4K weathered travertine limestone masonry mapped seamlessly onto shaft
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    if (this.isImgReady(this.limestoneImg)) {
      const img = this.limestoneImg;
      const tileW = Math.max(w * 2.15, 190 * s);
      const tileH = tileW * (img.naturalHeight / img.naturalWidth);
      const sxOff = -((obs.id * 47) % Math.max(1, tileW - w));
      for (let ty = y - ((obs.id * 31) % Math.round(tileH)); ty < y + h; ty += tileH) {
        ctx.drawImage(img, x + sxOff, ty, tileW, tileH + 1);
      }
    } else {
      const fallbackGrad = ctx.createLinearGradient(x, 0, x + w, 0);
      fallbackGrad.addColorStop(0, rgbCss(pal.stoneLit));
      fallbackGrad.addColorStop(0.7, rgbCss(pal.stoneShade));
      fallbackGrad.addColorStop(1, rgbCss(pal.stoneMortar));
      ctx.fillStyle = fallbackGrad;
      ctx.fillRect(x, y, w, h);
    }

    // Realistic cylindrical directional lighting (bright sunlit rim on right/sun side, deep ambient shadow opposite)
    const sunOnRight = this.modeBlend < 0.65;
    const cylGrad = ctx.createLinearGradient(x, 0, x + w, 0);
    if (sunOnRight) {
      cylGrad.addColorStop(0, 'rgba(14, 24, 34, 0.42)');
      cylGrad.addColorStop(0.24, 'rgba(20, 30, 38, 0.14)');
      cylGrad.addColorStop(0.66, 'rgba(255, 248, 232, 0.08)');
      cylGrad.addColorStop(0.9, 'rgba(255, 240, 204, 0.24)');
      cylGrad.addColorStop(1, 'rgba(18, 24, 32, 0.18)');
    } else {
      cylGrad.addColorStop(0, 'rgba(255, 244, 224, 0.2)');
      cylGrad.addColorStop(0.35, 'rgba(255, 248, 236, 0.04)');
      cylGrad.addColorStop(0.82, 'rgba(18, 28, 38, 0.22)');
      cylGrad.addColorStop(1, 'rgba(12, 22, 34, 0.4)');
    }
    ctx.fillStyle = cylGrad;
    ctx.fillRect(x, y, w, h);

    // Subtle atmospheric time-of-day color tint on stone
    if (nightWeight > 0.05) {
      ctx.fillStyle = rgbCss(pal.skyTop, nightWeight * 0.56);
      ctx.fillRect(x, y, w, h);
    } else {
      ctx.fillStyle = rgbCss(pal.stoneLit, 0.1);
      ctx.fillRect(x, y, w, h);
    }

    // Crisp sunlight rim line on sun-facing edge (zero black ink outline!)
    const rimX = sunOnRight ? x + w - 2.5 * s : x + 0.5 * s;
    ctx.fillStyle = `rgba(255, 246, 218, ${(0.42 * (1 - nightWeight * 0.65)).toFixed(3)})`;
    ctx.fillRect(rimX, y, 2.2 * s, h);

    // Deep soft ambient occlusion shadow cast by cornice overhang
    const aoGrad = isTop
      ? ctx.createLinearGradient(0, capY - 22 * s, 0, capY)
      : ctx.createLinearGradient(0, capY + capH, 0, capY + capH + 22 * s);
    if (isTop) {
      aoGrad.addColorStop(0, 'rgba(16, 14, 12, 0)');
      aoGrad.addColorStop(1, 'rgba(16, 14, 12, 0.52)');
      ctx.fillStyle = aoGrad;
      ctx.fillRect(x, capY - 22 * s, w, 22 * s);
    } else {
      aoGrad.addColorStop(0, 'rgba(16, 14, 12, 0.52)');
      aoGrad.addColorStop(1, 'rgba(16, 14, 12, 0)');
      ctx.fillStyle = aoGrad;
      ctx.fillRect(x, capY + capH, w, 22 * s);
    }

    // Soft sea-spray moisture darkening near waterline on lower columns
    if (!isTop) {
      const wetGrad = ctx.createLinearGradient(0, this.seaY - 34 * s, 0, this.seaY + 18);
      wetGrad.addColorStop(0, 'rgba(18, 42, 48, 0)');
      wetGrad.addColorStop(1, 'rgba(12, 34, 44, 0.42)');
      ctx.fillStyle = wetGrad;
      ctx.fillRect(x, this.seaY - 34 * s, w, 52 * s);
    }
    ctx.restore();

    // 2. Sculpted weathered travertine cornice capital (no flat cartoon outlines)
    const cx = x - capOverhang;
    const cw = w + capOverhang * 2;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cx, capY, cw, capH, 3 * s);
    ctx.clip();

    if (this.isImgReady(this.limestoneImg)) {
      ctx.drawImage(this.limestoneImg, cx, capY - 10 * s, cw * 1.4, cw * 0.9);
    } else {
      ctx.fillStyle = rgbCss(pal.capLit);
      ctx.fillRect(cx, capY, cw, capH);
    }

    // Warm terracotta weathered glaze + 3D cylindrical cornice shading
    ctx.fillStyle = rgbCss(pal.capLit, 0.34);
    ctx.fillRect(cx, capY, cw, capH);

    const capShade = ctx.createLinearGradient(cx, 0, cx + cw, 0);
    capShade.addColorStop(0, 'rgba(14, 18, 24, 0.38)');
    capShade.addColorStop(0.55, 'rgba(255, 244, 224, 0.08)');
    capShade.addColorStop(0.88, 'rgba(255, 240, 206, 0.28)');
    capShade.addColorStop(1, 'rgba(18, 22, 28, 0.24)');
    ctx.fillStyle = capShade;
    ctx.fillRect(cx, capY, cw, capH);

    // Top & bottom beveled stone lip highlights/shadows for real architectural depth
    const lipLightY = isTop ? capY + capH - 3.5 * s : capY;
    const lipDarkY = isTop ? capY : capY + capH - 4 * s;
    ctx.fillStyle = `rgba(255, 248, 228, ${(0.38 * (1 - nightWeight * 0.55)).toFixed(3)})`;
    ctx.fillRect(cx, lipLightY, cw, 3.2 * s);
    ctx.fillStyle = 'rgba(12, 14, 18, 0.42)';
    ctx.fillRect(cx, lipDarkY, cw, 4 * s);

    // Subtle recessed dentil moulding shadows
    const dY = isTop ? capY + 5 * s : capY + capH - 10 * s;
    for (let dx = cx + 7 * s; dx < cx + cw - 9 * s; dx += 11 * s) {
      ctx.fillStyle = 'rgba(18, 16, 14, 0.28)';
      ctx.fillRect(dx, dY, 5 * s, 5 * s);
      ctx.fillStyle = 'rgba(255, 246, 226, 0.14)';
      ctx.fillRect(dx + 5 * s, dY, 1.5 * s, 5 * s);
    }

    if (nightWeight > 0.05) {
      ctx.fillStyle = rgbCss(pal.skyTop, nightWeight * 0.5);
      ctx.fillRect(cx, capY, cw, capH);
    }
    ctx.restore();

    // 3. Natural multi-tone swaying ivy tendrils (tapered sunlit leaves, zero flat ovals)
    const strands = isTop ? obs.ivyTop : obs.ivyBottom;
    const anchorY = isTop ? capY : capY + capH;
    const dir = isTop ? -1 : 1;
    for (const st of strands) {
      if (st.length > h * 0.78) continue;
      const sway = Math.sin(this.elapsed * 1.9 + st.phase) * 5.2 * s;
      const sx = x + st.offsetX;
      ctx.strokeStyle = 'rgba(42, 62, 34, 0.78)';
      ctx.lineWidth = 1.4 * s;
      ctx.beginPath();
      ctx.moveTo(sx, anchorY);
      ctx.quadraticCurveTo(sx + sway, anchorY + dir * st.length * 0.5, sx + sway * 1.4, anchorY + dir * st.length);
      ctx.stroke();

      for (let i = 1; i <= st.leaves; i++) {
        const lt = i / st.leaves;
        const lx = sx + sway * lt * 1.25;
        const ly = anchorY + dir * st.length * lt;
        const side = i % 2 === 0 ? 1 : -1;
        const lSize = (4.5 - lt * 1.2) * s;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(side * (0.48 + lt * 0.18));
        ctx.fillStyle = i % 3 === 0 ? rgbCss(pal.ivy, 0.92) : 'rgba(62, 92, 46, 0.9)';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(side * lSize * 0.65, -lSize * 0.55, side * lSize * 1.35, 0);
        ctx.quadraticCurveTo(side * lSize * 0.65, lSize * 0.55, 0, 0);
        ctx.fill();
        ctx.fillStyle = 'rgba(182, 206, 134, 0.34)';
        ctx.beginPath();
        ctx.moveTo(side * lSize * 0.2, -lSize * 0.12);
        ctx.lineTo(side * lSize * 1.05, 0);
        ctx.lineTo(side * lSize * 0.2, 0.08 * lSize);
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.restore();
  }

  private drawCoin(ctx: CanvasRenderingContext2D, coin: Coin, _pal: SkyPalette): void {
    const scalePop = coin.collected ? 1 + coin.collectAnim * 0.9 : 1;
    const alpha = coin.collected ? Math.max(0, 1 - coin.collectAnim) : 1;
    const spin = 0.36 + Math.abs(Math.cos(this.elapsed * 2.9 + coin.bobPhase)) * 0.64;

    ctx.save();
    ctx.translate(coin.x, coin.y);
    ctx.globalAlpha = alpha;

    // Soft optical sunlight bloom
    const halo = ctx.createRadialGradient(0, 0, coin.radius * 0.2, 0, 0, coin.radius * 2.4);
    halo.addColorStop(0, 'rgba(255, 224, 132, 0.44)');
    halo.addColorStop(0.55, 'rgba(255, 212, 108, 0.14)');
    halo.addColorStop(1, 'rgba(255, 212, 108, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, coin.radius * 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.scale(spin * scalePop, scalePop);

    // Metallic rim thickness for realistic 3D coin bevel
    const rimGrad = ctx.createLinearGradient(-coin.radius, -coin.radius, coin.radius, coin.radius);
    rimGrad.addColorStop(0, '#FFF1B8');
    rimGrad.addColorStop(0.35, '#D9A034');
    rimGrad.addColorStop(0.7, '#996715');
    rimGrad.addColorStop(1, '#F2C964');
    ctx.fillStyle = rimGrad;
    ctx.beginPath();
    ctx.arc(0, 0, coin.radius, 0, Math.PI * 2);
    ctx.fill();

    // Brushed antique gold inner face
    const faceGrad = ctx.createRadialGradient(
      -coin.radius * 0.28,
      -coin.radius * 0.3,
      coin.radius * 0.1,
      0,
      0,
      coin.radius * 0.85
    );
    faceGrad.addColorStop(0, '#FFF4C8');
    faceGrad.addColorStop(0.5, '#E3B044');
    faceGrad.addColorStop(1, '#A46E1B');
    ctx.fillStyle = faceGrad;
    ctx.beginPath();
    ctx.arc(0, 0, coin.radius * 0.78, 0, Math.PI * 2);
    ctx.fill();

    // Subtle embossed compass-star relief
    ctx.fillStyle = 'rgba(130, 82, 14, 0.55)';
    ctx.beginPath();
    ctx.moveTo(0, -coin.radius * 0.46);
    ctx.lineTo(coin.radius * 0.18, -coin.radius * 0.12);
    ctx.lineTo(coin.radius * 0.42, 0);
    ctx.lineTo(coin.radius * 0.18, coin.radius * 0.12);
    ctx.lineTo(0, coin.radius * 0.46);
    ctx.lineTo(-coin.radius * 0.18, coin.radius * 0.12);
    ctx.lineTo(-coin.radius * 0.42, 0);
    ctx.lineTo(-coin.radius * 0.18, -coin.radius * 0.12);
    ctx.closePath();
    ctx.fill();

    // Specular glare sweep
    ctx.fillStyle = 'rgba(255, 255, 240, 0.52)';
    ctx.beginPath();
    ctx.ellipse(-coin.radius * 0.24, -coin.radius * 0.3, coin.radius * 0.36, coin.radius * 0.14, -0.55, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawBirdWaterShadow(ctx: CanvasRenderingContext2D): void {
    const dist = Math.max(0, this.seaY - this.bird.y);
    const t = clamp(1 - dist / (this.seaY * 0.9), 0.12, 1);
    ctx.save();
    ctx.fillStyle = `rgba(12, 34, 48, ${(0.28 * t).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(this.bird.x, this.seaY + 5 * this.scale, (14 + (1 - t) * 18) * this.scale, (3.2 + (1 - t) * 2) * this.scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawBirdTrail(ctx: CanvasRenderingContext2D): void {
    const trail = this.bird.trail;
    if (trail.length < 3) return;
    const isGolden = this.streak >= 2 || this.bird.shimmer > 0.15;

    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < trail.length - 1; i++) {
      const p0 = trail[i];
      const p1 = trail[i + 1];
      const ratio = 1 - i / trail.length;
      const alpha = ratio * Math.min(p0.life, 1) * (isGolden ? 0.34 : 0.14);
      ctx.strokeStyle = isGolden
        ? `rgba(255, 232, 162, ${alpha.toFixed(3)})`
        : `rgba(248, 252, 255, ${alpha.toFixed(3)})`;
      ctx.lineWidth = (1.2 + ratio * 3.8) * this.scale;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawKingfisher(ctx: CanvasRenderingContext2D): void {
    const b = this.bird;
    const s = this.scale * 1.15;

    // Asymmetric aerodynamic wing-stroke waveform: fast forceful downstroke, tucked graceful recovery upstroke
    const cycle = ((b.wingPhase % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const phaseNorm = cycle / (Math.PI * 2);
    // Downstroke occupies ~38% of cycle (snappy power), upstroke ~62% (smooth recovery)
    let wingStroke = 0;
    let featherSplay = 0;
    if (phaseNorm < 0.38) {
      const t = phaseNorm / 0.38;
      wingStroke = Math.cos(t * Math.PI); // +1 (high) -> -1 (low power push)
      featherSplay = Math.sin(t * Math.PI) * 0.95; // primary feathers fan wide on downstroke
    } else {
      const t = (phaseNorm - 0.38) / 0.62;
      wingStroke = -Math.cos(t * Math.PI); // -1 -> +1 smooth return
      featherSplay = (1 - Math.sin(t * Math.PI)) * 0.22; // sleek tucked fold on recovery
    }

    const boostAmp = 1 + b.wingFlapBoost * 0.55;
    const isGliding = this.phase === 'PLAYING' && b.vy > 45 * this.scale && b.wingFlapBoost < 0.12;
    const effStroke = isGliding ? wingStroke * 0.34 + 0.18 : wingStroke * boostAmp;
    const wingAngle = -0.32 - effStroke * 0.72;
    // Natural aerodynamic body heave counteracting wing downstroke lift
    const bodyHeaveY = -effStroke * 2.4 * s;

    // --- 4K PHOTOREALISTIC KINGFISHER (Show real wildlife photo immediately once ANY pose decodes!) ---
    const anyBird = this.kingfisherFrames[1] ?? this.kingfisherFrames[0] ?? this.kingfisherFrames[2];
    if (anyBird) {
      const fUp = this.kingfisherFrames[0] ?? anyBird;
      const fMid = this.kingfisherFrames[1] ?? anyBird;
      const fDown = this.kingfisherFrames[2] ?? anyBird;
      ctx.save();
      ctx.translate(b.x, b.y + bodyHeaveY);
      ctx.rotate(b.angle * 0.86);
      // Subtle aerodynamic pitch-squash during energetic flaps
      const sqX = 1 + (b.squashX - 1) * 0.5;
      const sqY = 1 + (b.squashY - 1) * 0.5;
      ctx.scale(sqX, sqY);

      // Optional soft golden sunlight bloom on coin collection
      if (b.shimmer > 0.04) {
        const glow = ctx.createRadialGradient(0, 0, 8 * s, 0, 0, 46 * s);
        glow.addColorStop(0, `rgba(255, 228, 146, ${(b.shimmer * 0.44).toFixed(3)})`);
        glow.addColorStop(1, 'rgba(255, 228, 146, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, 46 * s, 0, Math.PI * 2);
        ctx.fill();
      }

      // Compute continuous wing pose index across [0=UP, 1=MID, 2=DOWN]
      let frameA: HTMLCanvasElement;
      let frameB: HTMLCanvasElement;
      let blendT = 0;

      if (isGliding) {
        // Hold sleek soaring glide pose with subtle living micro-bob
        frameA = fMid;
        frameB = fUp;
        blendT = 0.08 + 0.08 * Math.sin(this.elapsed * 3.8);
      } else {
        // Map asymmetric wingStroke (+1 high -> -1 low) cleanly across the 3 photographic poses
        const posePos = clamp((1 - Math.max(-1, Math.min(1, wingStroke))) * 1.0, 0, 2); // 0=UP, 1=MID, 2=DOWN
        if (posePos <= 1) {
          frameA = fUp;
          frameB = fMid;
          blendT = posePos;
        } else {
          frameA = fMid;
          frameB = fDown;
          blendT = posePos - 1;
        }
      }

      // Scale & anchor exactly around the Kingfisher's torso center (0.51w, 0.62h in source 16:9 photos)
      const drawW = 148 * s;
      const drawH = drawW * (9 / 16);
      const dx = -drawW * 0.51;
      const dy = -drawH * 0.62;

      // Zero per-frame ctx.filter (massive mobile 60fps boost — keeps every 4K feather razor-sharp!)
      const nightWeight = clamp(1 - this.currentPalette.celestialAlpha, 0, 1);

      // Subtle optical motion-blur wing ghost on vigorous downstroke snaps
      if (!isGliding && phaseNorm < 0.34 && (b.wingFlapBoost > 0.16 || b.vy < -50 * this.scale)) {
        ctx.save();
        ctx.globalAlpha = 0.2 + b.wingFlapBoost * 0.16;
        ctx.translate(-3 * s, -2 * s);
        ctx.drawImage(frameA, dx, dy, drawW, drawH);
        ctx.restore();
      }

      // Smooth photorealistic crossfade between consecutive real feather poses (zero sky bleed!)
      const easeT = blendT * blendT * (3 - 2 * blendT);
      if (easeT < 0.5) {
        ctx.globalAlpha = 1;
        ctx.drawImage(frameA, dx, dy, drawW, drawH);
        if (easeT > 0.04) {
          ctx.globalAlpha = Math.min(1, easeT * 1.25);
          ctx.drawImage(frameB, dx, dy, drawW, drawH);
        }
      } else {
        ctx.globalAlpha = 1;
        ctx.drawImage(frameB, dx, dy, drawW, drawH);
        if (easeT < 0.96) {
          ctx.globalAlpha = Math.min(1, (1 - easeT) * 1.25);
          ctx.drawImage(frameA, dx, dy, drawW, drawH);
        }
      }
      ctx.globalAlpha = 1;
      if (nightWeight > 0.22) {
        // Ultra-fast subtle atmospheric dimming cue on dark nights without software filter stalls
        ctx.globalAlpha = 1;
      }

      ctx.restore();
      return;
    }

    // Graceful procedural fallback while the 4K photographic sprites finish decoding
    ctx.save();
    ctx.translate(b.x, b.y + bodyHeaveY);
    ctx.rotate(b.angle);
    ctx.scale(b.squashX, b.squashY);

    // Optional soft sunlit shimmer after collecting a coin
    if (b.shimmer > 0.04) {
      const glow = ctx.createRadialGradient(0, 0, 5 * s, 0, 0, 38 * s);
      glow.addColorStop(0, `rgba(255, 228, 146, ${(b.shimmer * 0.42).toFixed(3)})`);
      glow.addColorStop(1, 'rgba(255, 228, 146, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 38 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    // 1. Far articulated wing (darker backlit depth layer with individual feather tips)
    ctx.save();
    ctx.translate(2 * s, -4.5 * s);
    ctx.rotate(wingAngle * 0.88 - 0.22);
    const farWingGrad = ctx.createLinearGradient(-4 * s, -16 * s, -22 * s, 2 * s);
    farWingGrad.addColorStop(0, '#0C3D5C');
    farWingGrad.addColorStop(0.55, '#082A42');
    farWingGrad.addColorStop(1, '#041827');
    ctx.fillStyle = farWingGrad;
    ctx.beginPath();
    ctx.moveTo(2 * s, 1 * s);
    ctx.quadraticCurveTo(-8 * s, -16 * s, -25 * s, -12 * s);
    ctx.quadraticCurveTo(-18 * s, -3 * s, -11 * s, 2 * s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 2. Layered tapered tail feathers (fan dynamically with lift)
    const tailFan = 0.04 + Math.max(0, -b.vy / (420 * this.scale)) * 0.16;
    ctx.save();
    ctx.translate(-14.5 * s, 2.2 * s);
    for (let tIdx = -1; tIdx <= 1; tIdx++) {
      ctx.save();
      ctx.rotate(tIdx * tailFan + (tIdx === 0 ? 0.02 : 0));
      const tGrad = ctx.createLinearGradient(0, 0, -21 * s, 2 * s);
      tGrad.addColorStop(0, tIdx === 0 ? '#186E9E' : '#0E486B');
      tGrad.addColorStop(1, '#06263A');
      ctx.fillStyle = tGrad;
      ctx.beginPath();
      ctx.moveTo(1 * s, -1.5 * s);
      ctx.quadraticCurveTo(-11 * s, -2.6 * s + tIdx * 1.4 * s, -20 * s + Math.abs(tIdx) * 3 * s, tIdx * 2.2 * s);
      ctx.quadraticCurveTo(-10 * s, 3.2 * s + tIdx * 1.4 * s, 1 * s, 2.4 * s);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // 3. Soft realistic body plumage (ZERO cartoon ink outlines!)
    const breastGrad = ctx.createRadialGradient(4 * s, 5.5 * s, 2 * s, 1 * s, 3 * s, 18 * s);
    breastGrad.addColorStop(0, '#FFF6E8');
    breastGrad.addColorStop(0.32, '#F0A464');
    breastGrad.addColorStop(0.68, '#CC6328');
    breastGrad.addColorStop(1, '#7D3212');
    ctx.fillStyle = breastGrad;
    ctx.beginPath();
    ctx.ellipse(0, 1.8 * s, 17.2 * s, 11.4 * s, -0.06, 0, Math.PI * 2);
    ctx.fill();

    // Delicate feather-barb chest shading
    ctx.fillStyle = 'rgba(255, 248, 232, 0.36)';
    for (let f = 0; f < 5; f++) {
      ctx.beginPath();
      ctx.ellipse((7 - f * 3.1) * s, (7.4 - (f % 2) * 1.2) * s, 3.4 * s, 1.4 * s, -0.15, 0, Math.PI * 2);
      ctx.fill();
    }

    // Iridescent cobalt-cerulean kingfisher mantle & sleek aerodynamic head crown
    const mantleGrad = ctx.createLinearGradient(-15 * s, -12 * s, 14 * s, 2 * s);
    mantleGrad.addColorStop(0, '#0E3F63');
    mantleGrad.addColorStop(0.42, '#1A73A8');
    mantleGrad.addColorStop(0.75, '#29B2C9');
    mantleGrad.addColorStop(1, '#0F5380');
    ctx.fillStyle = mantleGrad;
    ctx.beginPath();
    ctx.moveTo(-17 * s, 1.5 * s);
    ctx.bezierCurveTo(-12 * s, -12.8 * s, 9 * s, -14.2 * s, 16.2 * s, -3.2 * s);
    ctx.bezierCurveTo(7.5 * s, -1.6 * s, -4.5 * s, 2.2 * s, -17 * s, 1.5 * s);
    ctx.closePath();
    ctx.fill();

    // Shimmering electric cyan dorsal crest sheen
    const sheenGrad = ctx.createLinearGradient(-10 * s, -9 * s, 12 * s, -3 * s);
    sheenGrad.addColorStop(0, 'rgba(64, 214, 224, 0)');
    sheenGrad.addColorStop(0.45, 'rgba(92, 236, 242, 0.62)');
    sheenGrad.addColorStop(1, 'rgba(42, 164, 198, 0.1)');
    ctx.fillStyle = sheenGrad;
    ctx.beginPath();
    ctx.moveTo(-13 * s, -1.5 * s);
    ctx.quadraticCurveTo(0, -10.5 * s, 13 * s, -4.5 * s);
    ctx.quadraticCurveTo(0, -2.6 * s, -13 * s, -1.5 * s);
    ctx.closePath();
    ctx.fill();

    // Warm backlit golden sunlight rim across crown & neck
    ctx.strokeStyle = 'rgba(255, 244, 206, 0.52)';
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath();
    ctx.arc(3 * s, -0.8 * s, 11.4 * s, -Math.PI * 0.78, -Math.PI * 0.16);
    ctx.stroke();

    // Expressive nape crest feathers lagging naturally with airspeed
    ctx.save();
    ctx.translate(3.5 * s, -10.6 * s);
    ctx.rotate(-0.2 + b.crestLag * 0.28);
    ctx.fillStyle = '#16608C';
    ctx.beginPath();
    ctx.moveTo(1 * s, 1 * s);
    ctx.quadraticCurveTo(-5 * s, -5.2 * s, -10.5 * s, -3.5 * s);
    ctx.quadraticCurveTo(-6 * s, 0.5 * s, 1 * s, 1 * s);
    ctx.fill();
    ctx.restore();

    // Subtle ear-covert chestnut & cream throat patch (authentic common kingfisher markings)
    ctx.fillStyle = '#E68A47';
    ctx.beginPath();
    ctx.ellipse(9.5 * s, 1.2 * s, 4.4 * s, 2.4 * s, 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 248, 238, 0.85)';
    ctx.beginPath();
    ctx.ellipse(9.2 * s, 4.4 * s, 3.8 * s, 1.8 * s, -0.1, 0, Math.PI * 2);
    ctx.fill();

    // 4. Sleek tapering realistic Kingfisher bill (dark slate-black upper ridge, warm amber lower base)
    const upperBill = ctx.createLinearGradient(14 * s, -4 * s, 29 * s, -0.8 * s);
    upperBill.addColorStop(0, '#2F363D');
    upperBill.addColorStop(0.6, '#1B2026');
    upperBill.addColorStop(1, '#0F1317');
    ctx.fillStyle = upperBill;
    ctx.beginPath();
    ctx.moveTo(14.2 * s, -3.9 * s);
    ctx.lineTo(29.2 * s, -0.8 * s);
    ctx.lineTo(14.2 * s, -0.3 * s);
    ctx.closePath();
    ctx.fill();

    const lowerBill = ctx.createLinearGradient(14 * s, -0.3 * s, 28 * s, 2 * s);
    lowerBill.addColorStop(0, '#C95A2E');
    lowerBill.addColorStop(0.45, '#5C3022');
    lowerBill.addColorStop(1, '#14171A');
    ctx.fillStyle = lowerBill;
    ctx.beginPath();
    ctx.moveTo(14.2 * s, -0.3 * s);
    ctx.lineTo(29.2 * s, -0.8 * s);
    ctx.lineTo(14.2 * s, 2.2 * s);
    ctx.closePath();
    ctx.fill();

    // Specular sunlight edge gleaming along culmen ridge of bill
    ctx.strokeStyle = 'rgba(255, 250, 235, 0.42)';
    ctx.lineWidth = 0.85 * s;
    ctx.beginPath();
    ctx.moveTo(15 * s, -3.2 * s);
    ctx.lineTo(27.5 * s, -0.9 * s);
    ctx.stroke();

    // 5. Realistic glossy obsidian eye with curved sky reflection catchlight
    const ex = 10.6 * s;
    const ey = -4 * s;
    if (b.stunned) {
      ctx.strokeStyle = 'rgba(14, 24, 34, 0.9)';
      ctx.lineWidth = 1.6 * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - 2.3 * s, ey - 2.3 * s);
      ctx.lineTo(ex + 2.3 * s, ey + 2.3 * s);
      ctx.moveTo(ex + 2.3 * s, ey - 2.3 * s);
      ctx.lineTo(ex - 2.3 * s, ey + 2.3 * s);
      ctx.stroke();
    } else if (b.blinking) {
      ctx.strokeStyle = '#0D2233';
      ctx.lineWidth = 1.5 * s;
      ctx.beginPath();
      ctx.moveTo(ex - 2.4 * s, ey + 0.1 * s);
      ctx.lineTo(ex + 2.4 * s, ey + 0.4 * s);
      ctx.stroke();
    } else {
      // Subtle feathered eye socket shadow
      ctx.fillStyle = 'rgba(8, 22, 34, 0.55)';
      ctx.beginPath();
      ctx.arc(ex, ey, 3.2 * s, 0, Math.PI * 2);
      ctx.fill();
      // Glossy dark iris
      const eyeGrad = ctx.createRadialGradient(ex - 0.6 * s, ey - 0.8 * s, 0.3 * s, ex, ey, 2.5 * s);
      eyeGrad.addColorStop(0, '#2B3E4D');
      eyeGrad.addColorStop(0.65, '#070E14');
      eyeGrad.addColorStop(1, '#03070B');
      ctx.fillStyle = eyeGrad;
      ctx.beginPath();
      ctx.arc(ex, ey, 2.55 * s, 0, Math.PI * 2);
      ctx.fill();
      // Sky highlight catchlight
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.beginPath();
      ctx.arc(ex + 0.9 * s, ey - 0.95 * s, 0.85 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(182, 232, 255, 0.48)';
      ctx.beginPath();
      ctx.arc(ex - 0.8 * s, ey + 1 * s, 0.45 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft ambient occlusion shadow beneath wing shoulder joint
    ctx.fillStyle = 'rgba(8, 20, 32, 0.28)';
    ctx.beginPath();
    ctx.ellipse(-2 * s, 1.5 * s, 10 * s, 4.5 * s, -0.1, 0, Math.PI * 2);
    ctx.fill();

    // 6. Articulated foreground wing with 7 individual flexing primary/secondary feathers + motion blur
    ctx.save();
    ctx.translate(-1.2 * s, -1.2 * s);
    ctx.rotate(wingAngle);

    // Subtle motion-blur feather sweep on snappy downstrokes
    if (phaseNorm < 0.36 && (b.wingFlapBoost > 0.14 || b.vy < -30 * this.scale)) {
      ctx.save();
      ctx.rotate(-0.24);
      ctx.globalAlpha = 0.22 + b.wingFlapBoost * 0.18;
      ctx.fillStyle = '#2BB5CE';
      ctx.beginPath();
      ctx.moveTo(2 * s, -1 * s);
      ctx.quadraticCurveTo(-12 * s, -22 * s, -28 * s, -14 * s);
      ctx.quadraticCurveTo(-18 * s, -4 * s, -6 * s, 2 * s);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Individual overlapping primary & secondary flight feathers fanning apart on downstroke
    const featherCount = 7;
    for (let i = 0; i < featherCount; i++) {
      const ft = i / (featherCount - 1);
      const fanAngle = -0.34 + ft * (0.58 + featherSplay * 0.28);
      const fLen = (27 - ft * 9.5) * s;
      const fWidth = (3.4 - ft * 0.65) * s;
      ctx.save();
      ctx.rotate(fanAngle);
      const fGrad = ctx.createLinearGradient(0, 0, -fLen, 0);
      fGrad.addColorStop(0, '#1B7BA8');
      fGrad.addColorStop(0.5, '#0F4F76');
      fGrad.addColorStop(1, '#07273C');
      ctx.fillStyle = fGrad;
      ctx.beginPath();
      ctx.moveTo(2 * s, -fWidth * 0.45);
      ctx.quadraticCurveTo(-fLen * 0.55, -fWidth * 0.95, -fLen, -fWidth * 0.12);
      ctx.quadraticCurveTo(-fLen * 0.58, fWidth * 0.72, 2 * s, fWidth * 0.45);
      ctx.closePath();
      ctx.fill();

      // Delicate sunlit leading edge sheen on primary tips
      if (i < 4) {
        ctx.strokeStyle = 'rgba(130, 232, 248, 0.26)';
        ctx.lineWidth = 0.7 * s;
        ctx.beginPath();
        ctx.moveTo(-fLen * 0.25, -fWidth * 0.5);
        ctx.lineTo(-fLen * 0.92, -fWidth * 0.15);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Iridescent turquoise upper wing covert mantle covering feather bases
    const covGrad = ctx.createLinearGradient(4 * s, -6 * s, -16 * s, 2 * s);
    covGrad.addColorStop(0, '#44D8DE');
    covGrad.addColorStop(0.5, '#1D94B8');
    covGrad.addColorStop(1, '#0F5278');
    ctx.fillStyle = covGrad;
    ctx.beginPath();
    ctx.moveTo(4.5 * s, -1.2 * s);
    ctx.quadraticCurveTo(-6 * s, -11.5 * s, -16.5 * s, -6.2 * s);
    ctx.quadraticCurveTo(-11.5 * s, 1.8 * s, 4.5 * s, -1.2 * s);
    ctx.closePath();
    ctx.fill();

    // Sunlit leading-edge rim highlight
    ctx.strokeStyle = 'rgba(255, 248, 224, 0.55)';
    ctx.lineWidth = 1.1 * s;
    ctx.beginPath();
    ctx.moveTo(3.5 * s, -1.5 * s);
    ctx.quadraticCurveTo(-5 * s, -10.8 * s, -15.5 * s, -6 * s);
    ctx.stroke();

    ctx.restore();
    ctx.restore();
  }

  private drawFrontSea(ctx: CanvasRenderingContext2D, pal: SkyPalette): void {
    const s = this.scale;
    const seaH = this.h - this.seaY + 34;

    // 1. Rippling sliced water reflections of the weathered travertine columns (soft feathered clip)
    ctx.save();
    ctx.beginPath();
    ctx.rect(-20, this.seaY - 12 * s, this.w + 40, seaH + 12 * s);
    ctx.clip();

    const sliceH = 3.2 * s;
    for (const obs of this.obstacles) {
      if (obs.x + obs.width < -40 || obs.x > this.w + 40) continue;
      const maxRefl = Math.min(seaH, 72 * s);
      for (let ry = 2 * s; ry < maxRefl; ry += sliceH) {
        const depthT = ry / maxRefl;
        const wobble =
          Math.sin(ry * 0.25 + this.elapsed * 3.9 + obs.id) * (2.4 + depthT * 8.5) * s +
          Math.cos(ry * 0.12 - this.elapsed * 2.2) * 2.2 * s;
        const alpha = (1 - depthT) * 0.18;
        ctx.fillStyle = rgbCss(pal.stoneLit, alpha);
        ctx.fillRect(obs.x + wobble, this.seaY + ry, obs.width * 0.65, sliceH * 0.85);
        ctx.fillStyle = rgbCss(pal.stoneMortar, alpha * 0.85);
        ctx.fillRect(obs.x + obs.width * 0.65 + wobble, this.seaY + ry, obs.width * 0.35, sliceH * 0.85);
      }
    }

    // 2. Subtle translucent undulating wave pass sampled from the EXACT SAME Classic/Breeze photo ocean!
    const bAlpha = clamp(this.modeBlend, 0, 1);
    const hasFrontPhoto = Boolean(this.classicSkyStrip || this.breezeSkyStrip || this.isImgReady(this.classicSkyImg) || this.isImgReady(this.breezeSkyImg));
    if (hasFrontPhoto) {
      const waveMult = this.mode === 'breeze' ? 0.72 : 1.08;
      const frontSlices = this.w < 768 ? 5 : 8;
      this.drawUnifiedOceanComposite(ctx, bAlpha, 0.34, 11.5 * s * waveMult, frontSlices, 2.3, 0.56);

      // Gentle time-of-day harmony tint on foreground wave sheen
      const tod = this.getTimeOfDayWeights();
      if (tod.sunset > 0.02) {
        ctx.fillStyle = `rgba(255, 148, 86, ${(tod.sunset * 0.14).toFixed(3)})`;
        ctx.fillRect(-20, this.seaY - 2, this.w + 40, seaH + 12);
      } else if (tod.night > 0.02) {
        ctx.fillStyle = `rgba(10, 22, 52, ${(tod.night * 0.28).toFixed(3)})`;
        ctx.fillRect(-20, this.seaY - 2, this.w + 40, seaH + 12);
      }

      // Subtle subsurface translucency surging beneath rolling foreground swells
      ctx.globalCompositeOperation = 'screen';
      const glowCount = this.w < 768 ? 2 : 4;
      for (let i = 0; i < glowCount; i++) {
        const swellY = this.seaY + (18 + i * 24) * s;
        if (swellY > this.h + 12) break;
        const span = this.w + 300 * s;
        const sx =
          ((i * 290 * s - this.worldScroll * (0.58 + i * 0.16) - this.elapsed * (32 + i * 16)) % span + span) % span -
          150 * s;
        const crestGlow = ctx.createRadialGradient(sx, swellY, 4 * s, sx, swellY, 120 * s);
        crestGlow.addColorStop(0, rgbCss(pal.seaHighlight, tod.night > 0.4 ? 0.08 : 0.14));
        crestGlow.addColorStop(1, rgbCss(pal.seaHighlight, 0));
        ctx.fillStyle = crestGlow;
        ctx.beginPath();
        ctx.ellipse(sx, swellY, 125 * s, 14 * s, -0.02, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    } else {
      const waveMult = this.mode === 'breeze' ? 0.88 : 1.15;
      this.drawOceanSwell(ctx, this.seaY + 6 * s, 5.2 * s * waveMult, 0.018, 1.05, pal, 0.34, 0.58);
      this.drawOceanSwell(ctx, this.seaY + 24 * s, 8.6 * s * waveMult, 0.012, 1.55, pal, 0.62, 0.76);
    }

    // 3. Soft lacy whitewater foam wisps & delicate coastal mist hovering along wave line
    const foamCount = this.w < 768 ? 8 : 13;
    for (let i = 0; i < foamCount; i++) {
      const layerT = (i % 3) / 2;
      const baseSpeed = 0.52 + layerT * 0.72;
      const span = this.w + 220 * s;
      const fx =
        ((i * 195 * s - this.worldScroll * baseSpeed - this.elapsed * (22 + layerT * 28)) % span + span) % span -
        110 * s;
      const fy =
        this.seaY + (12 + i * 7.2) * s + Math.sin(fx * 0.018 + this.elapsed * 2.2 + i) * (4 + layerT * 3.5) * s;
      if (fy > this.h - 2) continue;
      const wLen = (32 + (i % 4) * 20 + layerT * 28) * s;
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 2.4 + i * 1.9);

      const foamMist = ctx.createRadialGradient(fx, fy, 1, fx, fy, wLen * 0.55);
      foamMist.addColorStop(0, rgbCss(pal.foam, (0.24 + layerT * 0.22) * (0.6 + 0.4 * pulse)));
      foamMist.addColorStop(1, rgbCss(pal.foam, 0));
      ctx.fillStyle = foamMist;
      ctx.beginPath();
      ctx.ellipse(fx, fy, wLen * 0.55, (1.8 + layerT * 1.8) * s, -0.02, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Subtle atmospheric sea-spray sheen right along the breaking waterline
    const sprayGrad = ctx.createLinearGradient(0, this.seaY - 14 * s, 0, this.seaY + 24 * s);
    sprayGrad.addColorStop(0, rgbCss(pal.foam, 0));
    sprayGrad.addColorStop(0.55, rgbCss(pal.foam, 0.075));
    sprayGrad.addColorStop(1, rgbCss(pal.foam, 0));
    ctx.fillStyle = sprayGrad;
    ctx.fillRect(-16, this.seaY - 14 * s, this.w + 32, 38 * s);
  }

  private drawBreakingWaveRow(
    ctx: CanvasRenderingContext2D,
    baseY: number,
    spacing: number,
    maxHeight: number,
    speedFactor: number,
    depth: number,
    pal: SkyPalette,
    foamAlpha: number
  ): void {
    const s = this.scale;
    const scroll = this.worldScroll * (0.36 + speedFactor * 0.34) + this.elapsed * (34 + speedFactor * 42);
    const startIdx = Math.floor(scroll / spacing) - 1;
    const endIdx = Math.ceil((scroll + this.w + spacing) / spacing) + 1;

    ctx.save();
    for (let i = startIdx; i < endIdx; i++) {
      const jitter = Math.sin(i * 4.71) * spacing * 0.16;
      const wx = i * spacing - scroll + jitter;
      if (wx < -120 * s || wx > this.w + 120 * s) continue;

      // Smooth breathing surge lifecycle so waves rise, curl forward, break, and subside
      const surge = 0.55 + 0.45 * Math.sin(this.elapsed * 1.65 + i * 2.13);
      const waveH = maxHeight * (0.62 + surge * 0.52);
      const waveW = (46 + surge * 38) * s;
      const curlTopY = baseY - waveH;

      // 1. Translucent backlit turquoise leaning wave body (curling left into the flight wind!)
      const curlGrad = ctx.createLinearGradient(wx, curlTopY, wx, baseY + 14 * s);
      curlGrad.addColorStop(0, rgbCss(pal.seaHighlight, 0.72 * (0.7 + depth * 0.3)));
      curlGrad.addColorStop(0.45, rgbCss(pal.seaMid, 0.85 * (0.68 + depth * 0.32)));
      curlGrad.addColorStop(1, rgbCss(pal.seaDeep, 0.92));

      ctx.fillStyle = curlGrad;
      ctx.beginPath();
      ctx.moveTo(wx - waveW * 0.62, baseY + 10 * s);
      // Steep concave curling front barrel face
      ctx.bezierCurveTo(
        wx - waveW * 0.12,
        baseY - waveH * 0.12,
        wx - waveW * 0.24,
        curlTopY + waveH * 0.16,
        wx - waveW * 0.14,
        curlTopY
      );
      // Rounded leaning crest tumbling back into broad slope
      ctx.bezierCurveTo(
        wx + waveW * 0.22,
        curlTopY - waveH * 0.12,
        wx + waveW * 0.58,
        baseY - waveH * 0.36,
        wx + waveW * 0.88,
        baseY + 10 * s
      );
      ctx.closePath();
      ctx.fill();

      // 2. Luminous sunlit sea-glass inner curl highlight (gives genuine translucent water feel!)
      ctx.fillStyle = rgbCss(pal.sunCore, 0.18 * surge);
      ctx.beginPath();
      ctx.ellipse(wx - waveW * 0.02, curlTopY + waveH * 0.28, waveW * 0.2, waveH * 0.18, -0.35, 0, Math.PI * 2);
      ctx.fill();

      // 3. Tumbling frothy white crest lip rolling off the wave peak
      const lipX = wx - waveW * 0.13;
      const lipY = curlTopY + 1.5 * s;
      ctx.fillStyle = rgbCss(pal.foam, Math.min(0.94, foamAlpha * (0.72 + surge * 0.35)));
      ctx.beginPath();
      ctx.ellipse(lipX, lipY, (11 + surge * 10) * s, (3.2 + surge * 2.2) * s, -0.28, 0, Math.PI * 2);
      ctx.ellipse(lipX - 10 * s, lipY + 3.2 * s, (7 + surge * 6) * s, (2.4 + surge * 1.4) * s, -0.45, 0, Math.PI * 2);
      ctx.ellipse(lipX + 12 * s, lipY + 1.2 * s, (8 + surge * 5) * s, (2.2 + surge * 1.1) * s, -0.1, 0, Math.PI * 2);
      ctx.fill();

      // 4. Crisp airborne sea-spray droplets kicked off the breaking crest
      for (let d = 0; d < 5; d++) {
        const dtPhase = (this.elapsed * 2.4 + i * 1.7 + d * 0.85) % 1;
        const dx = lipX + (d * 5.5 - 12) * s + dtPhase * 18 * s;
        const dy = lipY - Math.sin(dtPhase * Math.PI) * (7 + (d % 3) * 5) * s * surge;
        const dr = (1.1 + (1 - dtPhase) * 1.8) * s;
        ctx.fillStyle = rgbCss(pal.foam, (1 - dtPhase) * 0.78 * surge);
        ctx.beginPath();
        ctx.arc(dx, dy, dr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private sampleSwellY(x: number, baseY: number, amp: number, freq: number, phase: number): number {
    // Trochoidal ocean wave profile: sharper sunlit peaks, broad smooth troughs
    const w1 = (1 + Math.sin(x * freq + phase)) * 0.5;
    const w2 = (1 + Math.cos(x * freq * 1.75 - phase * 0.72)) * 0.5;
    const w3 = Math.sin(x * freq * 0.52 + phase * 0.45);
    const peaked = Math.pow(w1, 1.7) * 0.72 + Math.pow(w2, 1.55) * 0.28;
    return baseY - (peaked - 0.34) * amp * 2 + w3 * (amp * 0.24);
  }

  private drawOceanSwell(
    ctx: CanvasRenderingContext2D,
    baseY: number,
    amp: number,
    freq: number,
    speedFactor: number,
    pal: SkyPalette,
    depth: number,
    foamStrength: number
  ): void {
    const s = this.scale;
    const phase = this.worldScroll * speedFactor * 0.0085 + this.elapsed * speedFactor * 0.84;
    const step = 14;

    const pts: { x: number; y: number }[] = [];
    for (let x = -24; x <= this.w + step + 24; x += step) {
      pts.push({ x, y: this.sampleSwellY(x, baseY, amp, freq, phase) });
    }

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-24, this.h + 36);
    for (const p of pts) ctx.lineTo(p.x, p.y);
    ctx.lineTo(this.w + 48, this.h + 36);
    ctx.closePath();

    // Realistic depth-layered water body gradient (subsurface backlit crest -> deep oceanic blue)
    const bodyGrad = ctx.createLinearGradient(0, baseY - amp * 1.4, 0, Math.min(this.h + 24, baseY + 62 * s));
    const crestAlpha = 0.48 + depth * 0.5;
    bodyGrad.addColorStop(0, rgbCss(pal.seaHighlight, crestAlpha * 0.92));
    bodyGrad.addColorStop(0.22, rgbCss(pal.seaMid, Math.min(1, crestAlpha + 0.14)));
    bodyGrad.addColorStop(0.7, rgbCss(pal.seaDeep, Math.min(1, 0.74 + depth * 0.26)));
    bodyGrad.addColorStop(1, 'rgba(6, 18, 30, 0.97)');
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // Translucent sunlit subsurface-scattering glow just underneath peaked crests
    ctx.strokeStyle = rgbCss(pal.seaHighlight, 0.3 * (1 - depth * 0.18));
    ctx.lineWidth = (5 + depth * 3.8) * s;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const gy = p.y + (2.5 + depth * 1.5) * s;
      if (idx === 0) ctx.moveTo(p.x, gy);
      else ctx.lineTo(p.x, gy);
    });
    ctx.stroke();

    // Broken lacy sea-foam ribbons clinging naturally to the highest wave peaks
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i];
      const crestRatio = clamp((baseY - p.y + amp * 0.18) / (amp * 1.1), 0, 1);
      if (crestRatio < 0.2) continue;

      const foamAlpha = (crestRatio - 0.16) * foamStrength;
      ctx.strokeStyle = rgbCss(pal.foam, Math.min(0.92, foamAlpha));
      ctx.lineWidth = (1.1 + crestRatio * 2.8) * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[i - 1].x, pts[i - 1].y + 0.4 * s);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();

      // Frothy trailing whitecap lace right behind crest peaks
      if (crestRatio > 0.52 && i % 2 === 0) {
        ctx.fillStyle = rgbCss(pal.foam, Math.min(0.76, foamAlpha * 0.85));
        ctx.beginPath();
        ctx.ellipse(p.x - 5 * s, p.y + 3.6 * s, 6.8 * crestRatio * s, 1.8 * s, -0.06, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      const t = clamp(p.life / p.maxLife, 0, 1);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = t;
      if (p.kind === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.6 * this.scale * t;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size, p.size * 0.28, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.kind === 'confetti') {
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size, -p.size * 0.5, p.size * 2, p.size);
      } else if (p.kind === 'glint') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(0, -p.size * 1.4);
        ctx.lineTo(p.size * 0.5, 0);
        ctx.lineTo(0, p.size * 1.4);
        ctx.lineTo(-p.size * 0.5, 0);
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === 'puff') {
        const r = p.size * (1.55 - t * 0.45);
        const pg = ctx.createRadialGradient(0, 0, r * 0.08, 0, 0, r);
        pg.addColorStop(0, p.color);
        pg.addColorStop(1, 'rgba(255, 252, 244, 0)');
        ctx.globalAlpha = t * 0.55;
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawFeathers(ctx: CanvasRenderingContext2D): void {
    for (const f of this.feathers) {
      const t = clamp(f.life / f.maxLife, 0, 1);
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.rot);
      ctx.globalAlpha = Math.min(1, t * 1.5);
      // Tapered curved natural plume silhouette
      const fg = ctx.createLinearGradient(-f.length, 0, f.length, 0);
      fg.addColorStop(0, f.color);
      fg.addColorStop(0.7, f.tipColor);
      fg.addColorStop(1, f.tipColor);
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(-f.length, 0);
      ctx.quadraticCurveTo(-f.length * 0.1, -f.length * 0.42, f.length, -f.length * 0.05);
      ctx.quadraticCurveTo(-f.length * 0.05, f.length * 0.34, -f.length, 0);
      ctx.closePath();
      ctx.fill();
      // Delicate central rachis shaft
      ctx.strokeStyle = 'rgba(255, 250, 240, 0.5)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(-f.length * 0.95, 0);
      ctx.quadraticCurveTo(0, -f.length * 0.08, f.length * 0.92, -f.length * 0.03);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawCallouts(ctx: CanvasRenderingContext2D): void {
    for (const c of this.callouts) {
      const t = clamp(c.life / c.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = Math.min(1, t * 1.5);
      ctx.font = `700 ${Math.round(22 * this.scale * c.scale)}px "Fraunces", Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // Crisp zero-cost offset drop shadow (avoids mobile software shadowBlur stalls)
      ctx.fillStyle = 'rgba(8, 20, 34, 0.52)';
      ctx.fillText(c.text, c.x + 1 * this.scale, c.y + 2 * this.scale);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, c.x, c.y);
      ctx.restore();
    }
  }
}
