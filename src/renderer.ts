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
  if (!eventCell || state.lastEvent === 'none') {
    return;
  }

  const center = cellCenter(eventCell, cellSize);

  if (state.lastEvent === 'eat_orange') {
    const palette = getSnakePalette(state.colorIndex);
    effects.particles.push(...createEatParticles(eventCell, cellSize, palette.head, rng));
    effects.shockwaveCenter = center;
    effects.shockwaveRadius = cellSize * 0.35;
    effects.shockwaveMaxRadius = cellSize * 2.2;
    effects.shockwaveAlpha = 0.75;
    effects.shockwaveColor = palette.head;
    effects.eatPulse = 1;
    return;
  }

  if (state.lastEvent === 'eat_chilli') {
    const head = state.snake[0] ?? eventCell;
    effects.particles.push(...createFireParticles(head, state.direction, cellSize, rng));
    effects.shakeIntensity = Math.max(effects.shakeIntensity, cellSize * 0.16);
    effects.flashAlpha = 0.22;
    effects.flashColor = '#f97316';
    return;
  }

  if (state.lastEvent === 'crash') {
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
 * Render the complete Snake frame onto a HiDPI `<canvas>`.
 */
export function renderGame(
  canvas: HTMLCanvasElement,
  state: GameState,
  effects: VisualEffects,
  displaySize: number,
  dpr: number,
  timeMs: number,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  const metrics = computeCellMetrics(displaySize, state.gridSize, dpr);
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

  drawBoard(ctx, metrics.logicalSize, state.gridSize, metrics.cellSize);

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
