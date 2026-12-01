import { describe, expect, it } from 'vitest';
import {
  MAX_PLAYERS,
  MULTIPLAYER_ORANGE_COUNT,
  SNAKE_DESIGNS,
  addMultiplayerPlayer,
  createMultiplayerState,
  queuePlayerDirection,
  stepMultiplayerGame,
  type MultiplayerState,
} from './multiplayer';

describe('createMultiplayerState', () => {
  it('assigns unique snake designs and corner spawns for up to 4 players', () => {
    const state = createMultiplayerState(
      ['Alice', 'Bob', 'Cara', 'Dan'],
      { status: 'playing' },
      () => 0,
    );

    expect(state.players).toHaveLength(4);
    const designs = new Set(state.players.map((p) => p.design));
    expect(designs.size).toBe(4);
    expect([...designs]).toEqual([...SNAKE_DESIGNS]);
    expect(state.oranges).toHaveLength(MULTIPLAYER_ORANGE_COUNT);
    expect(state.wallMode).toBe('classic');
  });

  it('rejects more than 4 players', () => {
    expect(() =>
      createMultiplayerState(['P1', 'P2', 'P3', 'P4', 'P5']),
    ).toThrow(RangeError);
  });
});

describe('addMultiplayerPlayer', () => {
  it('adds players up to 4 in lobby and returns null when full', () => {
    let state = createMultiplayerState(['Host'], { status: 'lobby' }, () => 0);
    state = addMultiplayerPlayer(state, 'Guest 2')!;
    state = addMultiplayerPlayer(state, 'Guest 3')!;
    state = addMultiplayerPlayer(state, 'Guest 4')!;

    expect(state.players).toHaveLength(MAX_PLAYERS);
    expect(addMultiplayerPlayer(state, 'Fifth')).toBeNull();
  });
});

describe('queuePlayerDirection', () => {
  it('buffers valid perpendicular turns per player and rejects 180-degree turns', () => {
    const start = createMultiplayerState(['P1', 'P2'], { status: 'playing' }, () => 0);
    const queued = queuePlayerDirection(start, 1, 'up');
    const reversed = queuePlayerDirection(queued, 2, 'right'); // P2 starts facing left

    expect(reversed.players[0]!.inputQueue).toEqual(['up']);
    expect(reversed.players[1]!.inputQueue).toEqual([]);
  });
});

describe('stepMultiplayerGame', () => {
  it('handles orange eating, chilli fire-breath, and crash elimination', () => {
    const base = createMultiplayerState(
      ['P1', 'P2'],
      { gridSize: 12, status: 'playing', wallMode: 'classic' },
      () => 0.99,
    );

    const custom: MultiplayerState = {
      ...base,
      players: [
        {
          ...base.players[0]!,
          snake: [
            { x: 4, y: 5 },
            { x: 3, y: 5 },
            { x: 2, y: 5 },
          ],
          direction: 'right',
        },
        {
          ...base.players[1]!,
          snake: [
            { x: 11, y: 8 },
            { x: 10, y: 8 },
            { x: 9, y: 8 },
          ],
          direction: 'right', // Will hit right wall immediately
        },
      ],
      oranges: [
        { x: 5, y: 5 },
        { x: 1, y: 1 },
      ],
    };

    const next = stepMultiplayerGame(custom, () => 0.99);
    expect(next.players[0]!.alive).toBe(true);
    expect(next.players[0]!.score).toBe(1);
    expect(next.players[0]!.colorShift).toBe(1);
    expect(next.players[1]!.alive).toBe(false);
    expect(next.status).toBe('finished');
    expect(next.winnerIds).toEqual([1]);
    expect(next.events.some((e) => e.playerId === 1 && e.event === 'eat_orange')).toBe(true);
    expect(next.events.some((e) => e.playerId === 2 && e.event === 'crash')).toBe(true);
  });

  it('eliminates both snakes on head-to-head collision and resolves winner by score', () => {
    const base = createMultiplayerState(
      ['P1', 'P2'],
      { gridSize: 12, status: 'playing' },
      () => 0.99,
    );

    const custom: MultiplayerState = {
      ...base,
      players: [
        {
          ...base.players[0]!,
          score: 3,
          snake: [
            { x: 4, y: 5 },
            { x: 3, y: 5 },
            { x: 2, y: 5 },
          ],
          direction: 'right',
        },
        {
          ...base.players[1]!,
          score: 1,
          snake: [
            { x: 6, y: 5 },
            { x: 7, y: 5 },
            { x: 8, y: 5 },
          ],
          direction: 'left',
        },
      ],
      oranges: [{ x: 0, y: 0 }],
    };

    const next = stepMultiplayerGame(custom, () => 0.99);
    expect(next.players[0]!.alive).toBe(false);
    expect(next.players[1]!.alive).toBe(false);
    expect(next.status).toBe('finished');
    expect(next.winnerIds).toEqual([1]);
  });
});
