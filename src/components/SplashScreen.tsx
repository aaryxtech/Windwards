import { useEffect, useState } from 'react';
import classicSkyBg from '../assets/images/coastal_seamless_classic_loop.jpg';
import breezeSkyBg from '../assets/images/coastal_seamless_breeze_loop.jpg';

interface SplashScreenProps {
  /** Real 0..1 asset loading progress from the game engine */
  progress: number;
  /** True once all critical 4K scene assets are decoded and baked */
  assetsReady: boolean;
  /** Fired once the exit fade finishes so the splash unmounts cleanly */
  onDone: () => void;
}

const BRAND_TEXT = 'Windwards';
const CHAR_INTERVAL_MS = 115;
const HOLD_AFTER_TYPE_MS = 380;
const FADE_OUT_MS = 560;
const MAX_WAIT_MS = 6000;

function readInitialSplashBg(): string {
  try {
    return window.localStorage.getItem('windward_mode_v1') === 'breeze' ? breezeSkyBg : classicSkyBg;
  } catch {
    return classicSkyBg;
  }
}

export function SplashScreen({ progress, assetsReady, onDone }: SplashScreenProps) {
  const [typedCount, setTypedCount] = useState(0);
  const [typingDone, setTypingDone] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [splashBg] = useState<string>(readInitialSplashBg);

  // Typewriter reveal for "Windwards"
  useEffect(() => {
    let timer: number | undefined;
    const step = (next: number) => {
      if (next <= BRAND_TEXT.length) {
        setTypedCount(next);
        timer = window.setTimeout(() => step(next + 1), CHAR_INTERVAL_MS);
      } else {
        timer = window.setTimeout(() => setTypingDone(true), HOLD_AFTER_TYPE_MS);
      }
    };
    timer = window.setTimeout(() => step(1), 180);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  // Safety cap so ultra-slow connections never get stuck on splash
  useEffect(() => {
    const id = window.setTimeout(() => setTimedOut(true), MAX_WAIT_MS);
    return () => window.clearTimeout(id);
  }, []);

  // Fade out cleanly once BOTH typewriter finishes AND 4K assets are ready
  useEffect(() => {
    if (leaving) return;
    if (typingDone && (assetsReady || timedOut)) {
      setLeaving(true);
      const id = window.setTimeout(onDone, FADE_OUT_MS);
      return () => window.clearTimeout(id);
    }
  }, [typingDone, assetsReady, timedOut, leaving, onDone]);

  const pct = Math.min(100, Math.max(8, Math.round((assetsReady ? 1 : progress) * 100)));

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[#0E2233] px-6 transition-opacity duration-[560ms] ease-out ${
        leaving ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
      aria-label="Loading Windwards"
      role="status"
    >
      {/* Full-bleed continuous coastal backdrop matching the active game world */}
      <img
        src={splashBg}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        decoding="sync"
        fetchPriority="high"
        className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover object-[50%_76%]"
      />

      {/* Soft cinematic scrim so the 4K seascape shines while the title stays crisp */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 78% 58% at 50% 48%, rgba(10, 24, 38, 0.34) 0%, rgba(10, 24, 38, 0.14) 55%, rgba(7, 18, 30, 0.48) 100%)',
        }}
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-44"
        style={{
          background:
            'linear-gradient(to top, rgba(7, 19, 31, 0.42) 0%, rgba(7, 19, 31, 0) 100%)',
        }}
        aria-hidden="true"
      />

      <div className="relative flex flex-col items-center">
        {/* Clean jitter-free typewriter title with no trailing caret */}
        <h1
          className="font-display select-none text-[clamp(3.2rem,11.5vw,5.6rem)] font-extrabold leading-none tracking-[-0.025em] text-[#FFFBF2]"
          aria-label={BRAND_TEXT}
          style={{
            textShadow:
              '0 10px 32px rgba(7, 19, 31, 0.62), 0 2px 8px rgba(7, 19, 31, 0.46)',
          }}
        >
          {BRAND_TEXT.split('').map((ch, idx) => {
            const visible = idx < typedCount;
            return (
              <span
                key={`${ch}-${idx}`}
                aria-hidden="true"
                className={`inline-block transition-[opacity,transform] duration-200 ease-out ${
                  visible ? 'translate-y-0 opacity-100' : 'translate-y-[0.06em] opacity-0'
                }`}
              >
                {ch}
              </span>
            );
          })}
        </h1>

        {/* Minimal hairline loading bar showing real 4K asset readiness */}
        <div className="mt-7 h-[2.5px] w-44 overflow-hidden rounded-full bg-[#FFFBF2]/28 shadow-[0_2px_10px_rgba(7,19,31,0.35)] sm:w-52">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#E6B86A] via-[#FFE5A0] to-[#FFFDF5] transition-all duration-300 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
