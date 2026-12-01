/**
 * HiDPI Canvas renderer, color palettes, and particle/animation effects
 * for the Snake game.
 */

import {
  DIRECTION_DELTAS,
  type ChilliItem,
  type Direction,
  type GameState,
  type Point,
} from './engine';
import type {
  MultiplayerPlayer,
  MultiplayerState,
  SnakeDesignId,
} from './multiplayer';

export interface CanvasMetrics {
  readonly logicalSize: number;
  readonly pixelSize: number;
  readonly dpr: number;
  readonly cellSize: number;
}

export type ParticleKind = 'eat' | 'crash' | 'fire';

export interface Particle {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly color: string;
  readonly life: number;
  readonly maxLife: number;
  readonly kind: ParticleKind;
}

export interface SnakePalette {
  readonly name: string;
  readonly head: string;
  readonly mid: string;
  readonly tail: string;
  readonly glow: string;
  readonly eye: string;
  readonly pupil: string;
}

export const SNAKE_PALETTES: readonly SnakePalette[] = [
  {
    name: 'Emerald Pulse',
    head: '#34d399',
    mid: '#10b981',
    tail: '#047857',
    glow: 'rgba(52, 211, 153, 0.45)',
    eye: '#f8fafc',
    pupil: '#06281e',
  },
  {
    name: 'Cyber Cyan',
    head: '#38bdf8',
    mid: '#06b6d4',
    tail: '#0e7490',
    glow: 'rgba(56, 189, 248, 0.45)',
    eye: '#f8fafc',
    pupil: '#082f49',
  },
  {
    name: 'Electric Violet',
    head: '#c084fc',
    mid: '#a855f7',
    tail: '#6d28d9',
    glow: 'rgba(192, 132, 252, 0.45)',
    eye: '#faf5ff',
    pupil: '#2e1065',
  },
  {
    name: 'Solar Gold',
    head: '#fbbf24',
    mid: '#f59e0b',
    tail: '#b45309',
    glow: 'rgba(251, 191, 36, 0.45)',
    eye: '#fffbeb',
    pupil: '#451a03',
  },
  {
    name: 'Rose Neon',
    head: '#fb7185',
    mid: '#f43f5e',
    tail: '#be123c',
    glow: 'rgba(251, 113, 133, 0.45)',
    eye: '#fff1f2',
    pupil: '#4c0519',
  },
  {
    name: 'Aurora Lime',
    head: '#a3e635',
    mid: '#65a30d',
    tail: '#3f6212',
    glow: 'rgba(163, 230, 53, 0.45)',
    eye: '#f7fee7',
    pupil: '#1a2e05',
  },
];

/**
 * Compute logical and physical HiDPI pixel metrics for a square game board.
 */
export function computeCellMetrics(
  displaySize: number,
  gridSize: number,
  dpr = 1,
): CanvasMetrics {
  if (displaySize <= 0 || gridSize <= 0) {
    throw new RangeError('displaySize and gridSize must be positive');
  }

  const safeDpr = Math.min(Math.max(dpr, 1), 3);
  const logicalSize = Math.round(displaySize);
  const pixelSize = Math.round(logicalSize * safeDpr);

  return {
    logicalSize,
    pixelSize,
    dpr: safeDpr,
    cellSize: logicalSize / gridSize,
  };
}

/**
 * Select the active snake color palette for a given `colorIndex`,
 * wrapping smoothly across all curated palettes.
 */
export function getSnakePalette(colorIndex: number): SnakePalette {
  const len = SNAKE_PALETTES.length;
  const normalized = ((Math.floor(colorIndex) % len) + len) % len;
  return SNAKE_PALETTES[normalized]!;
}

function parseHex(hex: string): readonly [number, number, number] {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

/**
 * Interpolate a body segment color along the active palette's head -> mid -> tail gradient.
 */
export function getSegmentColor(
  palette: SnakePalette,
  segmentIndex: number,
  totalSegments: number,
): string {
  if (totalSegments <= 1 || segmentIndex <= 0) {
    return palette.head;
  }

  const t = Math.min(Math.max(segmentIndex / (totalSegments - 1), 0), 1);
  const [fromHex, toHex, localT] =
    t < 0.5 ? [palette.head, palette.mid, t * 2] : [palette.mid, palette.tail, (t - 0.5) * 2];

  const [r1, g1, b1] = parseHex(fromHex);
  const [r2, g2, b2] = parseHex(toHex);

  return `rgb(${lerpChannel(r1, r2, localT)}, ${lerpChannel(g1, g2, localT)}, ${lerpChannel(b1, b2, localT)})`;
}

function cellCenter(cell: Point, cellSize: number): Point {
  return {
    x: (cell.x + 0.5) * cellSize,
    y: (cell.y + 0.5) * cellSize,
  };
}

function createRadialBurst(
  cell: Point,
  cellSize: number,
  count: number,
  colors: readonly string[],
  kind: Exclude<ParticleKind, 'fire'>,
  speedRange: readonly [number, number],
  maxLife: number,
  rng: () => number,
): Particle[] {
  const origin = cellCenter(cell, cellSize);
  const [minSpeed, maxSpeed] = speedRange;
  const particles: Particle[] = [];

  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + (rng() - 0.5) * 0.45;
    const speed = (minSpeed + rng() * (maxSpeed - minSpeed)) * cellSize;
    const life = maxLife * (0.65 + rng() * 0.35);

    particles.push({
      x: origin.x,
      y: origin.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: Math.max(2, cellSize * (0.1 + rng() * 0.12)),
      color: colors[i % colors.length]!,
      life,
      maxLife: life,
      kind,
    });
  }

  return particles;
}

/**
 * Spawn celebratory burst particles when the snake eats an orange.
 */
export function createEatParticles(
  cell: Point,
  cellSize: number,
  accentColor: string,
  rng: () => number = Math.random,
): Particle[] {
  return createRadialBurst(
    cell,
    cellSize,
    14,
    ['#fb923c', '#fdba74', '#fde047', accentColor],
    'eat',
    [2.4, 5.5],
    0.48,
    rng,
  );
}

/**
 * Spawn impact debris particles when the snake crashes into a wall or itself.
 */
export function createCrashParticles(
  cell: Point,
  cellSize: number,
  rng: () => number = Math.random,
): Particle[] {
  return createRadialBurst(
    cell,
    cellSize,
    22,
    ['#ef4444', '#f97316', '#fde047', '#f8fafc'],
    'crash',
    [3.0, 7.5],
    0.65,
    rng,
  );
}

/**
 * Spawn directional flame and ember particles shooting from the snake's mouth
 * after eating a chilli.
 */
export function createFireParticles(
  head: Point,
  direction: Direction,
  cellSize: number,
  rng: () => number = Math.random,
): Particle[] {
  const delta = DIRECTION_DELTAS[direction];
  const center = cellCenter(head, cellSize);
  const mouthX = center.x + delta.x * cellSize * 0.44;
  const mouthY = center.y + delta.y * cellSize * 0.44;
  const baseAngle = Math.atan2(delta.y, delta.x);
  const flameColors = ['#fef08a', '#fbbf24', '#fb923c', '#ef4444'];
  const particles: Particle[] = [];

  for (let i = 0; i < 12; i += 1) {
    const spread = (rng() - 0.5) * 0.72;
    const angle = baseAngle + spread;
    const speed = (4.5 + rng() * 5.0) * cellSize;
    const life = 0.24 + rng() * 0.18;

    particles.push({
      x: mouthX,
      y: mouthY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: Math.max(2.2, cellSize * (0.14 + rng() * 0.14)),
      color: flameColors[i % flameColors.length]!,
      life,
      maxLife: life,
      kind: 'fire',
    });
  }

  return particles;
}

/**
 * Advance particle positions, apply velocity damping, and prune expired particles.
 */
export function stepParticles(
  particles: readonly Particle[],
  dtSeconds: number,
): Particle[] {
  if (dtSeconds <= 0 || particles.length === 0) {
    return [...particles];
  }

  const damping = Math.pow(0.18, dtSeconds);
  const next: Particle[] = [];

  for (const p of particles) {
    const remainingLife = p.life - dtSeconds;
    if (remainingLife <= 0) {
      continue;
    }

    next.push({
      ...p,
      x: p.x + p.vx * dtSeconds,
      y: p.y + p.vy * dtSeconds,
      vx: p.vx * damping,
      vy: p.vy * damping,
      life: remainingLife,
    });
  }

  return next;
}

export interface VisualEffects {
  particles: Particle[];
  shakeIntensity: number;
  shockwaveCenter: Point | null;
  shockwaveRadius: number;
  shockwaveMaxRadius: number;
  shockwaveAlpha: number;
  shockwaveColor: string;
  flashAlpha: number;
  flashColor: string;
  eatPulse: number;
}

/** Create an empty visual effects container. */
export function createVisualEffects(): VisualEffects {
  return {
    particles: [],
    shakeIntensity: 0,
    shockwaveCenter: null,
    shockwaveRadius: 0,
    shockwaveMaxRadius: 0,
    shockwaveAlpha: 0,
    shockwaveColor: '#fb923c',
    flashAlpha: 0,
    flashColor: '#ef4444',
    eatPulse: 0,
  };
}

export interface SnakeDesignSpec {
  readonly id: SnakeDesignId;
  readonly label: string;
  readonly palette: SnakePalette;
  readonly accent: string;
  readonly shape: 'capsule' | 'diamond' | 'beaded' | 'chamfer';
  readonly headFeature: 'horns' | 'crest' | 'hood' | 'visor';
}

export const SNAKE_DESIGN_SPECS: Record<SnakeDesignId, SnakeDesignSpec> = {
  viper: {
    id: 'viper',
    label: 'Cyber Viper',
    palette: SNAKE_PALETTES[0]!,
    accent: '#a7f3d0',
    shape: 'capsule',
    headFeature: 'horns',
  },
  dragon: {
    id: 'dragon',
    label: 'Solar Dragon',
    palette: {
      name: 'Solar Dragon',
      head: '#fbbf24',
      mid: '#f97316',
      tail: '#b91c1c',
      glow: 'rgba(251, 191, 36, 0.5)',
      eye: '#fef3c7',
      pupil: '#450a0a',
    },
    accent: '#fde68a',
    shape: 'diamond',
    headFeature: 'crest',
  },
  cobra: {
    id: 'cobra',
    label: 'Plasma Cobra',
    palette: {
      name: 'Plasma Cobra',
      head: '#e879f9',
      mid: '#a855f7',
      tail: '#5b21b6',
      glow: 'rgba(232, 121, 249, 0.5)',
      eye: '#fdf4ff',
      pupil: '#3b0764',
    },
    accent: '#f5d0fe',
    shape: 'beaded',
    headFeature: 'hood',
  },
  frostbot: {
    id: 'frostbot',
    label: 'Frost Bot',
    palette: {
      name: 'Frost Bot',
      head: '#7dd3fc',
      mid: '#0ea5e9',
      tail: '#1e40af',
      glow: 'rgba(125, 211, 252, 0.5)',
      eye: '#e0f2fe',
      pupil: '#0c4a6e',
    },
    accent: '#e0f2fe',
    shape: 'chamfer',
    headFeature: 'visor',
  },
};

/** Return the distinct visual design spec for a multiplayer snake slot. */
export function getSnakeDesignSpec(design: SnakeDesignId): SnakeDesignSpec {
  return SNAKE_DESIGN_SPECS[design];
}

function triggerSingleVisual(
  effects: VisualEffects,
  event: 'eat_orange' | 'eat_chilli' | 'crash',
  eventCell: Point,
  head: Point,
  direction: Direction,
  accentColor: string,
  cellSize: number,
  rng: () => number,
): void {
  const center = cellCenter(eventCell, cellSize);

  if (event === 'eat_orange') {
    effects.particles.push(...createEatParticles(eventCell, cellSize, accentColor, rng));
    effects.shockwaveCenter = center;
    effects.shockwaveRadius = cellSize * 0.35;
    effects.shockwaveMaxRadius = cellSize * 2.2;
    effects.shockwaveAlpha = 0.75;
    effects.shockwaveColor = accentColor;
    effects.eatPulse = 1;
    return;
  }

  if (event === 'eat_chilli') {
    effects.particles.push(...createFireParticles(head, direction, cellSize, rng));
    effects.shakeIntensity = Math.max(effects.shakeIntensity, cellSize * 0.16);
    effects.flashAlpha = 0.22;
    effects.flashColor = '#f97316';
    return;
  }

  effects.particles.push(...createCrashParticles(eventCell, cellSize, rng));
  effects.shakeIntensity = cellSize * 0.42;
  effects.shockwaveCenter = center;
  effects.shockwaveRadius = cellSize * 0.3;
  effects.shockwaveMaxRadius = cellSize * 3.8;
  effects.shockwaveAlpha = 0.9;
  effects.shockwaveColor = '#ef4444';
  effects.flashAlpha = 0.35;
  effects.flashColor = '#ef4444';
}

/**
 * Trigger particles, shockwaves, and screen-shake in response to the latest
 * discrete `GameState.lastEvent`.
 */
export function triggerVisualEvent(
  effects: VisualEffects,
  state: GameState,
  cellSize: number,
  rng: () => number = Math.random,
): void {
  const eventCell = state.lastEventPosition ?? state.snake[0];
  if (!eventCell || state.lastEvent === 'none' || state.lastEvent === 'win') {
    return;
  }

  const palette = getSnakePalette(state.colorIndex);
  triggerSingleVisual(
    effects,
    state.lastEvent,
    eventCell,
    state.snake[0] ?? eventCell,
    state.direction,
    palette.head,
    cellSize,
    rng,
  );
}

/**
 * Trigger visual effects for every multiplayer event produced on the latest tick.
 */
export function triggerMultiplayerEvents(
  effects: VisualEffects,
  state: MultiplayerState,
  cellSize: number,
  rng: () => number = Math.random,
): void {
  for (const ev of state.events) {
    const player = state.players.find((p) => p.id === ev.playerId);
    if (!player) {
      continue;
    }
    const spec = getSnakeDesignSpec(player.design);
    triggerSingleVisual(
      effects,
      ev.event,
      ev.position,
      player.snake[0] ?? ev.position,
      player.direction,
      spec.palette.head,
      cellSize,
      rng,
    );
  }
}

/**
 * Advance all ongoing animations (particles, fire-breath stream, shockwaves,
 * screen-shake decay, and head eat-pulse) by `dtSeconds`.
 */
export function stepVisualEffects(
  effects: VisualEffects,
  state: GameState,
  cellSize: number,
  dtSeconds: number,
  rng: () => number = Math.random,
): void {
  if (dtSeconds <= 0) {
    return;
  }

  if (state.status === 'playing' && state.fireTicksRemaining > 0 && state.snake.length > 0) {
    // Emit a steady stream of embers while fire breath is active.
    if (rng() < Math.min(1, dtSeconds * 24)) {
      effects.particles.push(
        ...createFireParticles(state.snake[0]!, state.direction, cellSize, rng).slice(0, 4),
      );
    }
  }

  effects.particles = stepParticles(effects.particles, dtSeconds);
  effects.shakeIntensity = Math.max(0, effects.shakeIntensity - cellSize * 1.4 * dtSeconds);
  effects.flashAlpha = Math.max(0, effects.flashAlpha - 0.9 * dtSeconds);
  effects.eatPulse = Math.max(0, effects.eatPulse - 3.6 * dtSeconds);

  if (effects.shockwaveAlpha > 0) {
    effects.shockwaveRadius += cellSize * 8.5 * dtSeconds;
    effects.shockwaveAlpha = Math.max(0, effects.shockwaveAlpha - 1.9 * dtSeconds);
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function drawBoard(
  ctx: CanvasRenderingContext2D,
  logicalSize: number,
  gridSize: number,
  cellSize: number,
): void {
  const bg = ctx.createRadialGradient(
    logicalSize * 0.5,
    logicalSize * 0.45,
    logicalSize * 0.08,
    logicalSize * 0.5,
    logicalSize * 0.5,
    logicalSize * 0.78,
  );
  bg.addColorStop(0, '#0f172a');
  bg.addColorStop(1, '#060a14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, logicalSize, logicalSize);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < gridSize; i += 1) {
    const pos = Math.round(i * cellSize) + 0.5;
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, logicalSize);
    ctx.moveTo(0, pos);
    ctx.lineTo(logicalSize, pos);
  }
  ctx.stroke();

  ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
  for (let y = 1; y < gridSize; y += 2) {
    for (let x = 1; x < gridSize; x += 2) {
      ctx.beginPath();
      ctx.arc(x * cellSize, y * cellSize, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawOrange(
  ctx: CanvasRenderingContext2D,
  orange: Point,
  cellSize: number,
  timeMs: number,
): void {
  const center = cellCenter(orange, cellSize);
  const pulse = 1 + Math.sin(timeMs * 0.006) * 0.08;
  const radius = cellSize * 0.36 * pulse;

  ctx.save();
  ctx.shadowColor = 'rgba(251, 146, 60, 0.65)';
  ctx.shadowBlur = cellSize * 0.6;

  const grad = ctx.createRadialGradient(
    center.x - radius * 0.3,
    center.y - radius * 0.3,
    radius * 0.15,
    center.x,
    center.y,
    radius,
  );
  grad.addColorStop(0, '#fed7aa');
  grad.addColorStop(0.45, '#fb923c');
  grad.addColorStop(1, '#c2410c');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(center.x, center.y + cellSize * 0.03, radius, 0, Math.PI * 2);
  ctx.fill();

  // Stem & leaf
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = Math.max(1.5, cellSize * 0.08);
  ctx.beginPath();
  ctx.moveTo(center.x, center.y - radius * 0.72);
  ctx.lineTo(center.x + cellSize * 0.04, center.y - radius * 1.08);
  ctx.stroke();

  ctx.fillStyle = '#4ade80';
  ctx.beginPath();
  ctx.ellipse(
    center.x + cellSize * 0.12,
    center.y - radius * 0.92,
    cellSize * 0.12,
    cellSize * 0.06,
    -0.5,
    0,
    Math.PI * 2,
  );
  ctx.fill();
  ctx.restore();
}

function drawChilli(
  ctx: CanvasRenderingContext2D,
  chilli: ChilliItem,
  cellSize: number,
  timeMs: number,
): void {
  const center = cellCenter(chilli.position, cellSize);
  const pulse = 1 + Math.sin(timeMs * 0.01) * 0.1;
  const scale = cellSize * 0.38 * pulse;

  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(-0.35);

  ctx.shadowColor = 'rgba(239, 68, 68, 0.75)';
  ctx.shadowBlur = cellSize * 0.65;

  const grad = ctx.createLinearGradient(-scale, -scale, scale, scale);
  grad.addColorStop(0, '#fca5a5');
  grad.addColorStop(0.35, '#ef4444');
  grad.addColorStop(1, '#991b1b');

  // Curved chilli body
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(-scale * 0.25, -scale * 0.65);
  ctx.quadraticCurveTo(scale * 0.75, -scale * 0.2, scale * 0.35, scale * 0.9);
  ctx.quadraticCurveTo(-scale * 0.4, scale * 0.35, -scale * 0.25, -scale * 0.65);
  ctx.closePath();
  ctx.fill();

  // Green stem cap
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#22c55e';
  ctx.lineWidth = Math.max(1.8, cellSize * 0.09);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-scale * 0.22, -scale * 0.65);
  ctx.quadraticCurveTo(-scale * 0.35, -scale * 0.98, -scale * 0.05, -scale * 1.05);
  ctx.stroke();

  ctx.restore();
}

function drawFireCone(
  ctx: CanvasRenderingContext2D,
  head: Point,
  direction: Direction,
  cellSize: number,
  fireTicksRemaining: number,
  timeMs: number,
): void {
  if (fireTicksRemaining <= 0) {
    return;
  }

  const center = cellCenter(head, cellSize);
  const delta = DIRECTION_DELTAS[direction];
  const angle = Math.atan2(delta.y, delta.x);
  const flicker = 0.88 + Math.sin(timeMs * 0.04) * 0.16;
  const length = cellSize * (1.55 + Math.min(1, fireTicksRemaining / 6) * 0.65) * flicker;
  const spread = cellSize * 0.55 * flicker;

  ctx.save();
  ctx.translate(center.x + delta.x * cellSize * 0.42, center.y + delta.y * cellSize * 0.42);
  ctx.rotate(angle);

  const grad = ctx.createLinearGradient(0, 0, length, 0);
  grad.addColorStop(0, 'rgba(254, 240, 138, 0.95)');
  grad.addColorStop(0.45, 'rgba(251, 146, 60, 0.78)');
  grad.addColorStop(1, 'rgba(239, 68, 68, 0)');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, -cellSize * 0.12);
  ctx.quadraticCurveTo(length * 0.55, -spread * 0.9, length, 0);
  ctx.quadraticCurveTo(length * 0.55, spread * 0.9, 0, cellSize * 0.12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSnake(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  palette: SnakePalette,
  cellSize: number,
  eatPulse: number,
  timeMs: number,
): void {
  const total = state.snake.length;
  if (total === 0) {
    return;
  }

  if (state.fireTicksRemaining > 0) {
    drawFireCone(
      ctx,
      state.snake[0]!,
      state.direction,
      cellSize,
      state.fireTicksRemaining,
      timeMs,
    );
  }

  for (let i = total - 1; i >= 0; i -= 1) {
    const seg = state.snake[i]!;
    const isHead = i === 0;
    const progress = total > 1 ? i / (total - 1) : 0;
    const baseInset = cellSize * (0.06 + progress * 0.12);
    const pulseBoost = isHead ? eatPulse * cellSize * 0.08 : 0;
    const size = Math.max(4, cellSize - baseInset * 2 + pulseBoost * 2);
    const x = seg.x * cellSize + baseInset - pulseBoost;
    const y = seg.y * cellSize + baseInset - pulseBoost;

    ctx.save();
    if (isHead) {
      ctx.shadowColor = palette.glow;
      ctx.shadowBlur = cellSize * 0.55;
    }

    ctx.fillStyle = getSegmentColor(palette, i, total);
    drawRoundedRect(ctx, x, y, size, size, size * (isHead ? 0.38 : 0.34));
    ctx.fill();
    ctx.restore();
  }

  drawSnakeEyes(
    ctx,
    state.snake[0]!,
    state.direction,
    palette,
    cellSize,
    state.status === 'gameover',
  );
}

function drawSnakeEyes(
  ctx: CanvasRenderingContext2D,
  head: Point,
  direction: Direction,
  palette: SnakePalette,
  cellSize: number,
  crashed: boolean,
): void {
  const center = cellCenter(head, cellSize);
  const delta = DIRECTION_DELTAS[direction];
  const perp = { x: -delta.y, y: delta.x };
  const forward = cellSize * 0.16;
  const side = cellSize * 0.18;
  const eyeRadius = Math.max(2, cellSize * 0.11);

  const eyes = [
    {
      x: center.x + delta.x * forward + perp.x * side,
      y: center.y + delta.y * forward + perp.y * side,
    },
    {
      x: center.x + delta.x * forward - perp.x * side,
      y: center.y + delta.y * forward - perp.y * side,
    },
  ];

  for (const eye of eyes) {
    if (crashed) {
      const r = eyeRadius * 0.9;
      ctx.strokeStyle = palette.eye;
      ctx.lineWidth = Math.max(1.5, cellSize * 0.07);
      ctx.beginPath();
      ctx.moveTo(eye.x - r, eye.y - r);
      ctx.lineTo(eye.x + r, eye.y + r);
      ctx.moveTo(eye.x + r, eye.y - r);
      ctx.lineTo(eye.x - r, eye.y + r);
      ctx.stroke();
      continue;
    }

    ctx.fillStyle = palette.eye;
    ctx.beginPath();
    ctx.arc(eye.x, eye.y, eyeRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = palette.pupil;
    ctx.beginPath();
    ctx.arc(
      eye.x + delta.x * eyeRadius * 0.3,
      eye.y + delta.y * eyeRadius * 0.3,
      eyeRadius * 0.55,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
}

function drawEffectsOverlay(
  ctx: CanvasRenderingContext2D,
  effects: VisualEffects,
  logicalSize: number,
): void {
  if (effects.shockwaveCenter && effects.shockwaveAlpha > 0) {
    ctx.save();
    ctx.globalAlpha = effects.shockwaveAlpha;
    ctx.strokeStyle = effects.shockwaveColor;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(
      effects.shockwaveCenter.x,
      effects.shockwaveCenter.y,
      effects.shockwaveRadius,
      0,
      Math.PI * 2,
    );
    ctx.stroke();
    ctx.restore();
  }

  for (const p of effects.particles) {
    const alpha = Math.max(0, p.life / p.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = p.color;
    ctx.shadowBlur = p.kind === 'fire' ? 10 : 6;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius * (0.45 + alpha * 0.55), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  if (effects.flashAlpha > 0) {
    ctx.save();
    ctx.globalAlpha = effects.flashAlpha;
    ctx.fillStyle = effects.flashColor;
    ctx.fillRect(0, 0, logicalSize, logicalSize);
    ctx.restore();
  }
}

/**
 * Advance ongoing visual effects for multiplayer snakes (including active fire breath).
 */
export function stepMultiplayerVisualEffects(
  effects: VisualEffects,
  state: MultiplayerState,
  cellSize: number,
  dtSeconds: number,
  rng: () => number = Math.random,
): void {
  if (dtSeconds <= 0) {
    return;
  }

  if (state.status === 'playing' && rng() < Math.min(1, dtSeconds * 24)) {
    for (const player of state.players) {
      if (player.alive && player.fireTicksRemaining > 0 && player.snake.length > 0) {
        effects.particles.push(
          ...createFireParticles(player.snake[0]!, player.direction, cellSize, rng).slice(0, 3),
        );
      }
    }
  }

  effects.particles = stepParticles(effects.particles, dtSeconds);
  effects.shakeIntensity = Math.max(0, effects.shakeIntensity - cellSize * 1.4 * dtSeconds);
  effects.flashAlpha = Math.max(0, effects.flashAlpha - 0.9 * dtSeconds);
  effects.eatPulse = Math.max(0, effects.eatPulse - 3.6 * dtSeconds);

  if (effects.shockwaveAlpha > 0) {
    effects.shockwaveRadius += cellSize * 8.5 * dtSeconds;
    effects.shockwaveAlpha = Math.max(0, effects.shockwaveAlpha - 1.9 * dtSeconds);
  }
}

function drawDiamondSegment(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfSize: number,
): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - halfSize);
  ctx.lineTo(cx + halfSize, cy);
  ctx.lineTo(cx, cy + halfSize);
  ctx.lineTo(cx - halfSize, cy);
  ctx.closePath();
}

function drawChamferSegment(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  cut: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + size - cut, y);
  ctx.lineTo(x + size, y + cut);
  ctx.lineTo(x + size, y + size - cut);
  ctx.lineTo(x + size - cut, y + size);
  ctx.lineTo(x + cut, y + size);
  ctx.lineTo(x, y + size - cut);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
}

function drawHeadFeature(
  ctx: CanvasRenderingContext2D,
  head: Point,
  direction: Direction,
  spec: SnakeDesignSpec,
  cellSize: number,
  crashed: boolean,
): void {
  const center = cellCenter(head, cellSize);
  const delta = DIRECTION_DELTAS[direction];
  const angle = Math.atan2(delta.y, delta.x);

  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(angle);

  if (spec.headFeature === 'crest') {
    // Golden dragon horns sweeping backward
    ctx.fillStyle = spec.accent;
    ctx.beginPath();
    ctx.moveTo(-cellSize * 0.1, -cellSize * 0.28);
    ctx.lineTo(-cellSize * 0.56, -cellSize * 0.44);
    ctx.lineTo(-cellSize * 0.28, -cellSize * 0.12);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(-cellSize * 0.1, cellSize * 0.28);
    ctx.lineTo(-cellSize * 0.56, cellSize * 0.44);
    ctx.lineTo(-cellSize * 0.28, cellSize * 0.12);
    ctx.closePath();
    ctx.fill();
  } else if (spec.headFeature === 'hood') {
    // Flared plasma cobra hood behind the head
    ctx.fillStyle = 'rgba(232, 121, 249, 0.35)';
    ctx.beginPath();
    ctx.ellipse(-cellSize * 0.12, 0, cellSize * 0.26, cellSize * 0.52, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (spec.headFeature === 'horns') {
    // Sleek cyber viper whiskers/fins
    ctx.strokeStyle = spec.accent;
    ctx.lineWidth = Math.max(1.5, cellSize * 0.08);
    ctx.beginPath();
    ctx.moveTo(cellSize * 0.05, -cellSize * 0.34);
    ctx.lineTo(-cellSize * 0.35, -cellSize * 0.42);
    ctx.moveTo(cellSize * 0.05, cellSize * 0.34);
    ctx.lineTo(-cellSize * 0.35, cellSize * 0.42);
    ctx.stroke();
  } else if (spec.headFeature === 'visor' && !crashed) {
    // FrostBot glowing visor bar + dual antennae
    ctx.strokeStyle = spec.accent;
    ctx.lineWidth = Math.max(1.5, cellSize * 0.07);
    ctx.beginPath();
    ctx.moveTo(-cellSize * 0.22, -cellSize * 0.25);
    ctx.lineTo(-cellSize * 0.48, -cellSize * 0.36);
    ctx.moveTo(-cellSize * 0.22, cellSize * 0.25);
    ctx.lineTo(-cellSize * 0.48, cellSize * 0.36);
    ctx.stroke();

    ctx.fillStyle = '#fef08a';
    drawRoundedRect(ctx, cellSize * 0.08, -cellSize * 0.26, cellSize * 0.14, cellSize * 0.52, 3);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.restore();
  drawSnakeEyes(ctx, head, direction, spec.palette, cellSize, crashed);
}

function drawStyledMultiplayerSnake(
  ctx: CanvasRenderingContext2D,
  player: MultiplayerPlayer,
  cellSize: number,
  timeMs: number,
): void {
  const total = player.snake.length;
  if (total === 0) {
    return;
  }

  const spec = getSnakeDesignSpec(player.design);

  ctx.save();
  if (!player.alive) {
    ctx.globalAlpha = 0.28;
  }

  if (player.alive && player.fireTicksRemaining > 0) {
    drawFireCone(
      ctx,
      player.snake[0]!,
      player.direction,
      cellSize,
      player.fireTicksRemaining,
      timeMs,
    );
  }

  for (let i = total - 1; i >= 0; i -= 1) {
    const seg = player.snake[i]!;
    const isHead = i === 0;
    const progress = total > 1 ? i / (total - 1) : 0;
    const inset = cellSize * (0.06 + progress * 0.12);
    const size = Math.max(4, cellSize - inset * 2);
    const x = seg.x * cellSize + inset;
    const y = seg.y * cellSize + inset;
    const center = cellCenter(seg, cellSize);
    const fill = getSegmentColor(spec.palette, i, total);

    ctx.save();
    if (isHead && player.alive) {
      ctx.shadowColor = spec.palette.glow;
      ctx.shadowBlur = cellSize * 0.55;
    }

    ctx.fillStyle = fill;

    if (spec.shape === 'diamond') {
      drawDiamondSegment(ctx, center.x, center.y, size * 0.58);
      ctx.fill();
      if (i > 0 && i % 2 === 0) {
        ctx.fillStyle = spec.accent;
        drawDiamondSegment(ctx, center.x, center.y, size * 0.22);
        ctx.fill();
      }
    } else if (spec.shape === 'beaded') {
      ctx.beginPath();
      ctx.arc(center.x, center.y, size * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = spec.accent;
      ctx.beginPath();
      ctx.arc(center.x, center.y, size * 0.18, 0, Math.PI * 2);
      ctx.fill();
    } else if (spec.shape === 'chamfer') {
      drawChamferSegment(ctx, x, y, size, size * 0.26);
      ctx.fill();
      ctx.strokeStyle = spec.accent;
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      drawRoundedRect(ctx, x, y, size, size, size * (isHead ? 0.4 : 0.34));
      ctx.fill();
      if (i > 0) {
        ctx.fillStyle = spec.accent;
        drawRoundedRect(
          ctx,
          center.x - size * 0.14,
          center.y - size * 0.14,
          size * 0.28,
          size * 0.28,
          3,
        );
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawHeadFeature(
    ctx,
    player.snake[0]!,
    player.direction,
    spec,
    cellSize,
    !player.alive,
  );

  // Subtle player badge above head showing player name
  if (player.alive) {
    const headCenter = cellCenter(player.snake[0]!, cellSize);
    const label = player.name.slice(0, 7);
    ctx.font = `700 ${Math.max(9, Math.round(cellSize * 0.4))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.fillStyle = spec.accent;
    ctx.fillText(label, headCenter.x, headCenter.y - cellSize * 0.58);
  }

  ctx.restore();
}

function prepareFrame(
  canvas: HTMLCanvasElement,
  gridSize: number,
  effects: VisualEffects,
  displaySize: number,
  dpr: number,
  timeMs: number,
): { ctx: CanvasRenderingContext2D; metrics: CanvasMetrics } | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }

  const metrics = computeCellMetrics(displaySize, gridSize, dpr);
  if (canvas.width !== metrics.pixelSize || canvas.height !== metrics.pixelSize) {
    canvas.width = metrics.pixelSize;
    canvas.height = metrics.pixelSize;
  }

  ctx.save();
  ctx.setTransform(metrics.dpr, 0, 0, metrics.dpr, 0, 0);

  if (effects.shakeIntensity > 0.2) {
    const shakeX = Math.sin(timeMs * 0.09) * effects.shakeIntensity;
    const shakeY = Math.cos(timeMs * 0.11) * effects.shakeIntensity;
    ctx.translate(shakeX, shakeY);
  }

  drawBoard(ctx, metrics.logicalSize, gridSize, metrics.cellSize);
  return { ctx, metrics };
}

/**
 * Render the complete Solo Snake frame onto a HiDPI `<canvas>`.
 */
export function renderGame(
  canvas: HTMLCanvasElement,
  state: GameState,
  effects: VisualEffects,
  displaySize: number,
  dpr: number,
  timeMs: number,
): void {
  const frame = prepareFrame(canvas, state.gridSize, effects, displaySize, dpr, timeMs);
  if (!frame) {
    return;
  }
  const { ctx, metrics } = frame;

  if (state.orange) {
    drawOrange(ctx, state.orange, metrics.cellSize, timeMs);
  }
  if (state.chilli) {
    drawChilli(ctx, state.chilli, metrics.cellSize, timeMs);
  }

  const palette = getSnakePalette(state.colorIndex);
  drawSnake(ctx, state, palette, metrics.cellSize, effects.eatPulse, timeMs);
  drawEffectsOverlay(ctx, effects, metrics.logicalSize);

  ctx.restore();
}

/**
 * Render the 2–4 player arena frame with each player's distinct snake design.
 */
export function renderMultiplayerGame(
  canvas: HTMLCanvasElement,
  state: MultiplayerState,
  effects: VisualEffects,
  displaySize: number,
  dpr: number,
  timeMs: number,
): void {
  const frame = prepareFrame(canvas, state.gridSize, effects, displaySize, dpr, timeMs);
  if (!frame) {
    return;
  }
  const { ctx, metrics } = frame;

  for (const orange of state.oranges) {
    drawOrange(ctx, orange, metrics.cellSize, timeMs);
  }
  if (state.chilli) {
    drawChilli(ctx, state.chilli, metrics.cellSize, timeMs);
  }

  // Draw eliminated snakes underneath active snakes.
  for (const player of state.players) {
    if (!player.alive) {
      drawStyledMultiplayerSnake(ctx, player, metrics.cellSize, timeMs);
    }
  }
  for (const player of state.players) {
    if (player.alive) {
      drawStyledMultiplayerSnake(ctx, player, metrics.cellSize, timeMs);
    }
  }

  drawEffectsOverlay(ctx, effects, metrics.logicalSize);
  ctx.restore();
}
