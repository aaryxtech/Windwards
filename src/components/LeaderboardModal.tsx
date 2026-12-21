import { useState } from 'react';
import { Trash2, Trophy, X } from 'lucide-react';
import { LeaderboardEntry } from '../game/storage';
import { DifficultyMode } from '../game/types';

type FilterMode = 'all' | DifficultyMode;

interface LeaderboardModalProps {
  entries: LeaderboardEntry[];
  onClear: () => void;
  onClose: () => void;
}

export function LeaderboardModal({ entries, onClear, onClose }: LeaderboardModalProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  const visible =
    filter === 'all' ? entries : entries.filter((item) => item.mode === filter);

  const handleClearClick = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 3000);
      return;
    }
    setConfirmClear(false);
    onClear();
  };

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-[#0F2233]/42 px-4"
      onClick={onClose}
    >
      <div
        className="overlay-enter relative flex max-h-[82dvh] w-full max-w-[380px] flex-col rounded-2xl border border-[#DFD3C0] bg-[#FBF7F0] p-6 shadow-[0_24px_60px_rgba(12,26,40,0.34)]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="leaderboard-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close leaderboard"
          className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-full text-[#5A6C7C] transition-colors hover:bg-[#EDE4D5] hover:text-[#183044] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="text-center">
          <div className="mx-auto mb-1 flex h-9 w-9 items-center justify-center rounded-full bg-[#E8B84B]/20 text-[#9B6E18]">
            <Trophy className="h-4 w-4" />
          </div>
          <h2 id="leaderboard-title" className="font-display text-2xl sm:text-3xl font-extrabold text-[#183044]">
            Leaderboard
          </h2>
        </div>

        {/* Hairline underline mode filter */}
        <div
          className="mt-4 flex items-center justify-center gap-6 border-b border-[#E5DAC8] text-xs font-bold"
          role="tablist"
          aria-label="Filter leaderboard by pace"
        >
          {(['all', 'classic', 'breeze'] as FilterMode[]).map((tab) => {
            const active = filter === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab)}
                className={`-mb-px border-b-2 pb-2 capitalize transition-colors cursor-pointer ${
                  active
                    ? 'border-[#C95B3C] text-[#183044]'
                    : 'border-transparent text-[#6A7B8B] hover:text-[#183044]'
                }`}
              >
                {tab}
              </button>
            );
          })}
        </div>

        {/* Ranked local records */}
        <div className="mt-3 min-h-[160px] flex-1 overflow-y-auto pr-0.5">
          {visible.length === 0 ? (
            <div className="flex h-[160px] flex-col items-center justify-center text-center">
              <p className="text-sm font-semibold text-[#5A6C7C]">No flights recorded yet</p>
              <p className="mt-1 text-xs font-medium text-[#80909E]">
                Finish a run to save your score here
              </p>
            </div>
          ) : (
            <ol className="divide-y divide-[#EDE4D5]">
              {visible.map((entry, idx) => {
                const rankColor =
                  idx === 0
                    ? 'bg-[#EAB955]/25 text-[#8A5B0A]'
                    : idx === 1
                      ? 'bg-[#B9C5D0]/30 text-[#455666]'
                      : idx === 2
                        ? 'bg-[#CE885B]/25 text-[#8A441F]'
                        : 'bg-[#EDE4D5]/70 text-[#5A6C7C]';
                return (
                  <li key={entry.id} className="flex items-center gap-3 py-2.5">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${rankColor}`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-bold text-[#183044]">
                        {entry.name}
                      </div>
                      <div className="text-[11px] font-medium capitalize text-[#6A7B8B]">
                        {entry.mode} · {entry.controlMode}
                        {entry.coins > 0 ? ` · ${entry.coins} ${entry.coins === 1 ? 'Coin' : 'Coins'}` : ''}
                      </div>
                    </div>
                    <span className="font-display text-lg font-extrabold tabular-nums text-[#C95B3C]">
                      {entry.score}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        {entries.length > 0 && (
          <div className="mt-3 flex justify-center border-t border-[#E5DAC8] pt-3">
            <button
              type="button"
              onClick={handleClearClick}
              className={`inline-flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                confirmClear ? 'text-[#B43D29]' : 'text-[#6A7B8B] hover:text-[#183044]'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{confirmClear ? 'Tap again to clear all' : 'Clear Leaderboard'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
