import { describe, expect, it } from 'vitest';
import { createSoundController, getSoundSpec } from './audio';

describe('getSoundSpec', () => {
  it('returns null for none and valid multi-segment specs for gameplay events', () => {
    expect(getSoundSpec('none')).toBeNull();

    const eat = getSoundSpec('eat_orange');
    const chilli = getSoundSpec('eat_chilli');
    const crash = getSoundSpec('crash');
    const win = getSoundSpec('win');

    expect(eat?.segments.length).toBeGreaterThan(0);
    expect(chilli?.segments.length).toBeGreaterThan(0);
    expect(crash?.segments.length).toBeGreaterThan(0);
    expect(win?.segments.length).toBeGreaterThan(0);

    // Crash sound sweeps downward into low frequencies; eat sweeps upward.
    expect(crash!.segments[0]!.frequencyEnd).toBeLessThan(crash!.segments[0]!.frequencyStart);
    expect(eat!.segments[0]!.frequencyEnd).toBeGreaterThan(eat!.segments[0]!.frequencyStart);
  });
});

describe('createSoundController', () => {
  it('tracks mute state and safely no-ops in environments without AudioContext', () => {
    const controller = createSoundController(false);
    expect(controller.isMuted()).toBe(false);

    expect(controller.toggleMute()).toBe(true);
    expect(controller.isMuted()).toBe(true);

    controller.setMuted(false);
    expect(controller.isMuted()).toBe(false);

    expect(() => controller.playEvent('eat_orange')).not.toThrow();
    expect(() => controller.playEvent('eat_chilli')).not.toThrow();
    expect(() => controller.playEvent('crash')).not.toThrow();
  });
});
