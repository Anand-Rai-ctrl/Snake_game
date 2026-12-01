import { describe, expect, it } from 'vitest';
import { createInitialState, stepGame, type GameState } from './engine';
import {
  SNAKE_DESIGNS,
  createMultiplayerState,
  stepMultiplayerGame,
  type MultiplayerState,
} from './multiplayer';
import {
  SNAKE_PALETTES,
  computeCellMetrics,
  createCrashParticles,
  createEatParticles,
  createFireParticles,
  createVisualEffects,
  getSegmentColor,
  getSnakeDesignSpec,
  getSnakePalette,
  stepParticles,
  stepVisualEffects,
  triggerMultiplayerEvents,
  triggerVisualEvent,
} from './renderer';

describe('computeCellMetrics', () => {
  it('computes logical, HiDPI pixel, and cell dimensions', () => {
    const metrics = computeCellMetrics(480, 20, 2);
    expect(metrics).toEqual({
      logicalSize: 480,
      pixelSize: 960,
      dpr: 2,
      cellSize: 24,
    });
  });

  it('clamps dpr between 1 and 3 and rejects non-positive sizes', () => {
    expect(computeCellMetrics(400, 20, 0.5).dpr).toBe(1);
    expect(computeCellMetrics(400, 20, 5).dpr).toBe(3);
    expect(() => computeCellMetrics(0, 20, 1)).toThrow(RangeError);
    expect(() => computeCellMetrics(400, 0, 1)).toThrow(RangeError);
  });
});

describe('getSnakePalette', () => {
  it('cycles through distinct palettes as colorIndex increases', () => {
    const first = getSnakePalette(0);
    const second = getSnakePalette(1);
    const wrapped = getSnakePalette(SNAKE_PALETTES.length);

    expect(first.name).not.toBe(second.name);
    expect(wrapped).toEqual(first);
  });

  it('handles negative colorIndex safely', () => {
    expect(getSnakePalette(-1)).toEqual(SNAKE_PALETTES[SNAKE_PALETTES.length - 1]);
  });
});

describe('getSegmentColor', () => {
  it('returns head color for index 0 and interpolates along the body', () => {
    const palette = getSnakePalette(0);
    expect(getSegmentColor(palette, 0, 5)).toBe(palette.head);
    expect(getSegmentColor(palette, 2, 5)).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
    expect(getSegmentColor(palette, 4, 5)).not.toBe(palette.head);
  });
});

describe('particle spawners', () => {
  it('creates radial eat particles centered on the target cell', () => {
    const particles = createEatParticles({ x: 2, y: 3 }, 20, '#34d399', () => 0.5);
    expect(particles.length).toBeGreaterThan(0);
    expect(particles.every((p) => p.kind === 'eat' && p.life > 0)).toBe(true);
    expect(particles[0]!.x).toBe(50);
    expect(particles[0]!.y).toBe(70);
  });

  it('creates crash debris particles on impact', () => {
    const particles = createCrashParticles({ x: 1, y: 1 }, 24, () => 0.5);
    expect(particles.length).toBeGreaterThanOrEqual(20);
    expect(particles.every((p) => p.kind === 'crash' && p.life === p.maxLife)).toBe(true);
  });

  it('spawns directional fire particles shooting forward from the snake mouth', () => {
    const rightFire = createFireParticles({ x: 5, y: 5 }, 'right', 20, () => 0.5);
    expect(rightFire.length).toBeGreaterThan(0);
    expect(rightFire.every((p) => p.kind === 'fire' && p.vx > 0)).toBe(true);

    const upFire = createFireParticles({ x: 5, y: 5 }, 'up', 20, () => 0.5);
    expect(upFire.every((p) => p.vy < 0)).toBe(true);
  });
});

describe('stepParticles', () => {
  it('moves particles, reduces life, and prunes expired entries', () => {
    const initial = createEatParticles({ x: 1, y: 1 }, 20, '#34d399', () => 0.5);
    const moved = stepParticles(initial, 0.1);

    expect(moved).toHaveLength(initial.length);
    expect(moved[0]!.life).toBeLessThan(initial[0]!.life);
    expect(moved[0]!.x).not.toBe(initial[0]!.x);

    const expired = stepParticles(moved, 2.0);
    expect(expired).toEqual([]);
  });
});

describe('visual effects lifecycle', () => {
  it('triggers eat particles, shockwave, and head pulse on eat_orange', () => {
    const state: GameState = {
      ...createInitialState({ status: 'playing', gridSize: 8 }, () => 0),
      snake: [
        { x: 2, y: 2 },
        { x: 1, y: 2 },
        { x: 0, y: 2 },
      ],
      orange: { x: 3, y: 2 },
    };

    const next = stepGame(state, () => 0.99);
    const effects = createVisualEffects();
    triggerVisualEvent(effects, next, 24, () => 0.5);

    expect(effects.particles.length).toBeGreaterThan(0);
    expect(effects.shockwaveAlpha).toBeGreaterThan(0);
    expect(effects.eatPulse).toBe(1);
  });

  it('triggers crash shake, flash, and debris on crash and decays over time', () => {
    const state: GameState = {
      ...createInitialState({ status: 'playing', gridSize: 5, wallMode: 'classic' }, () => 0),
      snake: [
        { x: 4, y: 2 },
        { x: 3, y: 2 },
        { x: 2, y: 2 },
      ],
      orange: { x: 0, y: 0 },
    };

    const crashed = stepGame(state, () => 0.99);
    const effects = createVisualEffects();
    triggerVisualEvent(effects, crashed, 24, () => 0.5);

    expect(effects.shakeIntensity).toBeGreaterThan(0);
    expect(effects.flashAlpha).toBeGreaterThan(0);
    expect(effects.particles.some((p) => p.kind === 'crash')).toBe(true);

    stepVisualEffects(effects, crashed, 24, 1.0, () => 0.5);
    expect(effects.shakeIntensity).toBe(0);
    expect(effects.flashAlpha).toBe(0);
  });

  it('provides four visually distinct snake designs and triggers multiplayer effects', () => {
    const specs = SNAKE_DESIGNS.map((id) => getSnakeDesignSpec(id));
    expect(new Set(specs.map((s) => s.shape)).size).toBe(4);
    expect(new Set(specs.map((s) => s.headFeature)).size).toBe(4);
    expect(new Set(specs.map((s) => s.palette.head)).size).toBe(4);

    const base = createMultiplayerState(['P1', 'P2'], { gridSize: 12, status: 'playing' }, () => 0.99);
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
        base.players[1]!,
      ],
      oranges: [{ x: 5, y: 5 }],
    };

    const next = stepMultiplayerGame(custom, () => 0.99);
    const effects = createVisualEffects();
    triggerMultiplayerEvents(effects, next, 24, () => 0.5);
    expect(effects.particles.some((p) => p.kind === 'eat')).toBe(true);
  });
});
