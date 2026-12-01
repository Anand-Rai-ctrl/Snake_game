/**
 * Multiplayer Snake simulation engine supporting 2 to 4 players
 * with distinct snake designs, simultaneous movement, and shared items.
 */

import {
  DIRECTION_DELTAS,
  FIRE_BREATH_TICKS,
  MAX_INPUT_QUEUE,
  isOppositeDirection,
  maybeSpawnChilli,
  pointsEqual,
  spawnFreeCell,
  type ChilliItem,
  type Difficulty,
  type Direction,
  type Point,
  type WallMode,
} from './engine';

export type SnakeDesignId = 'viper' | 'dragon' | 'cobra' | 'frostbot';

export const SNAKE_DESIGNS: readonly SnakeDesignId[] = [
  'viper',
  'dragon',
  'cobra',
  'frostbot',
];

export const MULTIPLAYER_GRID_SIZE = 24;
export const MAX_PLAYERS = 4;
export const MULTIPLAYER_ORANGE_COUNT = 2;

export interface MultiplayerPlayer {
  readonly id: number;
  readonly name: string;
  readonly design: SnakeDesignId;
  readonly snake: readonly Point[];
  readonly direction: Direction;
  readonly inputQueue: readonly Direction[];
  readonly score: number;
  readonly alive: boolean;
  readonly colorShift: number;
  readonly fireTicksRemaining: number;
}

export interface MultiplayerEvent {
  readonly playerId: number;
  readonly event: 'eat_orange' | 'eat_chilli' | 'crash';
  readonly position: Point;
}

export type MultiplayerStatus = 'lobby' | 'playing' | 'paused' | 'finished';

export interface MultiplayerState {
  readonly gridSize: number;
  readonly players: readonly MultiplayerPlayer[];
  readonly oranges: readonly Point[];
  readonly chilli: ChilliItem | null;
  readonly wallMode: WallMode;
  readonly difficulty: Difficulty;
  readonly status: MultiplayerStatus;
  readonly winnerIds: readonly number[];
  readonly events: readonly MultiplayerEvent[];
  readonly ticksElapsed: number;
}

export interface MultiplayerPlayerInput {
  readonly name: string;
  readonly design?: SnakeDesignId;
}

export interface MultiplayerOptions {
  readonly gridSize?: number;
  readonly wallMode?: WallMode;
  readonly difficulty?: Difficulty;
  readonly status?: MultiplayerStatus;
}

/**
 * Pick `preferred` design if not already claimed by another player;
 * otherwise return the first unclaimed design from `SNAKE_DESIGNS`.
 */
export function pickAvailableDesign(
  takenDesigns: readonly SnakeDesignId[],
  preferred?: SnakeDesignId,
): SnakeDesignId {
  const taken = new Set(takenDesigns);
  if (preferred && !taken.has(preferred)) {
    return preferred;
  }
  return SNAKE_DESIGNS.find((d) => !taken.has(d)) ?? SNAKE_DESIGNS[0]!;
}

function getCornerSpawn(
  slotIndex: number,
  gridSize: number,
): { readonly snake: readonly Point[]; readonly direction: Direction } {
  const max = gridSize - 1;
  switch (slotIndex) {
    case 0:
      return {
        snake: [
          { x: 4, y: 3 },
          { x: 3, y: 3 },
          { x: 2, y: 3 },
        ],
        direction: 'right',
      };
    case 1:
      return {
        snake: [
          { x: max - 4, y: max - 3 },
          { x: max - 3, y: max - 3 },
          { x: max - 2, y: max - 3 },
        ],
        direction: 'left',
      };
    case 2:
      return {
        snake: [
          { x: max - 3, y: 4 },
          { x: max - 3, y: 3 },
          { x: max - 3, y: 2 },
        ],
        direction: 'down',
      };
    default:
      return {
        snake: [
          { x: 3, y: max - 4 },
          { x: 3, y: max - 3 },
          { x: 3, y: max - 2 },
        ],
        direction: 'up',
      };
  }
}

function createPlayerSlot(
  slotIndex: number,
  rawName: string,
  gridSize: number,
  design: SnakeDesignId,
): MultiplayerPlayer {
  const spawn = getCornerSpawn(slotIndex, gridSize);
  const trimmed = rawName.trim().slice(0, 16);
  return {
    id: slotIndex + 1,
    name: trimmed.length > 0 ? trimmed : `Player ${slotIndex + 1}`,
    design,
    snake: spawn.snake,
    direction: spawn.direction,
    inputQueue: [],
    score: 0,
    alive: true,
    colorShift: 0,
    fireTicksRemaining: 0,
  };
}

function collectOccupiedCells(
  players: readonly MultiplayerPlayer[],
  oranges: readonly Point[],
  chilli: ChilliItem | null,
): Point[] {
  const occupied: Point[] = [];
  for (const player of players) {
    if (player.alive) {
      occupied.push(...player.snake);
    }
  }
  occupied.push(...oranges);
  if (chilli) {
    occupied.push(chilli.position);
  }
  return occupied;
}

/**
 * Create a new multiplayer arena state for 1 to 4 players with distinct designs
 * and corner spawns.
 */
export function createMultiplayerState(
  playerInputs: readonly (string | MultiplayerPlayerInput)[],
  options: MultiplayerOptions = {},
  rng: () => number = Math.random,
): MultiplayerState {
  if (playerInputs.length < 1 || playerInputs.length > MAX_PLAYERS) {
    throw new RangeError(`playerInputs must have between 1 and ${MAX_PLAYERS} entries`);
  }

  const gridSize = options.gridSize ?? MULTIPLAYER_GRID_SIZE;
  if (gridSize < 12) {
    throw new RangeError('Multiplayer gridSize must be at least 12');
  }

  const takenDesigns: SnakeDesignId[] = [];
  const players = playerInputs.map((entry, idx) => {
    const rawName = typeof entry === 'string' ? entry : entry.name;
    const preferred = typeof entry === 'string' ? undefined : entry.design;
    const design = pickAvailableDesign(takenDesigns, preferred);
    takenDesigns.push(design);
    return createPlayerSlot(idx, rawName, gridSize, design);
  });

  const oranges: Point[] = [];
  for (let i = 0; i < MULTIPLAYER_ORANGE_COUNT; i += 1) {
    const cell = spawnFreeCell(
      gridSize,
      collectOccupiedCells(players, oranges, null),
      rng,
    );
    if (cell) {
      oranges.push(cell);
    }
  }

  return {
    gridSize,
    players,
    oranges,
    chilli: null,
    wallMode: options.wallMode ?? 'classic',
    difficulty: options.difficulty ?? 'normal',
    status: options.status ?? 'lobby',
    winnerIds: [],
    events: [],
    ticksElapsed: 0,
  };
}

/**
 * Add another player into an open lobby slot (up to `MAX_PLAYERS = 4`).
 * Returns `null` if the lobby is full or no longer in `'lobby'` status.
 */
export function addMultiplayerPlayer(
  state: MultiplayerState,
  name: string,
  preferredDesign?: SnakeDesignId,
): MultiplayerState | null {
  if (state.status !== 'lobby' || state.players.length >= MAX_PLAYERS) {
    return null;
  }

  const nextSlot = state.players.length;
  const taken = state.players.map((p) => p.design);
  const design = pickAvailableDesign(taken, preferredDesign);
  const newPlayer = createPlayerSlot(nextSlot, name, state.gridSize, design);

  return {
    ...state,
    players: [...state.players, newPlayer],
  };
}

/**
 * Change a player's snake design while in the lobby, rejecting designs
 * already claimed by another player so every snake remains visually distinct.
 */
export function setPlayerDesign(
  state: MultiplayerState,
  playerId: number,
  design: SnakeDesignId,
): MultiplayerState {
  if (state.status !== 'lobby') {
    return state;
  }

  const targetIndex = state.players.findIndex((p) => p.id === playerId);
  if (targetIndex === -1) {
    return state;
  }

  const takenByOther = state.players.some(
    (p) => p.id !== playerId && p.design === design,
  );
  if (takenByOther) {
    return state;
  }

  const updated = [...state.players];
  updated[targetIndex] = { ...updated[targetIndex]!, design };
  return { ...state, players: updated };
}

/**
 * Queue a directional turn for a specific player, enforcing the 2-turn buffer
 * and rejecting 180-degree reversals.
 */
export function queuePlayerDirection(
  state: MultiplayerState,
  playerId: number,
  nextDir: Direction,
): MultiplayerState {
  if (state.status !== 'playing') {
    return state;
  }

  const index = state.players.findIndex((p) => p.id === playerId);
  if (index === -1) {
    return state;
  }

  const player = state.players[index]!;
  if (!player.alive || player.inputQueue.length >= MAX_INPUT_QUEUE) {
    return state;
  }

  const refDir =
    player.inputQueue.length > 0
      ? player.inputQueue[player.inputQueue.length - 1]!
      : player.direction;

  if (nextDir === refDir || isOppositeDirection(refDir, nextDir)) {
    return state;
  }

  const updatedPlayers = [...state.players];
  updatedPlayers[index] = {
    ...player,
    inputQueue: [...player.inputQueue, nextDir],
  };

  return {
    ...state,
    players: updatedPlayers,
  };
}

function determineWinners(players: readonly MultiplayerPlayer[]): number[] {
  const alive = players.filter((p) => p.alive);
  if (alive.length === 1) {
    return [alive[0]!.id];
  }

  const pool = alive.length > 0 ? alive : players;
  const topScore = Math.max(...pool.map((p) => p.score));
  return pool.filter((p) => p.score === topScore).map((p) => p.id);
}

/**
 * Advance all alive players simultaneously by one simulation tick.
 */
export function stepMultiplayerGame(
  state: MultiplayerState,
  rng: () => number = Math.random,
): MultiplayerState {
  if (state.status !== 'playing') {
    return state;
  }

  interface PlannedMove {
    readonly player: MultiplayerPlayer;
    readonly activeDirection: Direction;
    readonly remainingQueue: readonly Direction[];
    readonly nextHead: Point | null;
    readonly hitWall: boolean;
    readonly ateOrangeIndex: number;
    readonly ateChilli: boolean;
  }

  const plans = new Map<number, PlannedMove>();

  for (const player of state.players) {
    if (!player.alive) {
      continue;
    }

    const [queued, ...restQueue] = player.inputQueue;
    const activeDir = queued ?? player.direction;
    const delta = DIRECTION_DELTAS[activeDir];
    const head = player.snake[0]!;

    let nextX = head.x + delta.x;
    let nextY = head.y + delta.y;

    const outOfBounds =
      nextX < 0 ||
      nextX >= state.gridSize ||
      nextY < 0 ||
      nextY >= state.gridSize;

    if (outOfBounds && state.wallMode === 'classic') {
      plans.set(player.id, {
        player,
        activeDirection: activeDir,
        remainingQueue: restQueue,
        nextHead: null,
        hitWall: true,
        ateOrangeIndex: -1,
        ateChilli: false,
      });
      continue;
    }

    if (outOfBounds) {
      nextX = (nextX + state.gridSize) % state.gridSize;
      nextY = (nextY + state.gridSize) % state.gridSize;
    }

    const nextHead: Point = { x: nextX, y: nextY };
    const ateOrangeIndex = state.oranges.findIndex((o) => pointsEqual(o, nextHead));
    const ateChilli =
      state.chilli !== null && pointsEqual(state.chilli.position, nextHead);

    plans.set(player.id, {
      player,
      activeDirection: activeDir,
      remainingQueue: restQueue,
      nextHead,
      hitWall: false,
      ateOrangeIndex,
      ateChilli,
    });
  }

  // Count how many alive snakes are trying to enter each cell (head-to-head check).
  const headTargets = new Map<string, number>();
  for (const plan of plans.values()) {
    if (!plan.nextHead) {
      continue;
    }
    const key = `${plan.nextHead.x},${plan.nextHead.y}`;
    headTargets.set(key, (headTargets.get(key) ?? 0) + 1);
  }

  // Build occupied body cell set across all alive snakes (tails vacate unless growing).
  const bodyCells = new Set<string>();
  for (const player of state.players) {
    if (!player.alive) {
      continue;
    }
    const plan = plans.get(player.id)!;
    const segments =
      plan.ateOrangeIndex !== -1 ? player.snake : player.snake.slice(0, -1);
    for (const seg of segments) {
      bodyCells.add(`${seg.x},${seg.y}`);
    }
  }

  const events: MultiplayerEvent[] = [];
  const eatenOrangeIndices = new Set<number>();
  let chilliWasEaten = false;

  const nextPlayers: MultiplayerPlayer[] = state.players.map((player) => {
    if (!player.alive) {
      return player;
    }

    const plan = plans.get(player.id)!;
    if (plan.hitWall || !plan.nextHead) {
      events.push({
        playerId: player.id,
        event: 'crash',
        position: player.snake[0]!,
      });
      return {
        ...player,
        direction: plan.activeDirection,
        inputQueue: plan.remainingQueue,
        alive: false,
        fireTicksRemaining: 0,
      };
    }

    const targetKey = `${plan.nextHead.x},${plan.nextHead.y}`;
    const headOnCollision = (headTargets.get(targetKey) ?? 0) > 1;
    const bodyCollision = bodyCells.has(targetKey);

    if (headOnCollision || bodyCollision) {
      events.push({
        playerId: player.id,
        event: 'crash',
        position: plan.nextHead,
      });
      return {
        ...player,
        direction: plan.activeDirection,
        inputQueue: plan.remainingQueue,
        alive: false,
        fireTicksRemaining: 0,
      };
    }

    const cooledFire = Math.max(0, player.fireTicksRemaining - 1);

    if (plan.ateOrangeIndex !== -1) {
      eatenOrangeIndices.add(plan.ateOrangeIndex);
      events.push({
        playerId: player.id,
        event: 'eat_orange',
        position: plan.nextHead,
      });
      return {
        ...player,
        snake: [plan.nextHead, ...player.snake],
        direction: plan.activeDirection,
        inputQueue: plan.remainingQueue,
        score: player.score + 1,
        colorShift: player.colorShift + 1,
        fireTicksRemaining: cooledFire,
      };
    }

    if (plan.ateChilli) {
      chilliWasEaten = true;
      events.push({
        playerId: player.id,
        event: 'eat_chilli',
        position: plan.nextHead,
      });
      return {
        ...player,
        snake: [plan.nextHead, ...player.snake.slice(0, -1)],
        direction: plan.activeDirection,
        inputQueue: plan.remainingQueue,
        score: Math.max(0, player.score - 1),
        fireTicksRemaining: FIRE_BREATH_TICKS,
      };
    }

    return {
      ...player,
      snake: [plan.nextHead, ...player.snake.slice(0, -1)],
      direction: plan.activeDirection,
      inputQueue: plan.remainingQueue,
      fireTicksRemaining: cooledFire,
    };
  });

  // Keep `MULTIPLAYER_ORANGE_COUNT` oranges populated on unoccupied cells.
  const nextOranges = state.oranges.filter((_, idx) => !eatenOrangeIndices.has(idx));
  const activeChilliBase = chilliWasEaten ? null : state.chilli;

  while (nextOranges.length < MULTIPLAYER_ORANGE_COUNT) {
    const occupied = collectOccupiedCells(nextPlayers, nextOranges, activeChilliBase);
    const fresh = spawnFreeCell(state.gridSize, occupied, rng);
    if (!fresh) {
      break;
    }
    nextOranges.push(fresh);
  }

  const occupiedAlive = nextPlayers.flatMap((p) => (p.alive ? p.snake : []));
  const nextChilli = maybeSpawnChilli(
    state.gridSize,
    occupiedAlive,
    nextOranges[0] ?? null,
    activeChilliBase,
    rng,
  );

  const aliveCount = nextPlayers.filter((p) => p.alive).length;
  const shouldFinish =
    nextPlayers.length >= 2 ? aliveCount <= 1 : aliveCount === 0;

  return {
    ...state,
    players: nextPlayers,
    oranges: nextOranges,
    chilli: nextChilli,
    status: shouldFinish ? 'finished' : 'playing',
    winnerIds: shouldFinish ? determineWinners(nextPlayers) : [],
    events,
    ticksElapsed: state.ticksElapsed + 1,
  };
}
