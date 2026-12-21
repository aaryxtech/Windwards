import { ControlMode, DifficultyMode } from './types';

export const STORAGE_PLAYER_ID = 'windwards_player_id_v1';
export const STORAGE_PLAYER_NAME = 'windwards_player_name_v1';
export const STORAGE_LEADERBOARD = 'windwards_leaderboard_v1';

const MAX_LOCAL_ENTRIES = 40;

export type LeaderboardFilter =
  | 'all'
  | 'classic/normal'
  | 'classic/echo'
  | 'breeze/normal'
  | 'breeze/echo';

export interface LeaderboardEntry {
  id: string;
  playerId?: string;
  name: string;
  score: number;
  coins: number;
  mode: DifficultyMode;
  controlMode: ControlMode;
  date: number;
  rank?: number;
}

export interface PlayerRankInfo {
  rank: number;
  totalPlayers: number;
  score: number;
  coins: number;
  mode: DifficultyMode;
  controlMode: ControlMode;
}

export interface SharedLeaderboardResponse {
  filter: LeaderboardFilter;
  totalPlayers: number;
  entries: LeaderboardEntry[];
  myRank: PlayerRankInfo | null;
}

function generatePlayerId(): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return `p_${random.slice(0, 28)}`;
}

export function getOrCreatePlayerId(): string {
  try {
    const existing = window.localStorage.getItem(STORAGE_PLAYER_ID);
    if (existing && /^[a-zA-Z0-9_-]{4,64}$/.test(existing)) {
      return existing;
    }
    const created = generatePlayerId();
    window.localStorage.setItem(STORAGE_PLAYER_ID, created);
    return created;
  } catch {
    return generatePlayerId();
  }
}

export function loadPlayerName(): string {
  try {
    return (window.localStorage.getItem(STORAGE_PLAYER_NAME) ?? '').trim().slice(0, 24);
  } catch {
    return '';
  }
}

export function savePlayerName(name: string): string {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 24);
  try {
    if (clean) {
      window.localStorage.setItem(STORAGE_PLAYER_NAME, clean);
    } else {
      window.localStorage.removeItem(STORAGE_PLAYER_NAME);
    }
  } catch {
    // ignore quota / privacy mode errors
  }
  return clean;
}

function compareEntries(a: LeaderboardEntry, b: LeaderboardEntry): number {
  return b.score - a.score || b.coins - a.coins || a.date - b.date;
}

function isValidStoredEntry(item: unknown): item is LeaderboardEntry {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.score === 'number' &&
    Number.isFinite(candidate.score) &&
    candidate.score >= 1 &&
    typeof candidate.coins === 'number' &&
    Number.isFinite(candidate.coins) &&
    (candidate.mode === 'classic' || candidate.mode === 'breeze') &&
    (candidate.controlMode === 'normal' || candidate.controlMode === 'echo') &&
    typeof candidate.date === 'number'
  );
}

/** Keep ONLY each player's single HIGHEST score (never lower duplicate scores). */
export function selectHighestPerPlayer(
  entries: LeaderboardEntry[],
  filter: LeaderboardFilter,
  fallbackPlayerId?: string
): LeaderboardEntry[] {
  const bestByPlayer = new Map<string, LeaderboardEntry>();
  for (const entry of entries) {
    const category = `${entry.mode}/${entry.controlMode}`;
    if (filter !== 'all' && category !== filter) continue;
    const key =
      entry.playerId ||
      (fallbackPlayerId ? `${fallbackPlayerId}:${entry.name.trim().toLowerCase()}` : entry.name.trim().toLowerCase());
    const prev = bestByPlayer.get(key);
    if (!prev || compareEntries(entry, prev) < 0) {
      bestByPlayer.set(key, entry);
    }
  }
  return Array.from(bestByPlayer.values())
    .sort(compareEntries)
    .map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

export function loadLeaderboard(): LeaderboardEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_LEADERBOARD);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidStoredEntry).sort(compareEntries).slice(0, MAX_LOCAL_ENTRIES);
  } catch {
    return [];
  }
}

export function addLeaderboardEntry(
  entry: Omit<LeaderboardEntry, 'id' | 'date'> & { playerId?: string }
): LeaderboardEntry[] {
  const score = Math.max(0, Math.floor(entry.score));
  const coins = Math.max(0, Math.floor(entry.coins));
  if (score < 1) return loadLeaderboard();

  const playerId = entry.playerId || getOrCreatePlayerId();
  const cleanName = entry.name.trim().replace(/\s+/g, ' ').slice(0, 24) || 'Pilot';
  const current = loadLeaderboard();

  // Keep ONLY the highest score per (playerId, mode, controlMode)
  const categoryKey = `${playerId}_${entry.mode}_${entry.controlMode}`;
  const matchIdx = current.findIndex(
    (item) =>
      item.id === categoryKey ||
      ((!item.playerId || item.playerId === playerId) &&
        item.mode === entry.mode &&
        item.controlMode === entry.controlMode &&
        item.name.trim().toLowerCase() === cleanName.toLowerCase())
  );

  let updated: LeaderboardEntry[];
  if (matchIdx === -1) {
    const nextEntry: LeaderboardEntry = {
      id: categoryKey,
      playerId,
      name: cleanName,
      score,
      coins,
      mode: entry.mode,
      controlMode: entry.controlMode,
      date: Date.now(),
    };
    updated = [...current, nextEntry];
  } else {
    const existing = current[matchIdx];
    const isHigher =
      score > existing.score || (score === existing.score && coins > existing.coins);
    updated = [...current];
    updated[matchIdx] = {
      ...existing,
      id: categoryKey,
      playerId,
      name: cleanName,
      score: isHigher ? score : existing.score,
      coins: isHigher ? coins : existing.coins,
      date: isHigher ? Date.now() : existing.date,
    };
  }

  updated = updated.sort(compareEntries).slice(0, MAX_LOCAL_ENTRIES);
  try {
    window.localStorage.setItem(STORAGE_LEADERBOARD, JSON.stringify(updated));
  } catch {
    // ignore quota / privacy mode errors
  }
  return updated;
}

export function renameLocalLeaderboardEntries(playerId: string, name: string): LeaderboardEntry[] {
  const cleanName = name.trim().replace(/\s+/g, ' ').slice(0, 24) || 'Pilot';
  const current = loadLeaderboard();
  const updated = current.map((item) =>
    !item.playerId || item.playerId === playerId ? { ...item, name: cleanName } : item
  );
  try {
    window.localStorage.setItem(STORAGE_LEADERBOARD, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}

export function getBestLocalPerCategory(playerId: string): LeaderboardEntry[] {
  const current = loadLeaderboard();
  const bestByCat = new Map<string, LeaderboardEntry>();
  for (const item of current) {
    if (item.score < 1) continue;
    const cat = `${item.mode}/${item.controlMode}`;
    const prev = bestByCat.get(cat);
    if (!prev || compareEntries(item, prev) < 0) {
      bestByCat.set(cat, { ...item, playerId });
    }
  }
  return Array.from(bestByCat.values());
}

export async function fetchSharedLeaderboard(
  filter: LeaderboardFilter,
  playerId: string
): Promise<SharedLeaderboardResponse | null> {
  try {
    const params = new URLSearchParams({ filter, playerId });
    const res = await fetch(`/api/leaderboard?${params.toString()}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as SharedLeaderboardResponse;
    if (!Array.isArray(data.entries)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function submitSharedScore(params: {
  playerId: string;
  name: string;
  score: number;
  coins: number;
  mode: DifficultyMode;
  controlMode: ControlMode;
}): Promise<{ overallRank: number | null; categoryRank: number | null; totalPlayers: number } | null> {
  if (params.score < 1) return null;
  try {
    const res = await fetch('/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!res.ok) return null;
    return (await res.json()) as {
      overallRank: number | null;
      categoryRank: number | null;
      totalPlayers: number;
    };
  } catch {
    return null;
  }
}

export async function renameSharedPlayer(playerId: string, name: string): Promise<void> {
  try {
    await fetch('/api/leaderboard/name', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId, name }),
    });
  } catch {
    // ignore offline errors; local copy is already updated
  }
}

export function clearLeaderboard(): LeaderboardEntry[] {
  try {
    window.localStorage.removeItem(STORAGE_LEADERBOARD);
  } catch {
    // ignore
  }
  return [];
}
