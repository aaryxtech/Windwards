import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type DifficultyMode = 'classic' | 'breeze';
type ControlMode = 'normal' | 'echo';
type FilterMode =
  | 'all'
  | 'classic/normal'
  | 'classic/echo'
  | 'breeze/normal'
  | 'breeze/echo';

interface StoredRecord {
  id: string;
  playerId: string;
  name: string;
  score: number;
  coins: number;
  mode: DifficultyMode;
  controlMode: ControlMode;
  date: number;
}

const VALID_FILTERS = new Set<string>([
  'all',
  'classic/normal',
  'classic/echo',
  'breeze/normal',
  'breeze/echo',
]);
const PLAYER_ID_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;
const MAX_SCORE = 99999;
const MAX_COINS = 99999;
const MAX_NAME_LENGTH = 24;
const MAX_RETURN_ENTRIES = 100;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'leaderboard.json');

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Pilot';
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH);
  return cleaned || 'Pilot';
}

function isValidMode(v: unknown): v is DifficultyMode {
  return v === 'classic' || v === 'breeze';
}

function isValidControlMode(v: unknown): v is ControlMode {
  return v === 'normal' || v === 'echo';
}

function clampInt(raw: unknown, min: number, max: number): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const n = Math.floor(raw);
  if (n < min || n > max) return null;
  return n;
}

function loadRecords(): StoredRecord[] {
  try {
    if (!fs.existsSync(DATA_FILE)) return [];
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned: StoredRecord[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item.id === 'string' &&
        typeof item.playerId === 'string' &&
        PLAYER_ID_REGEX.test(item.playerId) &&
        typeof item.name === 'string' &&
        typeof item.score === 'number' &&
        Number.isFinite(item.score) &&
        item.score >= 1 &&
        typeof item.coins === 'number' &&
        Number.isFinite(item.coins) &&
        item.coins >= 0 &&
        isValidMode(item.mode) &&
        isValidControlMode(item.controlMode) &&
        typeof item.date === 'number'
      ) {
        cleaned.push({
          id: item.id,
          playerId: item.playerId,
          name: sanitizeName(item.name),
          score: Math.min(MAX_SCORE, Math.floor(item.score)),
          coins: Math.min(MAX_COINS, Math.floor(item.coins)),
          mode: item.mode,
          controlMode: item.controlMode,
          date: item.date,
        });
      }
    }
    return cleaned;
  } catch {
    return [];
  }
}

let recordsCache: StoredRecord[] = loadRecords();

function persistRecords(next: StoredRecord[]): void {
  recordsCache = next;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpFile = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmpFile, DATA_FILE);
  } catch (err) {
    console.error('Failed to persist leaderboard.json:', err);
  }
}

function compareScores(a: StoredRecord, b: StoredRecord): number {
  return b.score - a.score || b.coins - a.coins || a.date - b.date;
}

function buildRankedList(filter: FilterMode) {
  const bestByPlayer = new Map<string, StoredRecord>();

  for (const record of recordsCache) {
    const category = `${record.mode}/${record.controlMode}`;
    if (filter !== 'all' && category !== filter) continue;

    // Show ONLY each player's single HIGHEST score (never lower scores)
    const key = record.playerId;
    const prev = bestByPlayer.get(key);
    if (!prev || compareScores(record, prev) < 0) {
      bestByPlayer.set(key, record);
    }
  }

  const sorted = Array.from(bestByPlayer.values()).sort(compareScores);
  return {
    totalPlayers: sorted.length,
    entries: sorted.slice(0, MAX_RETURN_ENTRIES).map((entry, idx) => ({
      ...entry,
      rank: idx + 1,
    })),
  };
}

function findPlayerRank(playerId: string, filter: FilterMode): { rank: number; totalPlayers: number; entry: StoredRecord } | null {
  const bestByPlayer = new Map<string, StoredRecord>();
  for (const record of recordsCache) {
    const category = `${record.mode}/${record.controlMode}`;
    if (filter !== 'all' && category !== filter) continue;
    const prev = bestByPlayer.get(record.playerId);
    if (!prev || compareScores(record, prev) < 0) {
      bestByPlayer.set(record.playerId, record);
    }
  }
  const sorted = Array.from(bestByPlayer.values()).sort(compareScores);
  const idx = sorted.findIndex((item) => item.playerId === playerId);
  if (idx === -1) return null;
  return {
    rank: idx + 1,
    totalPlayers: sorted.length,
    entry: sorted[idx],
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/leaderboard', (req, res) => {
    const rawFilter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const filter: FilterMode = VALID_FILTERS.has(rawFilter)
      ? (rawFilter as FilterMode)
      : 'all';
    const playerId =
      typeof req.query.playerId === 'string' && PLAYER_ID_REGEX.test(req.query.playerId)
        ? req.query.playerId
        : null;

    const { entries, totalPlayers } = buildRankedList(filter);
    const me = playerId ? findPlayerRank(playerId, filter) : null;
    res.json({
      filter,
      totalPlayers,
      entries,
      myRank: me
        ? {
            rank: me.rank,
            totalPlayers: me.totalPlayers,
            score: me.entry.score,
            coins: me.entry.coins,
            mode: me.entry.mode,
            controlMode: me.entry.controlMode,
          }
        : null,
    });
  });

  app.post('/api/leaderboard', (req, res) => {
    const body = req.body ?? {};
    const playerId = typeof body.playerId === 'string' ? body.playerId.trim() : '';
    if (!PLAYER_ID_REGEX.test(playerId)) {
      res.status(400).json({ error: 'Invalid playerId.' });
      return;
    }
    const score = clampInt(body.score, 1, MAX_SCORE);
    const coins = clampInt(body.coins ?? 0, 0, MAX_COINS);
    if (score === null || coins === null) {
      res.status(400).json({ error: 'Invalid score or coins.' });
      return;
    }
    if (!isValidMode(body.mode) || !isValidControlMode(body.controlMode)) {
      res.status(400).json({ error: 'Invalid mode.' });
      return;
    }
    const name = sanitizeName(body.name);
    const categoryKey = `${playerId}_${body.mode}_${body.controlMode}`;
    const existingIndex = recordsCache.findIndex((r) => r.id === categoryKey);

    let updated = false;
    if (existingIndex === -1) {
      const nextRecord: StoredRecord = {
        id: categoryKey,
        playerId,
        name,
        score,
        coins,
        mode: body.mode,
        controlMode: body.controlMode,
        date: Date.now(),
      };
      persistRecords([...recordsCache, nextRecord]);
      updated = true;
    } else {
      const existing = recordsCache[existingIndex];
      const isHigher =
        score > existing.score || (score === existing.score && coins > existing.coins);
      const nameChanged = existing.name !== name;

      if (isHigher || nameChanged) {
        const nextList = [...recordsCache];
        nextList[existingIndex] = {
          ...existing,
          name,
          score: isHigher ? score : existing.score,
          coins: isHigher ? coins : existing.coins,
          date: isHigher ? Date.now() : existing.date,
        };
        persistRecords(nextList);
        updated = isHigher;
      }
    }

    const overall = findPlayerRank(playerId, 'all');
    const categoryRank = findPlayerRank(playerId, `${body.mode}/${body.controlMode}` as FilterMode);
    res.json({
      updated,
      overallRank: overall?.rank ?? null,
      categoryRank: categoryRank?.rank ?? null,
      totalPlayers: overall?.totalPlayers ?? 0,
    });
  });

  app.patch('/api/leaderboard/name', (req, res) => {
    const body = req.body ?? {};
    const playerId = typeof body.playerId === 'string' ? body.playerId.trim() : '';
    if (!PLAYER_ID_REGEX.test(playerId)) {
      res.status(400).json({ error: 'Invalid playerId.' });
      return;
    }
    const name = sanitizeName(body.name);
    let changed = false;
    const nextList = recordsCache.map((record) => {
      if (record.playerId === playerId && record.name !== name) {
        changed = true;
        return { ...record, name };
      }
      return record;
    });
    if (changed) {
      persistRecords(nextList);
    }
    res.json({ updated: changed, name });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Windwards server listening on http://localhost:${port}`);
  });
}

void startServer();
