import { describe, expect, it } from 'vitest';
import { createMultiplayerState } from './multiplayer';
import {
  ROOM_PEER_PREFIX,
  generateRoomCode,
  isValidNetworkMessage,
  normalizeRoomCode,
  roomCodeToPeerId,
} from './network';

describe('room code helpers', () => {
  it('generates 6-character alphanumeric room codes without ambiguous glyphs', () => {
    const code = generateRoomCode(() => 0.25);
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
  });

  it('normalizes user room input and builds deterministic peer IDs', () => {
    expect(normalizeRoomCode(' snk-42a! ')).toBe('SNK42A');
    expect(roomCodeToPeerId('ab-12')).toBe(`${ROOM_PEER_PREFIX}AB12`);
    expect(() => roomCodeToPeerId('---')).toThrow();
  });
});

describe('isValidNetworkMessage', () => {
  it('validates known protocol payloads and rejects malformed objects', () => {
    const state = createMultiplayerState(['Host'], { status: 'lobby' }, () => 0);

    expect(
      isValidNetworkMessage({
        type: 'join_request',
        name: 'Ada',
        preferredDesign: 'dragon',
      }),
    ).toBe(true);
    expect(
      isValidNetworkMessage({
        type: 'select_design',
        playerId: 2,
        design: 'frostbot',
      }),
    ).toBe(true);
    expect(
      isValidNetworkMessage({ type: 'welcome', playerId: 2, roomCode: 'ABC234', state }),
    ).toBe(true);
    expect(isValidNetworkMessage({ type: 'input', playerId: 2, direction: 'up' })).toBe(true);
    expect(isValidNetworkMessage({ type: 'room_full', message: 'Full' })).toBe(true);

    expect(
      isValidNetworkMessage({ type: 'select_design', playerId: 2, design: 'unknown' }),
    ).toBe(false);
    expect(isValidNetworkMessage({ type: 'input', playerId: 2, direction: 'diag' })).toBe(false);
    expect(isValidNetworkMessage({ type: 'unknown' })).toBe(false);
    expect(isValidNetworkMessage(null)).toBe(false);
  });
});
