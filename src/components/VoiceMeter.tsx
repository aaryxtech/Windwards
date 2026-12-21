import { forwardRef, useImperativeHandle, useRef } from 'react';
import { VOICE_LIFT_THRESHOLD } from '../game/voice';

export interface VoiceMeterHandle {
  update: (level: number, lifted: boolean) => void;
}

interface VoiceMeterProps {
  isNightUi: boolean;
}

export const VoiceMeter = forwardRef<VoiceMeterHandle, VoiceMeterProps>(
  function VoiceMeter({ isNightUi }, ref) {
    const barRef = useRef<HTMLDivElement | null>(null);
    const thresholdPct = Math.round(VOICE_LIFT_THRESHOLD * 100);

    // Direct DOM transform updates at 60fps — zero React re-renders during voice flight
    useImperativeHandle(ref, () => ({
      update(level: number) {
        const clamped = Math.max(0, Math.min(1, level));
        const bar = barRef.current;
        if (bar) {
          bar.style.transform = `scaleX(${clamped.toFixed(3)})`;
          bar.style.opacity = clamped > 0.01 ? '1' : '0.35';
        }
      },
    }));

    return (
      <div
        className={`relative h-3 w-[160px] sm:w-[196px] overflow-hidden rounded-full shadow-[0_2px_10px_rgba(8,20,34,0.32)] ${
          isNightUi ? 'bg-[#FFF9EE]/22' : 'bg-[#183044]/26'
        }`}
        aria-label="Echo voice meter"
      >
        <div
          ref={barRef}
          className="h-full w-full origin-left rounded-full bg-gradient-to-r from-[#4AA9B8] via-[#EAB955] to-[#D46444]"
          style={{ transform: 'scaleX(0)', opacity: 0.35 }}
        />
        {/* Lift threshold tick */}
        <div
          className="pointer-events-none absolute inset-y-0 w-[2px] bg-[#FFFBF2] shadow-[0_0_4px_rgba(0,0,0,0.45)]"
          style={{ left: `${thresholdPct}%` }}
          title="Lift threshold"
          aria-hidden="true"
        />
      </div>
    );
  }
);
