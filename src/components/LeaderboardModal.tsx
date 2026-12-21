import { useEffect, useState } from 'react';
import { Loader2, Trophy, X } from 'lucide-react';
import {
  fetchSharedLeaderboard,
  LeaderboardEntry,
  LeaderboardFilter,
  PlayerRankInfo,
  selectHighestPerPlayer,
} from '../game/storage';

const FILTER_TABS: { key: LeaderboardFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'classic/normal', label: 'Classic/Normal' },
  { key: 'classic/echo', label: 'Classic/Echo' },
  { key: 'breeze/normal', label: 'Breeze/Normal' },
  { key: 'breeze/echo', label: 'Breeze/Echo' },
];

interface LeaderboardModalProps {
  playerId: string;
  localEntries: LeaderboardEntry[];
  onClose: () => void;
}

export function LeaderboardModal({
  playerId,
  localEntries,
  onClose,
}: LeaderboardModalProps) {
  const [filter, setFilter] = useState<LeaderboardFilter>('all');
  const [entries, setEntries] = useState<LeaderboardEntry[]>(() =>
    selectHighestPerPlayer(localEntries, 'all', playerId)
  );
  const [totalPlayers, setTotalPlayers] = useState<number>(0);
  const [myRank, setMyRank] = useState<PlayerRankInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    const localFallback = selectHighestPerPlayer(localEntries, filter, playerId);

    const load = async () => {
      setLoading(true);
      const data = await fetchSharedLeaderboard(filter, playerId);
      if (!active) return;

      if (data) {
        setEntries(data.entries);
        setTotalPlayers(data.totalPlayers);
        setMyRank(data.myRank);
      } else {
        // Offline fallback: still keep ONLY each player's highest score
        setEntries(localFallback);
        setTotalPlayers(localFallback.length);
        const selfIdx = localFallback.findIndex(
          (item) => !item.playerId || item.playerId === playerId
        );
        setMyRank(
          selfIdx === -1
            ? null
            : {
                rank: selfIdx + 1,
                totalPlayers: localFallback.length,
                score: localFallback[selfIdx].score,
                coins: localFallback[selfIdx].coins,
                mode: localFallback[selfIdx].mode,
                controlMode: localFallback[selfIdx].controlMode,
              }
        );
      }
      setLoading(false);
    };

    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
    };
  }, [filter, playerId, localEntries]);

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-[#0F2233]/42 px-4"
      onClick={onClose}
    >
      <div
        className="overlay-enter relative flex max-h-[84dvh] w-full max-w-[400px] flex-col rounded-2xl border border-[#DFD3C0] bg-[#FBF7F0] p-6 shadow-[0_24px_60px_rgba(12,26,40,0.34)]"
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

        {/* Hairline underline mode filter: All + Classic/Normal, Classic/Echo, Breeze/Normal, Breeze/Echo */}
        <div
          className="mt-4 flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1.5 border-b border-[#E5DAC8] pb-2 text-[11px] font-bold"
          role="tablist"
          aria-label="Filter leaderboard by mode"
        >
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.key)}
                className={`whitespace-nowrap border-b-2 pb-1 transition-colors cursor-pointer ${
                  active
                    ? 'border-[#C95B3C] text-[#183044]'
                    : 'border-transparent text-[#6A7B8B] hover:text-[#183044]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Ranked highest score per player */}
        <div className="mt-3 min-h-[180px] flex-1 overflow-y-auto pr-0.5">
          {loading && entries.length === 0 ? (
            <div className="flex h-[180px] flex-col items-center justify-center gap-2 text-[#6A7B8B]">
              <Loader2 className="h-5 w-5 animate-spin text-[#C95B3C]" />
              <p className="text-xs font-semibold">Loading rankings…</p>
            </div>
          ) : entries.length === 0 ? (
            <div className="flex h-[180px] flex-col items-center justify-center text-center">
              <p className="text-sm font-semibold text-[#5A6C7C]">No flights ranked yet</p>
              <p className="mt-1 text-xs font-medium text-[#80909E]">
                Finish a run to show your highest score and rank here
              </p>
            </div>
          ) : (
            <ol className="divide-y divide-[#EDE4D5]">
              {entries.map((entry, idx) => {
                const rank = entry.rank ?? idx + 1;
                const isMe = entry.playerId === playerId;
                const rankColor =
                  rank === 1
                    ? 'bg-[#EAB955]/28 text-[#8A5B0A]'
                    : rank === 2
                      ? 'bg-[#B9C5D0]/34 text-[#455666]'
                      : rank === 3
                        ? 'bg-[#CE885B]/26 text-[#8A441F]'
                        : 'bg-[#EDE4D5]/75 text-[#5A6C7C]';
                return (
                  <li
                    key={entry.id}
                    className={`flex items-center gap-3 rounded-lg px-2 py-2.5 ${
                      isMe ? 'bg-[#C95B3C]/9' : ''
                    }`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${rankColor}`}
                    >
                      {rank}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 truncate text-sm font-bold text-[#183044]">
                        <span className="truncate">{entry.name}</span>
                        {isMe && (
                          <span className="shrink-0 text-[10px] font-bold text-[#C95B3C]">
                            (You)
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-medium capitalize text-[#6A7B8B]">
                        {entry.mode}/{entry.controlMode}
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

        {/* Footer: player's own rank out of all ranked players */}
        <div className="mt-3 border-t border-[#E5DAC8] pt-3 text-center text-[11px] font-semibold text-[#5A6C7C] tabular-nums">
          {myRank ? (
            <span>
              Your Rank:{' '}
              <span className="font-bold text-[#183044]">
                #{myRank.rank}
              </span>{' '}
              of {myRank.totalPlayers} · Best{' '}
              <span className="font-bold text-[#C95B3C]">{myRank.score}</span>
            </span>
          ) : (
            <span>
              {totalPlayers > 0
                ? `${totalPlayers} ranked ${totalPlayers === 1 ? 'player' : 'players'} · Play to claim your rank`
                : 'Best score only · No login required'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
