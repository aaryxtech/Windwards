import { ControlMode, DifficultyMode } from './types';

export const STORAGE_PLAYER_NAME = 'windwards_player_name_v1';
export const STORAGE_LEADERBOARD = 'windwards_leaderboard_v1';

const MAX_ENTRIES = 20;

export interface LeaderboardEntry {
  id: string;
  name: string;
  score: number;
  coins: number;
  mode: DifficultyMode;
  controlMode: ControlMode;
  date: number;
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

export function loadLeaderboard(): LeaderboardEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_LEADERBOARD);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is LeaderboardEntry =>
          item &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          typeof item.score === 'number' &&
          Number.isFinite(item.score) &&
          typeof item.coins === 'number' &&
          (item.mode === 'classic' || item.mode === 'breeze') &&
          (item.controlMode === 'normal' || item.controlMode === 'echo') &&
          typeof item.date === 'number'
      )
      .sort((a, b) => b.score - a.score || b.coins - a.coins || b.date - a.date)
      .slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

export function addLeaderboardEntry(entry: Omit<LeaderboardEntry, 'id' | 'date'>): LeaderboardEntry[] {
  const current = loadLeaderboard();
  const nextEntry: LeaderboardEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: entry.name.trim() || 'Pilot',
    score: Math.max(0, Math.floor(entry.score)),
    coins: Math.max(0, Math.floor(entry.coins)),
    mode: entry.mode,
    controlMode: entry.controlMode,
    date: Date.now(),
  };
  const updated = [...current, nextEntry]
    .sort((a, b) => b.score - a.score || b.coins - a.coins || b.date - a.date)
    .slice(0, MAX_ENTRIES);
  try {
    window.localStorage.setItem(STORAGE_LEADERBOARD, JSON.stringify(updated));
  } catch {
    // ignore quota / privacy mode errors
  }
  return updated;
}

export function clearLeaderboard(): LeaderboardEntry[] {
  try {
    window.localStorage.removeItem(STORAGE_LEADERBOARD);
  } catch {
    // ignore
  }
  return [];
}
