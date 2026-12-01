/**
 * Pure, framework-agnostic Snake game engine.
 * Manages grid state, input buffering, orange/chilli spawns, and tick simulation.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Direction = 'up' | 'down' | 'left' | 'right';
export type WallMode = 'classic' | 'wrap';
export type Difficulty = 'relaxed' | 'normal' | 'fast';
export type GameStatus = 'idle' | 'playing' | 'paused' | 'gameover' | 'won';
export type GameEvent = 'none' | 'eat_orange' | 'eat_chilli' | 'crash' | 'win';

export interface ChilliItem {
  readonly position: Point;
  readonly ttlTicks: number;
}

export interface GameState {
  readonly gridSize: number;
  readonly snake: readonly Point[];
  readonly direction: Direction;
  readonly inputQueue: readonly Direction[];
  readonly orange: Point | null;
  readonly chilli: ChilliItem | null;
  readonly score: number;
  readonly highScore: number;
  readonly colorIndex: number;
  readonly fireTicksRemaining: number;
  readonly lastEvent: GameEvent;
  readonly lastEventPosition: Point | null;
  readonly status: GameStatus;
  readonly wallMode: WallMode;
  readonly difficulty: Difficulty;
  readonly ticksElapsed: number;
}

export interface GameOptions {
  readonly gridSize?: number;
  readonly wallMode?: WallMode;
  readonly difficulty?: Difficulty;
  readonly highScore?: number;
  readonly status?: GameStatus;
}

export const DEFAULT_GRID_SIZE = 20;
export const MAX_INPUT_QUEUE = 2;
export const CHILLI_SPAWN_CHANCE = 0.14;
export const CHILLI_TTL_TICKS = 35;
export const FIRE_BREATH_TICKS = 8;

export const DIFFICULTY_SPEEDS: Record<
  Difficulty,
  { readonly baseMs: number; readonly minMs: number; readonly stepMs: number }
> = {
  relaxed: { baseMs: 170, minMs: 95, stepMs: 3 },
  normal: { baseMs: 130, minMs: 70, stepMs: 4 },
  fast: { baseMs: 95, minMs: 55, stepMs: 4 },
};

export const DIRECTION_DELTAS: Record<Direction, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const OPPOSITE_DIRECTION: Record<Direction, Direction> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

/** Return true when two grid coordinates refer to the same cell. */
export function pointsEqual(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

/**
 * Pick an unoccupied grid cell that is not in `occupied`.
 * Returns `null` when the entire grid is full.
 */
export function spawnFreeCell(
  gridSize: number,
  occupied: readonly Point[],
  rng: () => number = Math.random,
): Point | null {
  const occupiedKeys = new Set(occupied.map((p) => `${p.x},${p.y}`));
  const freeCells: Point[] = [];

  for (let y = 0; y < gridSize; y += 1) {
    for (let x = 0; x < gridSize; x += 1) {
      if (!occupiedKeys.has(`${x},${y}`)) {
        freeCells.push({ x, y });
      }
    }
  }

  if (freeCells.length === 0) {
    return null;
  }

  const clampedRng = Math.min(Math.max(rng(), 0), 0.999999999);
  const index = Math.floor(clampedRng * freeCells.length);
  return freeCells[index]!;
}

/**
 * Create a fresh Snake game state with a centered 3-segment snake,
 * Classic wall mode by default, and an initial orange on a free cell.
 */
export function createInitialState(
  options: GameOptions = {},
  rng: () => number = Math.random,
): GameState {
  const gridSize = options.gridSize ?? DEFAULT_GRID_SIZE;
  if (gridSize < 5) {
    throw new RangeError('gridSize must be at least 5');
  }

  const mid = Math.floor(gridSize / 2);
  const snake: Point[] = [
    { x: mid, y: mid },
    { x: mid - 1, y: mid },
    { x: mid - 2, y: mid },
  ];

  const orange = spawnFreeCell(gridSize, snake, rng);

  return {
    gridSize,
    snake,
    direction: 'right',
    inputQueue: [],
    orange,
    chilli: null,
    score: 0,
    highScore: options.highScore ?? 0,
    colorIndex: 0,
    fireTicksRemaining: 0,
    lastEvent: 'none',
    lastEventPosition: null,
    status: options.status ?? 'idle',
    wallMode: options.wallMode ?? 'classic',
    difficulty: options.difficulty ?? 'normal',
    ticksElapsed: 0,
  };
}

/** Return true when `a` and `b` are directly opposite (180-degree) directions. */
export function isOppositeDirection(a: Direction, b: Direction): boolean {
  return OPPOSITE_DIRECTION[a] === b;
}

/**
 * Buffer a player direction input (up to `MAX_INPUT_QUEUE`), rejecting
 * duplicate turns and immediate 180-degree reversals relative to the last
 * scheduled direction.
 */
export function queueDirection(state: GameState, nextDir: Direction): GameState {
  if (state.status !== 'playing' && state.status !== 'idle') {
    return state;
  }

  if (state.inputQueue.length >= MAX_INPUT_QUEUE) {
    return state;
  }

  const referenceDir =
    state.inputQueue.length > 0
      ? state.inputQueue[state.inputQueue.length - 1]!
      : state.direction;

  if (nextDir === referenceDir || isOppositeDirection(referenceDir, nextDir)) {
    return state;
  }

  return {
    ...state,
    inputQueue: [...state.inputQueue, nextDir],
  };
}

/**
 * Advance an active chilli's TTL or randomly drop a new chilli onto an
 * unoccupied cell (avoiding the snake and active orange).
 */
export function maybeSpawnChilli(
  gridSize: number,
  snake: readonly Point[],
  orange: Point | null,
  currentChilli: ChilliItem | null,
  rng: () => number = Math.random,
): ChilliItem | null {
  if (currentChilli !== null) {
    const nextTtl = currentChilli.ttlTicks - 1;
    return nextTtl > 0
      ? { position: currentChilli.position, ttlTicks: nextTtl }
      : null;
  }

  if (rng() >= CHILLI_SPAWN_CHANCE) {
    return null;
  }

  const occupied = orange ? [...snake, orange] : snake;
  const position = spawnFreeCell(gridSize, occupied, rng);
  return position ? { position, ttlTicks: CHILLI_TTL_TICKS } : null;
}

/**
 * Compute the tick duration in milliseconds for the given difficulty and score.
 * Speed increases gradually as score grows until reaching the preset minimum.
 */
export function getTickIntervalMs(difficulty: Difficulty, score: number): number {
  const { baseMs, minMs, stepMs } = DIFFICULTY_SPEEDS[difficulty];
  return Math.max(minMs, baseMs - Math.max(0, score) * stepMs);
}

function buildCrashState(
  state: GameState,
  direction: Direction,
  inputQueue: readonly Direction[],
  crashPosition: Point,
): GameState {
  return {
    ...state,
    direction,
    inputQueue,
    status: 'gameover',
    lastEvent: 'crash',
    lastEventPosition: crashPosition,
    fireTicksRemaining: 0,
  };
}

/**
 * Advance the game simulation by one discrete tick.
 * Handles buffered direction, wall/wrap rules, self-collisions,
 * orange eating (+1 score, growth, color shift), and chilli eating (-1 score, fire breath).
 */
export function stepGame(
  state: GameState,
  rng: () => number = Math.random,
): GameState {
  if (state.status !== 'playing') {
    return state;
  }

  const [queuedDir, ...remainingQueue] = state.inputQueue;
  const activeDirection = queuedDir ?? state.direction;
  const delta = DIRECTION_DELTAS[activeDirection];
  const currentHead = state.snake[0]!;

  let nextX = currentHead.x + delta.x;
  let nextY = currentHead.y + delta.y;

  const outOfBounds =
    nextX < 0 ||
    nextX >= state.gridSize ||
    nextY < 0 ||
    nextY >= state.gridSize;

  if (outOfBounds) {
    if (state.wallMode === 'classic') {
      return buildCrashState(state, activeDirection, remainingQueue, currentHead);
    }

    nextX = (nextX + state.gridSize) % state.gridSize;
    nextY = (nextY + state.gridSize) % state.gridSize;
  }

  const nextHead: Point = { x: nextX, y: nextY };
  const ateOrange =
    state.orange !== null && pointsEqual(nextHead, state.orange);
  const ateChilli =
    state.chilli !== null && pointsEqual(nextHead, state.chilli.position);

  // Tail vacates its cell unless the snake grows by eating an orange.
  const collisionSegments = ateOrange ? state.snake : state.snake.slice(0, -1);
  if (collisionSegments.some((seg) => pointsEqual(seg, nextHead))) {
    return buildCrashState(state, activeDirection, remainingQueue, nextHead);
  }

  const nextSnake = ateOrange
    ? [nextHead, ...state.snake]
    : [nextHead, ...state.snake.slice(0, -1)];

  const ticksElapsed = state.ticksElapsed + 1;
  const cooledFireTicks = Math.max(0, state.fireTicksRemaining - 1);

  if (ateOrange) {
    const nextScore = state.score + 1;
    const nextHighScore = Math.max(state.highScore, nextScore);
    const nextColorIndex = state.colorIndex + 1;

    const occupiedWithChilli = state.chilli
      ? [...nextSnake, state.chilli.position]
      : nextSnake;
    let nextOrange = spawnFreeCell(state.gridSize, occupiedWithChilli, rng);
    let activeChilli = state.chilli;

    // If only a chilli occupies the final free cell on the board, clear it for the orange.
    if (nextOrange === null && activeChilli !== null) {
      activeChilli = null;
      nextOrange = spawnFreeCell(state.gridSize, nextSnake, rng);
    }

    if (nextOrange === null) {
      return {
        ...state,
        snake: nextSnake,
        direction: activeDirection,
        inputQueue: remainingQueue,
        orange: null,
        chilli: null,
        score: nextScore,
        highScore: nextHighScore,
        colorIndex: nextColorIndex,
        fireTicksRemaining: cooledFireTicks,
        lastEvent: 'win',
        lastEventPosition: nextHead,
        status: 'won',
        ticksElapsed,
      };
    }

    const nextChilli = maybeSpawnChilli(
      state.gridSize,
      nextSnake,
      nextOrange,
      activeChilli,
      rng,
    );

    return {
      ...state,
      snake: nextSnake,
      direction: activeDirection,
      inputQueue: remainingQueue,
      orange: nextOrange,
      chilli: nextChilli,
      score: nextScore,
      highScore: nextHighScore,
      colorIndex: nextColorIndex,
      fireTicksRemaining: cooledFireTicks,
      lastEvent: 'eat_orange',
      lastEventPosition: nextHead,
      ticksElapsed,
    };
  }

  if (ateChilli) {
    return {
      ...state,
      snake: nextSnake,
      direction: activeDirection,
      inputQueue: remainingQueue,
      chilli: null,
      score: Math.max(0, state.score - 1),
      fireTicksRemaining: FIRE_BREATH_TICKS,
      lastEvent: 'eat_chilli',
      lastEventPosition: nextHead,
      ticksElapsed,
    };
  }

  const nextChilli = maybeSpawnChilli(
    state.gridSize,
    nextSnake,
    state.orange,
    state.chilli,
    rng,
  );

  return {
    ...state,
    snake: nextSnake,
    direction: activeDirection,
    inputQueue: remainingQueue,
    chilli: nextChilli,
    fireTicksRemaining: cooledFireTicks,
    lastEvent: 'none',
    lastEventPosition: null,
    ticksElapsed,
  };
}

/** Toggle between `'playing'` and `'paused'` without altering other statuses. */
export function togglePause(state: GameState): GameState {
  if (state.status === 'playing') {
    return { ...state, status: 'paused' };
  }
  if (state.status === 'paused') {
    return { ...state, status: 'playing' };
  }
  return state;
}

/**
 * Reset the game for a fresh run while preserving high score, grid size,
 * wall mode, and difficulty unless overridden.
 */
export function resetGame(
  state: GameState,
  overrides: Pick<GameOptions, 'wallMode' | 'difficulty' | 'highScore' | 'status'> = {},
  rng: () => number = Math.random,
): GameState {
  return createInitialState(
    {
      gridSize: state.gridSize,
      wallMode: overrides.wallMode ?? state.wallMode,
      difficulty: overrides.difficulty ?? state.difficulty,
      highScore: overrides.highScore ?? state.highScore,
      status: overrides.status ?? 'playing',
    },
    rng,
  );
}
