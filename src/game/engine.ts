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

export class WindwardEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private onHudChange: (snapshot: HudSnapshot) => void;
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

  constructor(canvas: HTMLCanvasElement, onHudChange: (snapshot: HudSnapshot) => void) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context.');
    }
    this.ctx = ctx;
    this.onHudChange = onHudChange;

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

    this.audio = new SoundEngine(savedMuted);
    this.textures = createProceduralTextures(ctx);
    this.currentPalette = getPaletteAtProgress(0, this.mode);
    this.bird = this.createBirdState();

    this.resize();
    this.initScenery();
    this.seedInitialTitleObstacles();
    this.emitHud(true);

    this.bindEvents();
    this.lastTs = performance.now();
    this.loop(this.lastTs);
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
      // Immediately reset sky cycle start so the new mode's signature horizon shines clearly
      this.titleCycleStart = this.elapsed;
      this.skyProgress = 0;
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
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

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
    this.targetSkyProgress = 0;
    this.skyProgress = 0;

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

    // Smooth atmospheric time-of-day cycling distinct per mode
    if (this.phase === 'TITLE') {
      this.targetSkyProgress = (this.elapsed - this.titleCycleStart) * 0.018;
      this.skyProgress += (this.targetSkyProgress - this.skyProgress) * Math.min(1, dt * 1.4);
    } else {
      // Shift horizon every ~12 points through each mode's own 4-phase sky cycle
      this.targetSkyProgress = this.score / 12;
      this.skyProgress += (this.targetSkyProgress - this.skyProgress) * Math.min(1, dt * 0.55);
    }
    const desiredPalette = getPaletteAtProgress(this.skyProgress, this.mode);
    // Smooth live crossfade when switching Classic <-> Breeze on Title Screen
    this.currentPalette = blendPalettes(this.currentPalette, desiredPalette, Math.min(1, dt * 5.2));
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
    // Smooth wing animation: energetic power-stroke after flap, gentle rhythmic flutter while gliding
    const baseRate = this.phase === 'READY' ? 9.5 : this.phase === 'TITLE' ? 7.2 : b.vy < 0 ? 18 : 6.2;
    b.wingPhase += dt * (baseRate + b.wingFlapBoost * 10);
    b.wingFlapBoost = Math.max(0, b.wingFlapBoost - dt * 3.1);

    // Squash & stretch elastic spring return
    b.squashX += (1 - b.squashX) * Math.min(1, dt * 13);
    b.squashY += (1 - b.squashY) * Math.min(1, dt * 13);

    // Crest feather secondary lag
    b.crestLag += (clamp(-b.vy * 0.0022, -0.8, 1.0) - b.crestLag) * Math.min(1, dt * 9);

    // Shimmer fade
    if (b.shimmer > 0) {
      b.shimmer = Math.max(0, b.shimmer - dt * 0.9);
    }

    // Smooth spring-damped tilt matched to buoyant velocity
    if (this.phase !== 'DYING' && this.phase !== 'GAME_OVER') {
      const noseUp = clamp(b.vy / (390 * this.scale), -0.58, 0.85);
      b.targetAngle = noseUp > 0 ? noseUp * 0.78 : noseUp * 0.62;
      const turnRate = b.targetAngle < b.angle ? 14 : 6.8;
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
          b.blinkTimer = 0.11;
        }
      }
    }

    // Flowing tail ribbon trail points
    const tailX = b.x - Math.cos(b.angle) * 20 * this.scale;
    const tailY = b.y - Math.sin(b.angle) * 20 * this.scale;
    if (this.phase === 'TITLE' || this.phase === 'READY' || this.phase === 'PLAYING') {
      b.trailAccum += dt;
      if (b.trailAccum >= 0.018) {
        b.trailAccum = 0;
        b.trail.unshift({ x: tailX, y: tailY, life: 1 });
        if (b.trail.length > 22) b.trail.pop();
      }
    }
    for (let i = b.trail.length - 1; i >= 0; i--) {
      b.trail[i].x -= worldSpeed * dt;
      b.trail[i].life -= dt * 2.5;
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

    // Decaying camera shake
    if (this.shakeTime > 0) {
      const intensity = this.shakeTime / 0.34;
      const ox = (Math.random() * 2 - 1) * this.shakeMag * intensity;
      const oy = (Math.random() * 2 - 1) * this.shakeMag * intensity;
      ctx.translate(ox, oy);
    }

    // 1. Sky gradient + sun/moon + stars + rays
    this.drawSky(ctx, pal);

    // 2. High wispy clouds
    this.drawClouds(ctx, pal, 0);

    // 3. Distant wheeling gulls
    this.drawDistantBirds(ctx, pal);

    // 4. Far mountain silhouettes
    this.drawMountainRange(ctx, pal);

    // 5. Lower fluffy cumulus clouds
    this.drawClouds(ctx, pal, 1);

    // 6. Midground coastal islands, cliff village & lighthouse
    this.drawIslands(ctx, pal);

    // 7. Horizon sea sheen + passing sailboats
    this.drawBackSea(ctx, pal);
    this.drawSailboats(ctx, pal);

    // 8. Soft wind streaks for effortless speed feel
    this.drawWindStreaks(ctx, pal);

    // 9. Mediterranean aqueduct columns
    for (const obs of this.obstacles) {
      this.drawColumnPair(ctx, obs, pal);
    }

    // 10. Collectibles (Sun Coins)
    for (const coin of this.coins) {
      this.drawCoin(ctx, coin, pal);
    }

    // 11. Subtle bird shadow cast onto the water surface
    this.drawBirdWaterShadow(ctx);

    // 12. Flowing tail ribbon + articulated Kingfisher
    this.drawBirdTrail(ctx);
    this.drawKingfisher(ctx);

    // 13. Pooled particles, feathers & floating callouts
    this.drawParticles(ctx);
    this.drawFeathers(ctx);
    this.drawCallouts(ctx);

    // 14. Foreground glistening waves with column reflections
    this.drawFrontSea(ctx, pal);

    // 15. Subtle cold-press watercolor paper texture grain
    if (this.textures.paperPattern) {
      ctx.save();
      ctx.globalAlpha = 0.24;
      ctx.fillStyle = this.textures.paperPattern;
      ctx.fillRect(-20, -20, this.w + 40, this.h + 40);
      ctx.restore();
    }

    // 16. Brief crisp collision flash
    if (this.flashAlpha > 0) {
      ctx.fillStyle = `rgba(255, 250, 240, ${this.flashAlpha.toFixed(3)})`;
      ctx.fillRect(-20, -20, this.w + 40, this.h + 40);
    }

    ctx.restore();
  }

  private drawSky(ctx: CanvasRenderingContext2D, pal: SkyPalette): void {
    const grad = ctx.createLinearGradient(0, 0, 0, this.seaY);
    grad.addColorStop(0, rgbCss(pal.skyTop));
    grad.addColorStop(0.56, rgbCss(pal.skyMid));
    grad.addColorStop(1, rgbCss(pal.skyBottom));
    ctx.fillStyle = grad;
    ctx.fillRect(-24, -24, this.w + 48, this.seaY + 34);

    // Twinkling night/twilight stars
    if (pal.starAlpha > 0.02) {
      ctx.save();
      for (const s of this.stars) {
        const twinkle = 0.55 + 0.45 * Math.sin(this.elapsed * s.speed + s.phase);
        ctx.fillStyle = `rgba(255, 250, 236, ${(pal.starAlpha * twinkle).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(s.x * this.w, s.y * this.seaY, s.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Sun / Crescent Moon positioned gracefully in the upper-right sky
    const cx = this.w * 0.78;
    const cy = this.seaY * 0.27;
    const r = Math.min(this.w, this.h) * 0.055;

    // Soft atmospheric halo
    const halo = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * 4.2);
    halo.addColorStop(0, rgbCss(pal.sunHalo, 0.42));
    halo.addColorStop(0.45, rgbCss(pal.sunHalo, 0.14));
    halo.addColorStop(1, rgbCss(pal.sunHalo, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Subtle sunlit atmospheric shafts during daytime / golden hour
    if (pal.celestialAlpha > 0.2) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.elapsed * 0.015);
      ctx.fillStyle = rgbCss(pal.sunHalo, 0.055 * pal.celestialAlpha);
      for (let i = 0; i < 6; i++) {
        ctx.rotate(Math.PI / 3);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-r * 0.65, r * 9);
        ctx.lineTo(r * 0.65, r * 9);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    if (pal.celestialAlpha > 0.18) {
      ctx.fillStyle = rgbCss(pal.sunCore, Math.min(1, pal.celestialAlpha + 0.15));
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Crisp carved crescent moon at night
      ctx.save();
      ctx.fillStyle = rgbCss(pal.sunCore);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rgbCss(pal.skyTop);
      ctx.beginPath();
      ctx.arc(cx + r * 0.38, cy - r * 0.2, r * 0.78, 0, Math.PI * 2);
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
    ctx.strokeStyle = rgbCss(pal.mountainMid, 0.52);
    ctx.lineCap = 'round';
    for (const b of this.distantBirds) {
      const y = b.yRatio * this.seaY + Math.sin(b.phase * 0.3) * 6;
      const flap = Math.sin(b.phase) * 5.5 * b.scale * this.scale;
      const span = 8 * b.scale * this.scale;
      ctx.lineWidth = 1.6 * b.scale;
      ctx.beginPath();
      ctx.moveTo(b.x - span, y - flap);
      ctx.quadraticCurveTo(b.x - span * 0.4, y - flap * 0.8 - 2, b.x, y);
      ctx.quadraticCurveTo(b.x + span * 0.4, y - flap * 0.8 - 2, b.x + span, y - flap);
      ctx.stroke();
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

  private drawBackSea(ctx: CanvasRenderingContext2D, pal: SkyPalette): void {
    const s = this.scale;
    const seaH = this.h - this.seaY + 34;

    // 1. Multi-stop realistic ocean depth gradient (horizon sky reflection -> aquamarine -> deep sapphire)
    const grad = ctx.createLinearGradient(0, this.seaY - 6, 0, this.h + 28);
    grad.addColorStop(0, rgbCss(pal.skyBottom, 0.72));
    grad.addColorStop(0.08, rgbCss(pal.seaHighlight));
    grad.addColorStop(0.32, rgbCss(pal.seaMid));
    grad.addColorStop(0.75, rgbCss(pal.seaDeep));
    grad.addColorStop(1, 'rgba(6, 20, 34, 0.96)');
    ctx.fillStyle = grad;
    ctx.fillRect(-24, this.seaY - 6, this.w + 48, seaH);

    // 2. Soft horizon haze band seamlessly blending distant sky into water
    const hGlow = ctx.createLinearGradient(0, this.seaY - 4, 0, this.seaY + 26 * s);
    hGlow.addColorStop(0, rgbCss(pal.sunHalo, 0.34));
    hGlow.addColorStop(0.5, rgbCss(pal.seaHighlight, 0.22));
    hGlow.addColorStop(1, rgbCss(pal.seaMid, 0));
    ctx.fillStyle = hGlow;
    ctx.fillRect(-24, this.seaY - 4, this.w + 48, 30 * s);

    // 3. Perspective-scaled distant wave facet bands (troughs & lit slopes)
    ctx.save();
    for (let row = 0; row < 12; row++) {
      const p = row / 11;
      const depth = p * p; // perspective compression near horizon
      const ry = this.seaY + 3 * s + depth * (seaH * 0.56);
      const bandH = (1.1 + depth * 5.2) * s;
      const speed = 0.012 + depth * 0.045;
      const offset = (this.worldScroll * speed + this.elapsed * (10 + depth * 28)) % (160 * s);

      for (let x = -offset - 80 * s; x < this.w + 120 * s; x += (56 + depth * 72) * s) {
        const waveVal = Math.sin(x * (0.04 - depth * 0.022) + row * 1.9 + this.elapsed * 1.5);
        const wLen = (24 + depth * 64 + waveVal * 10) * s;
        if (waveVal > 0.15) {
          // Sunlit back-slope sheen
          ctx.fillStyle = rgbCss(pal.seaHighlight, 0.12 + (1 - p) * 0.08);
          ctx.beginPath();
          ctx.ellipse(x, ry, wLen * 0.5, bandH * 0.42, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (waveVal < -0.25) {
          // Darker cool trough shadow
          ctx.fillStyle = `rgba(6, 22, 38, ${(0.1 + depth * 0.14).toFixed(3)})`;
          ctx.beginPath();
          ctx.ellipse(x, ry + bandH * 0.35, wLen * 0.55, bandH * 0.45, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();

    // 4. Authentic shimmering sun/moon glitter path fanning out in perspective
    const sunX = this.w * 0.78;
    ctx.save();
    for (let i = 0; i < 38; i++) {
      const t = i / 37;
      const depth = t * t;
      const y = this.seaY + 2 * s + depth * Math.min(seaH * 0.85, 118 * s);
      if (y > this.h) break;
      const fanWidth = (28 + depth * 220) * s;
      const wavePhase = this.elapsed * (2.6 + (i % 5) * 0.6) + i * 2.37;
      const sx = sunX + Math.sin(i * 4.13 + this.elapsed * 0.7) * fanWidth * 0.48;
      const shimmer = 0.5 + 0.5 * Math.sin(wavePhase);
      if (shimmer < 0.22) continue;

      const glintW = (8 + depth * 42) * shimmer * s;
      const glintH = (1.1 + depth * 2.4) * s;
      const alpha = (0.12 + shimmer * 0.58) * (1 - t * 0.55);

      ctx.fillStyle = rgbCss(pal.sunCore, alpha);
      ctx.beginPath();
      ctx.ellipse(sx, y, glintW * 0.5, glintH * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Tiny crisp diamond glint on brightest ripples
      if (shimmer > 0.86 && i % 2 === 0) {
        ctx.fillStyle = `rgba(255, 255, 248, ${(alpha * 0.9).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, y, 1.3 * s + depth * 1.1 * s, 0, Math.PI * 2);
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
    const capH = 22 * s;
    const capOverhang = 8 * s;

    ctx.save();

    // 1. Main limestone shaft gradient (sunlit left → shaded right)
    const shaftGrad = ctx.createLinearGradient(x, 0, x + w, 0);
    shaftGrad.addColorStop(0, rgbCss(pal.stoneLit));
    shaftGrad.addColorStop(0.62, rgbCss(pal.stoneLit));
    shaftGrad.addColorStop(0.84, rgbCss(pal.stoneShade));
    shaftGrad.addColorStop(1, rgbCss(pal.stoneMortar));
    ctx.fillStyle = shaftGrad;
    ctx.fillRect(x, y, w, h);

    // Subtle limestone grain overlay
    if (this.textures.stoneSpeckPattern) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.fillStyle = this.textures.stoneSpeckPattern;
      ctx.fillRect(x, y, w, h);
      ctx.restore();
    }

    // Sunlit crisp left specular highlight edge
    ctx.fillStyle = 'rgba(255, 251, 240, 0.28)';
    ctx.fillRect(x + 2 * s, y, 4 * s, h);

    // Carved ashlar stone masonry courses
    const courseH = 30 * s;
    ctx.strokeStyle = rgbCss(pal.stoneMortar, 0.34);
    ctx.lineWidth = 1.2 * s;
    const startCourse = Math.floor(y / courseH) * courseH;
    for (let cy = startCourse; cy < y + h; cy += courseH) {
      if (cy <= y + 4 || cy >= y + h - 4) continue;
      ctx.beginPath();
      ctx.moveTo(x, cy);
      ctx.lineTo(x + w, cy);
      ctx.stroke();

      // Alternating vertical mortar joint
      const rowIdx = Math.round(cy / courseH);
      const jx = x + (rowIdx % 2 === 0 ? w * 0.34 : w * 0.66);
      ctx.beginPath();
      ctx.moveTo(jx, cy);
      ctx.lineTo(jx, Math.min(cy + courseH, y + h));
      ctx.stroke();
    }

    // Soft cast shadow immediately behind the capital lip
    const capY = isTop ? y + h - capH : y;
    const shadowGrad = isTop
      ? ctx.createLinearGradient(0, capY - 12 * s, 0, capY)
      : ctx.createLinearGradient(0, capY + capH, 0, capY + capH + 12 * s);
    if (isTop) {
      shadowGrad.addColorStop(0, 'rgba(30, 22, 16, 0)');
      shadowGrad.addColorStop(1, 'rgba(30, 22, 16, 0.24)');
      ctx.fillStyle = shadowGrad;
      ctx.fillRect(x, capY - 12 * s, w, 12 * s);
    } else {
      shadowGrad.addColorStop(0, 'rgba(30, 22, 16, 0.24)');
      shadowGrad.addColorStop(1, 'rgba(30, 22, 16, 0)');
      ctx.fillStyle = shadowGrad;
      ctx.fillRect(x, capY + capH, w, 12 * s);
    }

    // Subtle crisp outline on shaft for effortless silhouette separation against clouds
    ctx.strokeStyle = rgbCss(pal.stoneMortar, 0.45);
    ctx.lineWidth = 1.4 * s;
    ctx.strokeRect(x, y, w, h);

    // 2. Terracotta cornice capital
    const cx = x - capOverhang;
    const cw = w + capOverhang * 2;
    const capGrad = ctx.createLinearGradient(cx, 0, cx + cw, 0);
    capGrad.addColorStop(0, rgbCss(pal.capLit));
    capGrad.addColorStop(0.65, rgbCss(pal.capLit));
    capGrad.addColorStop(1, rgbCss(pal.capShade));
    ctx.fillStyle = capGrad;
    ctx.beginPath();
    ctx.roundRect(cx, capY, cw, capH, 4 * s);
    ctx.fill();

    // Sunlit bevel & weathered brass trim line across the cornice
    ctx.fillStyle = 'rgba(255, 240, 220, 0.26)';
    ctx.fillRect(cx + 3 * s, capY + 2 * s, cw - 6 * s, 3 * s);
    ctx.fillStyle = rgbCss(pal.brass, 0.72);
    const trimY = isTop ? capY + capH - 5 * s : capY + 2.5 * s;
    ctx.fillRect(cx + 2 * s, trimY, cw - 4 * s, 2.5 * s);

    // Decorative dentil notches
    ctx.fillStyle = rgbCss(pal.capShade, 0.48);
    const dY = isTop ? capY + 5 * s : capY + capH - 9 * s;
    for (let dx = cx + 8 * s; dx < cx + cw - 10 * s; dx += 11 * s) {
      ctx.fillRect(dx, dY, 5 * s, 4 * s);
    }

    ctx.strokeStyle = rgbCss(pal.capShade, 0.65);
    ctx.lineWidth = 1.3 * s;
    ctx.beginPath();
    ctx.roundRect(cx, capY, cw, capH, 4 * s);
    ctx.stroke();

    // 3. Softly swaying hanging ivy vines
    const strands = isTop ? obs.ivyTop : obs.ivyBottom;
    const anchorY = isTop ? capY : capY + capH;
    const dir = isTop ? -1 : 1;
    for (const st of strands) {
      if (st.length > h * 0.78) continue;
      const sway = Math.sin(this.elapsed * 2.1 + st.phase) * 5 * s;
      const sx = x + st.offsetX;
      ctx.strokeStyle = rgbCss(pal.ivy, 0.86);
      ctx.lineWidth = 1.8 * s;
      ctx.beginPath();
      ctx.moveTo(sx, anchorY);
      ctx.quadraticCurveTo(sx + sway, anchorY + dir * st.length * 0.5, sx + sway * 1.4, anchorY + dir * st.length);
      ctx.stroke();

      ctx.fillStyle = rgbCss(pal.ivy);
      for (let i = 1; i <= st.leaves; i++) {
        const lt = i / st.leaves;
        const lx = sx + sway * lt * 1.25;
        const ly = anchorY + dir * st.length * lt;
        const side = i % 2 === 0 ? 1 : -1;
        ctx.beginPath();
        ctx.ellipse(lx + side * 4 * s, ly, 4.2 * s, 2.4 * s, side * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawCoin(ctx: CanvasRenderingContext2D, coin: Coin, pal: SkyPalette): void {
    const s = this.scale;
    const scalePop = coin.collected ? 1 + coin.collectAnim * 0.9 : 1;
    const alpha = coin.collected ? Math.max(0, 1 - coin.collectAnim) : 1;
    const spin = 0.42 + Math.abs(Math.cos(this.elapsed * 2.8 + coin.bobPhase)) * 0.58;

    ctx.save();
    ctx.translate(coin.x, coin.y);
    ctx.globalAlpha = alpha;

    // Warm sunlit halo
    const halo = ctx.createRadialGradient(0, 0, 2, 0, 0, coin.radius * 2.1);
    halo.addColorStop(0, 'rgba(255, 224, 128, 0.48)');
    halo.addColorStop(1, 'rgba(255, 224, 128, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, coin.radius * 2.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.scale(spin * scalePop, scalePop);

    // Outer engraved brass disc
    ctx.fillStyle = '#E6B445';
    ctx.beginPath();
    ctx.arc(0, 0, coin.radius, 0, Math.PI * 2);
    ctx.fill();

    // Inner bright gold face
    ctx.fillStyle = '#FFE48E';
    ctx.beginPath();
    ctx.arc(0, 0, coin.radius * 0.72, 0, Math.PI * 2);
    ctx.fill();

    // Sunburst diamond emblem
    ctx.fillStyle = '#B87C1A';
    ctx.beginPath();
    ctx.moveTo(0, -coin.radius * 0.44);
    ctx.lineTo(coin.radius * 0.3, 0);
    ctx.lineTo(0, coin.radius * 0.44);
    ctx.lineTo(-coin.radius * 0.3, 0);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = rgbCss(pal.stoneMortar, 0.55);
    ctx.lineWidth = 1.4 * s;
    ctx.beginPath();
    ctx.arc(0, 0, coin.radius, 0, Math.PI * 2);
    ctx.stroke();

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
    ctx.lineJoin = 'round';
    for (let i = 0; i < trail.length - 1; i++) {
      const p0 = trail[i];
      const p1 = trail[i + 1];
      const ratio = 1 - i / trail.length;
      const alpha = ratio * Math.min(p0.life, 1) * (isGolden ? 0.62 : 0.36);
      ctx.strokeStyle = isGolden
        ? `rgba(255, 224, 130, ${alpha.toFixed(3)})`
        : `rgba(255, 251, 240, ${alpha.toFixed(3)})`;
      ctx.lineWidth = (2 + ratio * 6.5) * this.scale;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawKingfisher(ctx: CanvasRenderingContext2D): void {
    const b = this.bird;
    const s = this.scale * 1.1;

    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.angle);
    ctx.scale(b.squashX, b.squashY);

    // Optional soft golden coin shimmer glow
    if (b.shimmer > 0.04) {
      const glow = ctx.createRadialGradient(0, 0, 6 * s, 0, 0, 34 * s);
      glow.addColorStop(0, `rgba(255, 224, 128, ${(b.shimmer * 0.45).toFixed(3)})`);
      glow.addColorStop(1, 'rgba(255, 224, 128, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 34 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    const wingLift = Math.sin(b.wingPhase);
    const wingAngle = -0.35 + wingLift * (0.72 + b.wingFlapBoost * 0.55);

    // 1. Far wing silhouette (adds subtle 3D depth)
    ctx.save();
    ctx.translate(2 * s, -4 * s);
    ctx.rotate(wingAngle * 0.85 - 0.15);
    ctx.fillStyle = '#0F4566';
    ctx.beginPath();
    ctx.moveTo(-2 * s, 0);
    ctx.quadraticCurveTo(-11 * s, -15 * s, -22 * s, -9 * s);
    ctx.quadraticCurveTo(-13 * s, -1 * s, -2 * s, 3 * s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 2. Twin tapered tail feathers
    const tailFan = 0.06 + Math.max(0, -b.vy / (450 * this.scale)) * 0.12;
    ctx.save();
    ctx.translate(-14 * s, 2 * s);
    ctx.rotate(-tailFan);
    ctx.fillStyle = '#0F4566';
    ctx.beginPath();
    ctx.moveTo(0, -2 * s);
    ctx.lineTo(-14 * s, -4 * s);
    ctx.lineTo(-11 * s, 2.5 * s);
    ctx.lineTo(0, 3 * s);
    ctx.closePath();
    ctx.fill();
    ctx.rotate(tailFan * 1.9);
    ctx.fillStyle = '#1D6B99';
    ctx.beginPath();
    ctx.moveTo(0, -1 * s);
    ctx.lineTo(-16 * s, 2.5 * s);
    ctx.lineTo(-10 * s, 5.5 * s);
    ctx.lineTo(0, 3.5 * s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 3. Sculpted teardrop body (rich warm apricot breast + cobalt back)
    ctx.fillStyle = '#E87F3A';
    ctx.beginPath();
    ctx.ellipse(0, 1.5 * s, 16.5 * s, 12.2 * s, -0.05, 0, Math.PI * 2);
    ctx.fill();

    // Soft cream throat & belly highlight
    ctx.fillStyle = '#FDF4E3';
    ctx.beginPath();
    ctx.ellipse(4 * s, 6.2 * s, 10.5 * s, 5.8 * s, 0.08, 0, Math.PI * 2);
    ctx.fill();

    // Vivid cobalt-cerulean kingfisher mantle & head crown
    ctx.fillStyle = '#1E70A0';
    ctx.beginPath();
    ctx.moveTo(-16 * s, 1.5 * s);
    ctx.bezierCurveTo(-13 * s, -12 * s, 8 * s, -14.5 * s, 15.5 * s, -3 * s);
    ctx.bezierCurveTo(6 * s, -1.5 * s, -4 * s, 1.5 * s, -16 * s, 1.5 * s);
    ctx.closePath();
    ctx.fill();

    // Turquoise iridescent upper wing stripe
    ctx.fillStyle = '#36B0C9';
    ctx.beginPath();
    ctx.moveTo(-12 * s, -2.5 * s);
    ctx.quadraticCurveTo(0, -9.8 * s, 11 * s, -4.5 * s);
    ctx.quadraticCurveTo(1 * s, -3 * s, -12 * s, -2.5 * s);
    ctx.closePath();
    ctx.fill();

    // Sunlit top rim highlight
    ctx.strokeStyle = 'rgba(255, 250, 232, 0.55)';
    ctx.lineWidth = 1.6 * s;
    ctx.beginPath();
    ctx.arc(3 * s, -1 * s, 11 * s, -Math.PI * 0.78, -Math.PI * 0.18);
    ctx.stroke();

    // Expressive crown crest feathers (secondary vertical lag!)
    ctx.save();
    ctx.translate(4 * s, -10.5 * s);
    ctx.rotate(-0.22 + b.crestLag * 0.24);
    ctx.fillStyle = '#1B618C';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-9 * s, -5 * s);
    ctx.lineTo(-5 * s, 1 * s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Cheek apricot patch
    ctx.fillStyle = '#F0944D';
    ctx.beginPath();
    ctx.ellipse(9 * s, 1.5 * s, 4.2 * s, 2.8 * s, 0.1, 0, Math.PI * 2);
    ctx.fill();

    // Crisp outer contour for unmistakable figure-ground pop
    ctx.strokeStyle = '#122E44';
    ctx.lineWidth = 1.6 * s;
    ctx.beginPath();
    ctx.ellipse(0, 1.5 * s, 16.5 * s, 12.2 * s, -0.05, 0, Math.PI * 2);
    ctx.stroke();

    // 4. Sculpted Kingfisher beak (coral-amber with dark rim & glint)
    ctx.fillStyle = '#D95E38';
    ctx.beginPath();
    ctx.moveTo(14.5 * s, -4 * s);
    ctx.lineTo(27.5 * s, -1 * s);
    ctx.lineTo(14.5 * s, 2.5 * s);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#F38B5A';
    ctx.beginPath();
    ctx.moveTo(14.5 * s, -4 * s);
    ctx.lineTo(27.5 * s, -1 * s);
    ctx.lineTo(14.5 * s, -0.8 * s);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#4A2418';
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath();
    ctx.moveTo(14.5 * s, -4 * s);
    ctx.lineTo(27.5 * s, -1 * s);
    ctx.lineTo(14.5 * s, 2.5 * s);
    ctx.closePath();
    ctx.stroke();

    // 5. Expressive eye (blinks gently / stunned × on collision)
    const ex = 10 * s;
    const ey = -4 * s;
    if (b.stunned) {
      ctx.strokeStyle = '#0F2233';
      ctx.lineWidth = 1.9 * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - 2.6 * s, ey - 2.6 * s);
      ctx.lineTo(ex + 2.6 * s, ey + 2.6 * s);
      ctx.moveTo(ex + 2.6 * s, ey - 2.6 * s);
      ctx.lineTo(ex - 2.6 * s, ey + 2.6 * s);
      ctx.stroke();
    } else if (b.blinking) {
      ctx.strokeStyle = '#0F2233';
      ctx.lineWidth = 1.8 * s;
      ctx.beginPath();
      ctx.moveTo(ex - 2.8 * s, ey);
      ctx.lineTo(ex + 2.8 * s, ey + 0.4 * s);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#FFFDF7';
      ctx.beginPath();
      ctx.arc(ex, ey, 3.6 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0D2131';
      ctx.beginPath();
      ctx.arc(ex + 0.8 * s, ey, 2.1 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(ex + 1.4 * s, ey - 1 * s, 0.9 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6. Articulated foreground wing (multi-feather curve)
    ctx.save();
    ctx.translate(-1 * s, -0.5 * s);
    ctx.rotate(wingAngle);
    ctx.fillStyle = '#15547A';
    ctx.beginPath();
    ctx.moveTo(4 * s, -1 * s);
    ctx.quadraticCurveTo(-8 * s, -17 * s, -22 * s, -10 * s);
    ctx.quadraticCurveTo(-18 * s, -2 * s, -11 * s, 3 * s);
    ctx.quadraticCurveTo(-2 * s, 5 * s, 4 * s, -1 * s);
    ctx.closePath();
    ctx.fill();

    // Iridescent turquoise wing covert highlight
    ctx.fillStyle = '#3EC1D3';
    ctx.beginPath();
    ctx.moveTo(3 * s, -1 * s);
    ctx.quadraticCurveTo(-6 * s, -11 * s, -16 * s, -6 * s);
    ctx.quadraticCurveTo(-10 * s, -1 * s, 3 * s, -1 * s);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#102A3E';
    ctx.lineWidth = 1.4 * s;
    ctx.beginPath();
    ctx.moveTo(4 * s, -1 * s);
    ctx.quadraticCurveTo(-8 * s, -17 * s, -22 * s, -10 * s);
    ctx.quadraticCurveTo(-18 * s, -2 * s, -11 * s, 3 * s);
    ctx.quadraticCurveTo(-2 * s, 5 * s, 4 * s, -1 * s);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  private drawFrontSea(ctx: CanvasRenderingContext2D, pal: SkyPalette): void {
    const s = this.scale;
    const seaH = this.h - this.seaY + 30;

    // 1. Rippling sliced reflections of aqueduct columns across the water surface
    ctx.save();
    ctx.beginPath();
    ctx.rect(-20, this.seaY, this.w + 40, seaH);
    ctx.clip();

    const sliceH = 3.5 * s;
    for (const obs of this.obstacles) {
      if (obs.x + obs.width < -40 || obs.x > this.w + 40) continue;
      const maxRefl = Math.min(seaH, 68 * s);
      for (let ry = 2 * s; ry < maxRefl; ry += sliceH) {
        const depthT = ry / maxRefl;
        const wobble =
          Math.sin(ry * 0.24 + this.elapsed * 3.8 + obs.id) * (2.5 + depthT * 7) * s +
          Math.cos(ry * 0.13 - this.elapsed * 2.1) * 2 * s;
        const alpha = (1 - depthT) * 0.24;
        ctx.fillStyle = rgbCss(pal.stoneLit, alpha);
        ctx.fillRect(obs.x + wobble, this.seaY + ry, obs.width * 0.62, sliceH * 0.85);
        ctx.fillStyle = rgbCss(pal.stoneMortar, alpha * 0.9);
        ctx.fillRect(obs.x + obs.width * 0.62 + wobble, this.seaY + ry, obs.width * 0.38, sliceH * 0.85);
      }
    }
    ctx.restore();

    // 2. Five overlapping surging ocean swells + breaking curling wave crests
    const waveMult = this.mode === 'breeze' ? 0.88 : 1.15;
    this.drawOceanSwell(ctx, this.seaY + 4 * s, 5.2 * s * waveMult, 0.018, 1.05, pal, 0.32, 0.55);
    this.drawOceanSwell(ctx, this.seaY + 14 * s, 7.6 * s * waveMult, 0.0145, 1.38, pal, 0.5, 0.68);
    this.drawBreakingWaveRow(ctx, this.seaY + 16 * s, 260 * s, 18 * s * waveMult, 0.72, 0.55, pal, 0.62);

    this.drawOceanSwell(ctx, this.seaY + 28 * s, 9.8 * s * waveMult, 0.0112, 1.72, pal, 0.7, 0.78);
    this.drawBreakingWaveRow(ctx, this.seaY + 34 * s, 320 * s, 23 * s * waveMult, 1.02, 0.78, pal, 0.84);

    this.drawOceanSwell(ctx, this.seaY + 46 * s, 11.8 * s * waveMult, 0.0086, 2.08, pal, 0.88, 0.86);
    this.drawOceanSwell(ctx, this.seaY + 68 * s, 13.5 * s * waveMult, 0.0068, 2.45, pal, 0.98, 0.92);

    // 3. Soft dancing subsurface light caustics, whitewash lace & drifting sea-spray mist
    ctx.save();
    for (let i = 0; i < 18; i++) {
      const layerT = (i % 3) / 2;
      const baseSpeed = 0.5 + layerT * 0.72;
      const span = this.w + 200 * s;
      const fx =
        ((i * 157 * s - this.worldScroll * baseSpeed - this.elapsed * (18 + layerT * 28)) % span + span) % span -
        100 * s;
      const fy =
        this.seaY + (10 + i * 4.6) * s + Math.sin(fx * 0.02 + this.elapsed * 2.3 + i) * (4 + layerT * 3.5) * s;
      if (fy > this.h - 2) continue;
      const wLen = (24 + (i % 4) * 16 + layerT * 22) * s;
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 2.6 + i * 1.7);

      // Subtle translucent cyan subsurface glint beneath wave face
      ctx.fillStyle = rgbCss(pal.seaHighlight, 0.16 * pulse);
      ctx.beginPath();
      ctx.ellipse(fx, fy + 2.8 * s, wLen * 0.6, 3.6 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      // Delicate lacy foam filament stretching behind crest
      ctx.fillStyle = rgbCss(pal.foam, (0.28 + layerT * 0.34) * (0.62 + 0.38 * pulse));
      ctx.beginPath();
      ctx.ellipse(fx, fy, wLen * 0.48, (1.1 + layerT * 1.1) * s, -0.02, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft sea-spray mist hovering faintly right above the active breaking wave line
    const sprayGrad = ctx.createLinearGradient(0, this.seaY - 12 * s, 0, this.seaY + 26 * s);
    sprayGrad.addColorStop(0, rgbCss(pal.foam, 0));
    sprayGrad.addColorStop(0.55, rgbCss(pal.foam, 0.08));
    sprayGrad.addColorStop(1, rgbCss(pal.foam, 0));
    ctx.fillStyle = sprayGrad;
    ctx.fillRect(-16, this.seaY - 12 * s, this.w + 32, 38 * s);
    ctx.restore();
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
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (p.kind === 'puff' ? 1.3 - t * 0.4 : 1), 0, Math.PI * 2);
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
      ctx.globalAlpha = Math.min(1, t * 1.6);
      ctx.fillStyle = f.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, f.length, f.length * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = f.tipColor;
      ctx.beginPath();
      ctx.ellipse(f.length * 0.45, 0, f.length * 0.45, f.length * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawCallouts(ctx: CanvasRenderingContext2D): void {
    for (const c of this.callouts) {
      const t = clamp(c.life / c.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = Math.min(1, t * 1.6);
      ctx.font = `700 ${Math.round(22 * this.scale * c.scale)}px "Fraunces", Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4 * this.scale;
      ctx.strokeStyle = 'rgba(20, 34, 48, 0.68)';
      ctx.strokeText(c.text, c.x, c.y);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, c.x, c.y);
      ctx.restore();
    }
  }
}
