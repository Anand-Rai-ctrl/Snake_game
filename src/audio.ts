/**
 * Lightweight Web Audio API sound synthesizer for Snake game events.
 * Uses zero external audio files and falls back gracefully if audio is unavailable.
 */

import type { GameEvent } from './engine';

export interface ToneSegment {
  readonly frequencyStart: number;
  readonly frequencyEnd: number;
  readonly durationSec: number;
  readonly delaySec: number;
  readonly waveform: OscillatorType;
  readonly gain: number;
}

export interface SoundSpec {
  readonly segments: readonly ToneSegment[];
}

export interface SoundController {
  isMuted: () => boolean;
  setMuted: (muted: boolean) => void;
  toggleMute: () => boolean;
  playEvent: (event: GameEvent) => void;
}

const SOUND_SPECS: Record<Exclude<GameEvent, 'none'>, SoundSpec> = {
  eat_orange: {
    segments: [
      {
        frequencyStart: 520,
        frequencyEnd: 780,
        durationSec: 0.08,
        delaySec: 0,
        waveform: 'sine',
        gain: 0.14,
      },
      {
        frequencyStart: 780,
        frequencyEnd: 1040,
        durationSec: 0.09,
        delaySec: 0.055,
        waveform: 'triangle',
        gain: 0.12,
      },
    ],
  },
  eat_chilli: {
    segments: [
      {
        frequencyStart: 680,
        frequencyEnd: 190,
        durationSec: 0.18,
        delaySec: 0,
        waveform: 'sawtooth',
        gain: 0.13,
      },
      {
        frequencyStart: 1120,
        frequencyEnd: 380,
        durationSec: 0.15,
        delaySec: 0.04,
        waveform: 'square',
        gain: 0.07,
      },
    ],
  },
  crash: {
    segments: [
      {
        frequencyStart: 210,
        frequencyEnd: 52,
        durationSec: 0.28,
        delaySec: 0,
        waveform: 'sawtooth',
        gain: 0.18,
      },
      {
        frequencyStart: 130,
        frequencyEnd: 38,
        durationSec: 0.32,
        delaySec: 0.03,
        waveform: 'triangle',
        gain: 0.16,
      },
    ],
  },
  win: {
    segments: [
      {
        frequencyStart: 523.25,
        frequencyEnd: 523.25,
        durationSec: 0.11,
        delaySec: 0,
        waveform: 'triangle',
        gain: 0.14,
      },
      {
        frequencyStart: 659.25,
        frequencyEnd: 659.25,
        durationSec: 0.11,
        delaySec: 0.09,
        waveform: 'triangle',
        gain: 0.14,
      },
      {
        frequencyStart: 783.99,
        frequencyEnd: 1046.5,
        durationSec: 0.22,
        delaySec: 0.18,
        waveform: 'sine',
        gain: 0.16,
      },
    ],
  },
};

/** Return the synthesized tone specification for a game event, or `null` for `'none'`. */
export function getSoundSpec(event: GameEvent): SoundSpec | null {
  if (event === 'none') {
    return null;
  }
  return SOUND_SPECS[event];
}

function resolveAudioContextCtor(): (new () => AudioContext) | null {
  if (typeof AudioContext !== 'undefined') {
    return AudioContext;
  }
  if (typeof window !== 'undefined') {
    const win = window as Window & { webkitAudioContext?: new () => AudioContext };
    return win.webkitAudioContext ?? null;
  }
  return null;
}

/**
 * Create a mutable-safe sound controller that lazily initializes `AudioContext`
 * on user interaction and fails silently if Web Audio is blocked.
 */
export function createSoundController(initialMuted = false): SoundController {
  let muted = initialMuted;
  let audioCtx: AudioContext | null = null;

  const ensureContext = (): AudioContext | null => {
    if (audioCtx) {
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    }

    const Ctor = resolveAudioContextCtor();
    if (!Ctor) {
      return null;
    }

    try {
      audioCtx = new Ctor();
      return audioCtx;
    } catch {
      return null;
    }
  };

  return {
    isMuted: () => muted,
    setMuted: (nextMuted: boolean) => {
      muted = nextMuted;
    },
    toggleMute: () => {
      muted = !muted;
      return muted;
    },
    playEvent: (event: GameEvent) => {
      if (muted) {
        return;
      }

      const spec = getSoundSpec(event);
      if (!spec) {
        return;
      }

      const ctx = ensureContext();
      if (!ctx) {
        return;
      }

      const now = ctx.currentTime;
      for (const seg of spec.segments) {
        const start = now + seg.delaySec;
        const end = start + seg.durationSec;

        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();

        osc.type = seg.waveform;
        osc.frequency.setValueAtTime(seg.frequencyStart, start);
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, seg.frequencyEnd), end);

        gainNode.gain.setValueAtTime(seg.gain, start);
        gainNode.gain.exponentialRampToValueAtTime(0.001, end);

        osc.connect(gainNode);
        gainNode.connect(ctx.destination);

        osc.start(start);
        osc.stop(end);
      }
    },
  };
}
