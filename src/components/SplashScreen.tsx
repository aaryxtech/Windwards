import { useEffect, useState } from 'react';

interface SplashScreenProps {
  /** Real 0..1 asset loading progress from the game engine */
  progress: number;
  /** True once all critical 4K scene assets are decoded and baked */
  assetsReady: boolean;
  /** Fired once the exit fade finishes so the splash unmounts cleanly */
  onDone: () => void;
}

const BRAND_TEXT = 'Windward';
const CHAR_INTERVAL_MS = 115;
const HOLD_AFTER_TYPE_MS = 380;
const FADE_OUT_MS = 560;
const MAX_WAIT_MS = 6000;

export function SplashScreen({ progress, assetsReady, onDone }: SplashScreenProps) {
  const [typedCount, setTypedCount] = useState(0);
  const [typingDone, setTypingDone] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [leaving, setLeaving] = useState(false);

  // Typewriter reveal for "Windward"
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
    timer = window.setTimeout(() => step(1), 160);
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

  const visibleText = BRAND_TEXT.slice(0, typedCount);
  const pct = Math.min(100, Math.max(8, Math.round((assetsReady ? 1 : progress) * 100)));

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center px-6 transition-opacity duration-[560ms] ease-out ${
        leaving ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
      style={{
        background:
          'radial-gradient(ellipse 110% 72% at 50% 68%, #26546D 0%, #19384F 44%, #0E2233 100%)',
      }}
      aria-label="Loading Windward"
      role="status"
    >
      {/* Subtle sunlit horizon sheen behind the title lockup */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-[26%] h-40 opacity-45"
        style={{
          background:
            'radial-gradient(ellipse 68% 100% at 50% 100%, rgba(255, 224, 152, 0.34) 0%, rgba(255, 224, 152, 0) 75%)',
        }}
        aria-hidden="true"
      />

      <div className="relative flex flex-col items-center">
        {/* Typewriter Title */}
        <h1
          className="font-display flex items-center text-[clamp(3.1rem,11vw,5.25rem)] font-extrabold leading-none tracking-[-0.025em] text-[#FFFBF2] select-none"
          style={{
            textShadow: '0 8px 28px rgba(6, 18, 28, 0.55), 0 2px 6px rgba(6, 18, 28, 0.35)',
          }}
        >
          <span>{visibleText || '\u200B'}</span>
          <span
            className={`splash-caret ml-[2px] inline-block h-[0.78em] w-[3px] rounded-full bg-[#FFE08A] transition-opacity duration-300 ${
              typingDone && assetsReady ? 'opacity-0' : 'opacity-100'
            }`}
            aria-hidden="true"
          />
        </h1>

        {/* Minimal hairline loading bar showing real 4K asset readiness */}
        <div className="mt-7 h-[2px] w-40 sm:w-48 overflow-hidden rounded-full bg-[#FFFBF2]/16">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#E6B86A] via-[#FFE08A] to-[#FFF7DF] transition-all duration-300 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
