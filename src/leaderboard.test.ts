import { describe, expect, it } from 'vitest';
import {
  LEADERBOARD_STORAGE_KEY,
  loadLeaderboard,
  recordLeaderboardScore,
  saveLeaderboard,
  sortLeaderboard,
  type LeaderboardEntry,
} from './leaderboard';

const sampleEntries: LeaderboardEntry[] = [
  {
    id: '1',
    player: 'Ada',
    score: 10,
    wallMode: 'classic',
    difficulty: 'normal',
    achievedAt: '2026-11-30T10:00:00.000Z',
  },
  {
    id: '2',
    player: 'Grace',
    score: 18,
    wallMode: 'wrap',
    difficulty: 'fast',
    achievedAt: '2026-11-30T10:05:00.000Z',
  },
  {
    id: '3',
    player: 'Alan',
    score: 10,
    wallMode: 'classic',
    difficulty: 'normal',
    achievedAt: '2026-11-30T10:10:00.000Z',
  },
];

describe('sortLeaderboard', () => {
  it('orders by descending score and newer date on ties', () => {
    const sorted = sortLeaderboard(sampleEntries);
    expect(sorted.map((e) => e.id)).toEqual(['2', '3', '1']);
  });
});

describe('recordLeaderboardScore', () => {
  it('adds positive scores, defaults blank player name, and caps max entries', () => {
    const updated = recordLeaderboardScore(
      sampleEntries,
      {
        id: '4',
        player: '   ',
        score: 25,
        wallMode: 'classic',
        difficulty: 'fast',
        achievedAt: '2026-11-30T10:20:00.000Z',
      },
      3,
    );

    expect(updated).toHaveLength(3);
    expect(updated[0]!.player).toBe('Player');
    expect(updated[0]!.score).toBe(25);
  });

  it('ignores zero or negative scores', () => {
    const unchanged = recordLeaderboardScore(sampleEntries, {
      score: 0,
      wallMode: 'classic',
      difficulty: 'normal',
    });
    expect(unchanged).toHaveLength(3);
  });
});

describe('loadLeaderboard & saveLeaderboard', () => {
  it('round-trips valid entries and filters malformed storage data', () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };

    saveLeaderboard(sampleEntries, mockStorage);
    const loaded = loadLeaderboard(mockStorage);
    expect(loaded.map((e) => e.id)).toEqual(['2', '3', '1']);

    store.set(LEADERBOARD_STORAGE_KEY, JSON.stringify([{ bad: true }, sampleEntries[0]]));
    expect(loadLeaderboard(mockStorage)).toHaveLength(1);

    store.set(LEADERBOARD_STORAGE_KEY, '{not-json');
    expect(loadLeaderboard(mockStorage)).toEqual([]);
  });
});
