import { describe, expect, it } from 'vitest';
import {
  CHILLI_TTL_TICKS,
  DEFAULT_GRID_SIZE,
  DIFFICULTY_SPEEDS,
  FIRE_BREATH_TICKS,
  MAX_INPUT_QUEUE,
  createInitialState,
  getTickIntervalMs,
  isOppositeDirection,
  maybeSpawnChilli,
  pointsEqual,
  queueDirection,
  resetGame,
  spawnFreeCell,
  stepGame,
  togglePause,
  type GameState,
  type Point,
} from './engine';

describe('pointsEqual', () => {
  it('returns true for identical coordinates and false otherwise', () => {
    expect(pointsEqual({ x: 3, y: 4 }, { x: 3, y: 4 })).toBe(true);
    expect(pointsEqual({ x: 3, y: 4 }, { x: 4, y: 3 })).toBe(false);
  });
});

describe('spawnFreeCell', () => {
  it('selects an unoccupied cell and never overlaps occupied coordinates', () => {
    const occupied: Point[] = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ];
    const cell = spawnFreeCell(2, occupied, () => 0.5);
    expect(cell).toEqual({ x: 1, y: 1 });
  });

  it('returns null when every cell on the grid is occupied', () => {
    const occupied: Point[] = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ];
    expect(spawnFreeCell(2, occupied, () => 0)).toBeNull();
  });
});

describe('createInitialState', () => {
  it('initializes defaults with classic walls, 3-segment snake, and orange off the snake', () => {
    const state = createInitialState({}, () => 0);

    expect(state.gridSize).toBe(DEFAULT_GRID_SIZE);
    expect(state.wallMode).toBe('classic');
    expect(state.difficulty).toBe('normal');
    expect(state.status).toBe('idle');
    expect(state.snake).toHaveLength(3);
    expect(state.direction).toBe('right');
    expect(state.score).toBe(0);
    expect(state.colorIndex).toBe(0);
    expect(state.chilli).toBeNull();
    expect(state.fireTicksRemaining).toBe(0);
    expect(state.orange).not.toBeNull();
    expect(state.snake.some((seg) => pointsEqual(seg, state.orange!))).toBe(false);
  });

  it('throws if gridSize is below 5', () => {
    expect(() => createInitialState({ gridSize: 4 })).toThrow(RangeError);
  });
});

describe('isOppositeDirection', () => {
  it('identifies opposite pairs accurately', () => {
    expect(isOppositeDirection('left', 'right')).toBe(true);
    expect(isOppositeDirection('up', 'down')).toBe(true);
    expect(isOppositeDirection('up', 'left')).toBe(false);
    expect(isOppositeDirection('right', 'right')).toBe(false);
  });
});

describe('queueDirection', () => {
  it('buffers up to two valid perpendicular turns in order', () => {
    const start = createInitialState({ status: 'playing' }, () => 0);
    const turn1 = queueDirection(start, 'up');
    const turn2 = queueDirection(turn1, 'left');
    const turn3 = queueDirection(turn2, 'down');

    expect(turn1.inputQueue).toEqual(['up']);
    expect(turn2.inputQueue).toEqual(['up', 'left']);
    expect(turn2.inputQueue).toHaveLength(MAX_INPUT_QUEUE);
    expect(turn3.inputQueue).toEqual(['up', 'left']);
  });

  it('ignores direct 180-degree reversals and duplicate directions', () => {
    const start = createInitialState({ status: 'playing' }, () => 0);
    expect(queueDirection(start, 'left').inputQueue).toEqual([]);
    expect(queueDirection(start, 'right').inputQueue).toEqual([]);

    const turned = queueDirection(start, 'up');
    expect(queueDirection(turned, 'down').inputQueue).toEqual(['up']);
    expect(queueDirection(turned, 'up').inputQueue).toEqual(['up']);
  });

  it('ignores inputs while paused or gameover', () => {
    const paused = createInitialState({ status: 'paused' }, () => 0);
    const over = createInitialState({ status: 'gameover' }, () => 0);
    expect(queueDirection(paused, 'up').inputQueue).toEqual([]);
    expect(queueDirection(over, 'up').inputQueue).toEqual([]);
  });
});

describe('maybeSpawnChilli', () => {
  it('spawns a chilli off both the snake and orange when RNG triggers', () => {
    const snake: Point[] = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ];
    const orange: Point = { x: 0, y: 1 };

    const chilli = maybeSpawnChilli(2, snake, orange, null, () => 0.01);
    expect(chilli).toEqual({ position: { x: 1, y: 1 }, ttlTicks: CHILLI_TTL_TICKS });
  });

  it('does not spawn a chilli when RNG is above spawn threshold', () => {
    const state = createInitialState({}, () => 0);
    expect(maybeSpawnChilli(state.gridSize, state.snake, state.orange, null, () => 0.99)).toBeNull();
  });

  it('decrements active chilli TTL and expires it at 0', () => {
    const active = { position: { x: 2, y: 2 }, ttlTicks: 2 };
    const ticked = maybeSpawnChilli(10, [{ x: 0, y: 0 }], null, active, () => 0.01);
    expect(ticked).toEqual({ position: { x: 2, y: 2 }, ttlTicks: 1 });

    const expired = maybeSpawnChilli(10, [{ x: 0, y: 0 }], null, ticked, () => 0.99);
    expect(expired).toBeNull();
  });
});

describe('getTickIntervalMs', () => {
  it('returns base intervals at score 0 and decreases monotonically down to floor', () => {
    expect(getTickIntervalMs('relaxed', 0)).toBe(DIFFICULTY_SPEEDS.relaxed.baseMs);
    expect(getTickIntervalMs('normal', 0)).toBe(DIFFICULTY_SPEEDS.normal.baseMs);
    expect(getTickIntervalMs('fast', 0)).toBe(DIFFICULTY_SPEEDS.fast.baseMs);

    expect(getTickIntervalMs('normal', 5)).toBeLessThan(getTickIntervalMs('normal', 0));
    expect(getTickIntervalMs('normal', 500)).toBe(DIFFICULTY_SPEEDS.normal.minMs);
  });
});

describe('stepGame', () => {
  it('does not advance when status is not playing', () => {
    const idle = createInitialState({ status: 'idle' }, () => 0);
    expect(stepGame(idle)).toBe(idle);

    const paused = createInitialState({ status: 'paused' }, () => 0);
    expect(stepGame(paused)).toBe(paused);
  });

  it('consumes buffered directions one per tick and moves head forward', () => {
    const base = createInitialState({ status: 'playing', gridSize: 10 }, () => 0);
    const queued = queueDirection(queueDirection(base, 'up'), 'left');

    const tick1 = stepGame(queued, () => 0.99);
    expect(tick1.direction).toBe('up');
    expect(tick1.inputQueue).toEqual(['left']);
    expect(tick1.snake[0]).toEqual({ x: 5, y: 4 });

    const tick2 = stepGame(tick1, () => 0.99);
    expect(tick2.direction).toBe('left');
    expect(tick2.inputQueue).toEqual([]);
    expect(tick2.snake[0]).toEqual({ x: 4, y: 4 });
  });

  it('triggers crash gameover on classic wall impact and wraps in wrap mode', () => {
    const classicState: GameState = {
      ...createInitialState({ status: 'playing', gridSize: 6, wallMode: 'classic' }, () => 0),
      snake: [
        { x: 5, y: 2 },
        { x: 4, y: 2 },
        { x: 3, y: 2 },
      ],
      orange: { x: 0, y: 0 },
    };

    const crashed = stepGame(classicState, () => 0.99);
    expect(crashed.status).toBe('gameover');
    expect(crashed.lastEvent).toBe('crash');
    expect(crashed.lastEventPosition).toEqual({ x: 5, y: 2 });

    const wrapState: GameState = { ...classicState, wallMode: 'wrap' };
    const wrapped = stepGame(wrapState, () => 0.99);
    expect(wrapped.status).toBe('playing');
    expect(wrapped.snake[0]).toEqual({ x: 0, y: 2 });
    expect(wrapped.lastEvent).toBe('none');
  });

  it('detects self-collision while allowing movement into a vacated tail cell', () => {
    // 4-segment loop where tail at (2, 2) vacates as head moves into (2, 2)
    const vacatedTailState: GameState = {
      ...createInitialState({ status: 'playing', gridSize: 6 }, () => 0),
      snake: [
        { x: 3, y: 2 },
        { x: 3, y: 1 },
        { x: 2, y: 1 },
        { x: 2, y: 2 },
      ],
      direction: 'left',
      orange: { x: 0, y: 0 },
    };

    const safeMove = stepGame(vacatedTailState, () => 0.99);
    expect(safeMove.status).toBe('playing');
    expect(safeMove.snake[0]).toEqual({ x: 2, y: 2 });

    // 5-segment shape where head hits middle body segment at (2, 2)
    const selfHitState: GameState = {
      ...vacatedTailState,
      snake: [
        { x: 3, y: 2 },
        { x: 3, y: 1 },
        { x: 2, y: 1 },
        { x: 2, y: 2 },
        { x: 1, y: 2 },
      ],
    };

    const crashed = stepGame(selfHitState, () => 0.99);
    expect(crashed.status).toBe('gameover');
    expect(crashed.lastEvent).toBe('crash');
    expect(crashed.lastEventPosition).toEqual({ x: 2, y: 2 });
  });

  it('grows snake, increments score/highScore, and changes colorIndex on eating an orange', () => {
    const state: GameState = {
      ...createInitialState({ status: 'playing', gridSize: 8 }, () => 0),
      snake: [
        { x: 2, y: 2 },
        { x: 1, y: 2 },
        { x: 0, y: 2 },
      ],
      direction: 'right',
      orange: { x: 3, y: 2 },
    };

    const next = stepGame(state, () => 0.5);
    expect(next.score).toBe(1);
    expect(next.highScore).toBe(1);
    expect(next.colorIndex).toBe(1);
    expect(next.snake).toHaveLength(4);
    expect(next.lastEvent).toBe('eat_orange');
    expect(next.lastEventPosition).toEqual({ x: 3, y: 2 });
    expect(next.orange).not.toBeNull();
    expect(next.snake.some((seg) => pointsEqual(seg, next.orange!))).toBe(false);
  });

  it('deducts 1 point (clamped at 0), triggers fire breath, and keeps length on eating a chilli', () => {
    const baseState: GameState = {
      ...createInitialState({ status: 'playing', gridSize: 8 }, () => 0),
      snake: [
        { x: 2, y: 2 },
        { x: 1, y: 2 },
        { x: 0, y: 2 },
      ],
      direction: 'right',
      orange: { x: 7, y: 7 },
      chilli: { position: { x: 3, y: 2 }, ttlTicks: 10 },
      score: 2,
      highScore: 2,
      colorIndex: 2,
    };

    const ate = stepGame(baseState, () => 0.99);
    expect(ate.score).toBe(1);
    expect(ate.highScore).toBe(2);
    expect(ate.colorIndex).toBe(2);
    expect(ate.snake).toHaveLength(3);
    expect(ate.chilli).toBeNull();
    expect(ate.fireTicksRemaining).toBe(FIRE_BREATH_TICKS);
    expect(ate.lastEvent).toBe('eat_chilli');
    expect(ate.lastEventPosition).toEqual({ x: 3, y: 2 });

    // Fire ticks cool down on subsequent ticks
    const cooled = stepGame(ate, () => 0.99);
    expect(cooled.fireTicksRemaining).toBe(FIRE_BREATH_TICKS - 1);

    // Eating a chilli at score 0 keeps score clamped at 0
    const zeroScoreState: GameState = {
      ...baseState,
      score: 0,
      chilli: { position: { x: 3, y: 2 }, ttlTicks: 5 },
    };
    expect(stepGame(zeroScoreState, () => 0.99).score).toBe(0);
  });

  it('transitions to won when eating an orange fills the final grid cell', () => {
    // 5x5 board with 24 snake segments and 1 orange left at (0, 0)
    const snake: Point[] = [];
    for (let y = 0; y < 5; y += 1) {
      const xs = y % 2 === 0 ? [0, 1, 2, 3, 4] : [4, 3, 2, 1, 0];
      for (const x of xs) {
        if (!(x === 0 && y === 0)) {
          snake.push({ x, y });
        }
      }
    }
    // Head starts at (1, 0) moving left into the final cell (0, 0)
    expect(snake[0]).toEqual({ x: 1, y: 0 });

    const almostWon: GameState = {
      ...createInitialState({ status: 'playing', gridSize: 5 }, () => 0),
      snake,
      direction: 'left',
      orange: { x: 0, y: 0 },
      score: 20,
    };

    const won = stepGame(almostWon, () => 0);
    expect(won.status).toBe('won');
    expect(won.lastEvent).toBe('win');
    expect(won.orange).toBeNull();
    expect(won.snake).toHaveLength(25);
  });
});

describe('togglePause', () => {
  it('toggles only between playing and paused', () => {
    const playing = createInitialState({ status: 'playing' }, () => 0);
    const paused = togglePause(playing);
    expect(paused.status).toBe('paused');
    expect(togglePause(paused).status).toBe('playing');

    const idle = createInitialState({ status: 'idle' }, () => 0);
    expect(togglePause(idle).status).toBe('idle');
  });
});

describe('resetGame', () => {
  it('starts a clean run while preserving highScore, wallMode, and difficulty', () => {
    const finished: GameState = {
      ...createInitialState(
        { status: 'gameover', wallMode: 'wrap', difficulty: 'fast', highScore: 14 },
        () => 0,
      ),
      score: 9,
      colorIndex: 9,
      fireTicksRemaining: 4,
    };

    const reset = resetGame(finished, {}, () => 0);
    expect(reset.status).toBe('playing');
    expect(reset.score).toBe(0);
    expect(reset.colorIndex).toBe(0);
    expect(reset.fireTicksRemaining).toBe(0);
    expect(reset.highScore).toBe(14);
    expect(reset.wallMode).toBe('wrap');
    expect(reset.difficulty).toBe('fast');
  });
});
