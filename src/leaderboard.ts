/**
 * Local leaderboard persistence and ranking helpers backed by localStorage.
 */

import type { Difficulty, WallMode } from './engine';

export interface LeaderboardEntry {
  readonly id: string;
  readonly player: string;
  readonly score: number;
  readonly wallMode: WallMode;
  readonly difficulty: Difficulty;
  readonly achievedAt: string;
}

export interface NewScoreInput {
  readonly player?: string;
  readonly score: number;
  readonly wallMode: WallMode;
  readonly difficulty: Difficulty;
  readonly achievedAt?: string;
  readonly id?: string;
}

export const LEADERBOARD_STORAGE_KEY = 'snake_aa_leaderboard_v1';
export const MAX_LEADERBOARD_ENTRIES = 8;

/**
 * Sort leaderboard entries by highest score first, breaking ties by most recent timestamp.
 */
export function sortLeaderboard(
  entries: readonly LeaderboardEntry[],
): LeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return b.achievedAt.localeCompare(a.achievedAt);
  });
}

function normalizePlayerName(raw?: string): string {
  const cleaned = (raw ?? '').trim().slice(0, 18);
  return cleaned.length > 0 ? cleaned : 'Player';
}

/**
 * Record a completed run on the leaderboard if `score > 0`, returning the
 * sorted top `maxEntries`.
 */
export function recordLeaderboardScore(
  entries: readonly LeaderboardEntry[],
  input: NewScoreInput,
  maxEntries = MAX_LEADERBOARD_ENTRIES,
): LeaderboardEntry[] {
  if (input.score <= 0) {
    return sortLeaderboard(entries).slice(0, maxEntries);
  }

  const achievedAt = input.achievedAt ?? new Date().toISOString();
  const entry: LeaderboardEntry = {
    id: input.id ?? `${achievedAt}-${Math.random().toString(36).slice(2, 7)}`,
    player: normalizePlayerName(input.player),
    score: Math.floor(input.score),
    wallMode: input.wallMode,
    difficulty: input.difficulty,
    achievedAt,
  };

  return sortLeaderboard([...entries, entry]).slice(0, maxEntries);
}

function isValidEntry(candidate: unknown): candidate is LeaderboardEntry {
  if (typeof candidate !== 'object' || candidate === null) {
    return false;
  }

  const record = candidate as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    typeof record.player === 'string' &&
    typeof record.score === 'number' &&
    Number.isFinite(record.score) &&
    (record.wallMode === 'classic' || record.wallMode === 'wrap') &&
    (record.difficulty === 'relaxed' ||
      record.difficulty === 'normal' ||
      record.difficulty === 'fast') &&
    typeof record.achievedAt === 'string'
  );
}

function resolveStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Load and validate leaderboard entries from `localStorage`.
 */
export function loadLeaderboard(
  storage: Pick<Storage, 'getItem'> | null = resolveStorage(),
): LeaderboardEntry[] {
  if (!storage) {
    return [];
  }

  try {
    const raw = storage.getItem(LEADERBOARD_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return sortLeaderboard(parsed.filter(isValidEntry)).slice(0, MAX_LEADERBOARD_ENTRIES);
  } catch {
    return [];
  }
}

/**
 * Save leaderboard entries to `localStorage`, ignoring quota or security errors.
 */
export function saveLeaderboard(
  entries: readonly LeaderboardEntry[],
  storage: Pick<Storage, 'setItem'> | null = resolveStorage(),
): void {
  if (!storage) {
    return;
  }

  try {
    storage.setItem(
      LEADERBOARD_STORAGE_KEY,
      JSON.stringify(sortLeaderboard(entries).slice(0, MAX_LEADERBOARD_ENTRIES)),
    );
  } catch {
    // Ignore storage quota or private-browsing errors.
  }
}
