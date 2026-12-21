export type GamePhase = 'TITLE' | 'READY' | 'PLAYING' | 'PAUSED' | 'DYING' | 'GAME_OVER';

export type DifficultyMode = 'classic' | 'breeze';

export type ControlMode = 'normal' | 'echo';

export type MedalTier = 'none' | 'driftwood' | 'bronze' | 'silver' | 'gold' | 'sunlit';

export interface HudSnapshot {
  phase: GamePhase;
  score: number;
  bestScore: number;
  coins: number;
  totalCoins: number;
  streak: number;
  isNewBest: boolean;
  isNightUi: boolean;
  mode: DifficultyMode;
  controlMode: ControlMode;
  muted: boolean;
  medal: MedalTier;
  horizonName: string;
}

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface SkyPalette {
  name: string;
  skyTop: RGB;
  skyMid: RGB;
  skyBottom: RGB;
  sunCore: RGB;
  sunHalo: RGB;
  celestialAlpha: number; // 1 = sun, 0 = moon
  starAlpha: number;
  cloudLit: RGB;
  cloudShadow: RGB;
  mountainFar: RGB;
  mountainMid: RGB;
  villageWall: RGB;
  villageRoof: RGB;
  windowGlow: number;
  seaDeep: RGB;
  seaMid: RGB;
  seaHighlight: RGB;
  foam: RGB;
  stoneLit: RGB;
  stoneShade: RGB;
  stoneMortar: RGB;
  capLit: RGB;
  capShade: RGB;
  ivy: RGB;
  brass: RGB;
  lanternGlow: number;
  uiInkLight: boolean;
}

export interface TrailPoint {
  x: number;
  y: number;
  life: number;
}

export interface BirdState {
  x: number;
  y: number;
  vy: number;
  angle: number;
  targetAngle: number;
  wingPhase: number;
  wingFlapBoost: number;
  squashX: number;
  squashY: number;
  crestLag: number;
  blinkTimer: number;
  blinking: boolean;
  stunned: boolean;
  shimmer: number;
  trail: TrailPoint[];
  trailAccum: number;
}

export interface IvyStrand {
  offsetX: number;
  length: number;
  phase: number;
  leaves: number;
}

export interface Obstacle {
  id: number;
  x: number;
  width: number;
  baseGapY: number;
  gapY: number;
  gapSize: number;
  scored: boolean;
  isMilestone: boolean;
  milestoneTriggered: boolean;
  bannerColor: string;
  driftAmp: number;
  driftSpeed: number;
  driftPhase: number;
  ivyTop: IvyStrand[];
  ivyBottom: IvyStrand[];
  stoneSeed: number;
}

export interface Coin {
  x: number;
  y: number;
  baseY: number;
  bobPhase: number;
  collected: boolean;
  collectAnim: number;
  radius: number;
}

export interface CloudPuff {
  dx: number;
  dy: number;
  rx: number;
  ry: number;
}

export interface Cloud {
  x: number;
  yRatio: number;
  scale: number;
  speed: number;
  puffs: CloudPuff[];
  layer: 0 | 1;
}

export interface DistantBird {
  x: number;
  yRatio: number;
  speed: number;
  scale: number;
  phase: number;
  flapRate: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vRot: number;
  life: number;
  maxLife: number;
  color: string;
  kind: 'spark' | 'confetti' | 'puff' | 'drop' | 'ring' | 'glint';
  gravity: number;
  drag: number;
}

export interface Feather {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  swayPhase: number;
  length: number;
  color: string;
  tipColor: string;
  life: number;
  maxLife: number;
}

export interface FloatingCallout {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface Star {
  x: number;
  y: number;
  size: number;
  phase: number;
  speed: number;
}

export interface IslandProp {
  x: number;
  width: number;
  height: number;
  seed: number;
  hasLighthouse: boolean;
  hasVillage: boolean;
  cypressOffsets: number[];
}

export interface Sailboat {
  x: number;
  scale: number;
  speed: number;
  sailColor: string;
  phase: number;
}
