import { FormEvent, useEffect, useState } from 'react';
import { Check, User, X } from 'lucide-react';

interface SettingsModalProps {
  playerName: string;
  onSaveName: (name: string) => void;
  onClose: () => void;
}

export function SettingsModal({ playerName, onSaveName, onClose }: SettingsModalProps) {
  const [draft, setDraft] = useState(playerName);
  const [savedFlash, setSavedFlash] = useState(false);

  useEffect(() => {
    setDraft(playerName);
  }, [playerName]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSaveName(draft);
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1400);
  };

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-[#0F2233]/42 px-4"
      onClick={onClose}
    >
      <div
        className="overlay-enter relative w-full max-w-[340px] rounded-2xl border border-[#DFD3C0] bg-[#FBF7F0] p-6 shadow-[0_24px_60px_rgba(12,26,40,0.34)]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-full text-[#5A6C7C] transition-colors hover:bg-[#EDE4D5] hover:text-[#183044] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="text-center">
          <p className="text-xs font-semibold tracking-wide text-[#B55436]">
            Profile
          </p>
          <h2 id="settings-title" className="font-display mt-0.5 text-2xl sm:text-3xl font-extrabold text-[#183044]">
            Settings
          </h2>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-3">
          <label
            htmlFor="player-name-input"
            className="flex items-center gap-1.5 text-xs font-semibold text-[#4E6171]"
          >
            <User className="h-3.5 w-3.5 text-[#C95B3C]" />
            <span>Your Name</span>
          </label>
          <input
            id="player-name-input"
            type="text"
            value={draft}
            maxLength={24}
            placeholder="Enter your name"
            autoComplete="name"
            onChange={(e) => {
              setDraft(e.target.value);
              if (savedFlash) setSavedFlash(false);
            }}
            className="h-11 w-full rounded-xl border border-[#D4C6B1] bg-[#FFFBF4] px-3.5 text-sm font-semibold text-[#183044] placeholder:text-[#96A2AC] focus:border-[#C95B3C] focus:outline-none focus:ring-2 focus:ring-[#C95B3C]/20"
          />

          <button
            type="submit"
            className="mt-1 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#C95B3C] px-6 text-sm font-bold text-[#FFFBF4] shadow-[0_4px_0_#8F3923] transition-all duration-150 hover:bg-[#D46444] active:translate-y-[2px] active:shadow-[0_2px_0_#8F3923] cursor-pointer whitespace-nowrap"
          >
            {savedFlash ? (
              <>
                <Check className="h-4 w-4" />
                <span>Saved</span>
              </>
            ) : (
              <span>Save Name</span>
            )}
          </button>

          <p className="text-center text-[11px] font-medium text-[#6A7B8B]">
            Shown with your highest score on the leaderboard
          </p>
        </form>
      </div>
    </div>
  );
}
