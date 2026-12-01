/**
 * Serverless WebRTC peer-to-peer room networking powered by PeerJS.
 * Allows up to 4 players to host and join rooms on static hosts like Vercel.
 */

import Peer, { type DataConnection } from 'peerjs';
import type { Direction } from './engine';
import type { MultiplayerState } from './multiplayer';

export const ROOM_PEER_PREFIX = 'serpent-aa-room-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type NetworkMessage =
  | { readonly type: 'join_request'; readonly name: string }
  | {
      readonly type: 'welcome';
      readonly playerId: number;
      readonly roomCode: string;
      readonly state: MultiplayerState;
    }
  | { readonly type: 'state_sync'; readonly state: MultiplayerState }
  | { readonly type: 'input'; readonly playerId: number; readonly direction: Direction }
  | { readonly type: 'room_full'; readonly message: string }
  | { readonly type: 'error'; readonly message: string };

/** Generate a readable 6-character room code without ambiguous characters. */
export function generateRoomCode(rng: () => number = Math.random): string {
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    const idx = Math.floor(Math.min(Math.max(rng(), 0), 0.999999) * CODE_ALPHABET.length);
    out += CODE_ALPHABET[idx]!;
  }
  return out;
}

/** Normalize user-entered room codes by stripping whitespace/symbols and uppercasing. */
export function normalizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

/** Convert a short room code into the deterministic PeerJS host ID. */
export function roomCodeToPeerId(code: string): string {
  const normalized = normalizeRoomCode(code);
  if (!normalized) {
    throw new Error('Room code cannot be empty');
  }
  return `${ROOM_PEER_PREFIX}${normalized}`;
}

/** Type guard validating incoming peer data payloads. */
export function isValidNetworkMessage(candidate: unknown): candidate is NetworkMessage {
  if (typeof candidate !== 'object' || candidate === null) {
    return false;
  }

  const msg = candidate as Record<string, unknown>;
  switch (msg.type) {
    case 'join_request':
      return typeof msg.name === 'string';
    case 'welcome':
      return (
        typeof msg.playerId === 'number' &&
        typeof msg.roomCode === 'string' &&
        typeof msg.state === 'object' &&
        msg.state !== null
      );
    case 'state_sync':
      return typeof msg.state === 'object' && msg.state !== null;
    case 'input':
      return (
        typeof msg.playerId === 'number' &&
        (msg.direction === 'up' ||
          msg.direction === 'down' ||
          msg.direction === 'left' ||
          msg.direction === 'right')
      );
    case 'room_full':
    case 'error':
      return typeof msg.message === 'string';
    default:
      return false;
  }
}

export interface HostSession {
  readonly roomCode: string;
  broadcastState: (state: MultiplayerState) => void;
  destroy: () => void;
}

export interface HostCallbacks {
  readonly onReady: (roomCode: string) => void;
  readonly onGuestJoin: (
    playerName: string,
    accept: (assignedPlayerId: number, state: MultiplayerState) => void,
    rejectFull: () => void,
  ) => void;
  readonly onGuestInput: (playerId: number, direction: Direction) => void;
  readonly onError: (message: string) => void;
}

/**
 * Open a PeerJS host session for up to 4 players using a short room code.
 */
export function createHostSession(callbacks: HostCallbacks): HostSession {
  const roomCode = generateRoomCode();
  const peer = new Peer(roomCodeToPeerId(roomCode));
  const guestConnections = new Map<string, { conn: DataConnection; playerId: number }>();

  peer.on('open', () => {
    callbacks.onReady(roomCode);
  });

  peer.on('connection', (conn) => {
    conn.on('data', (raw) => {
      if (!isValidNetworkMessage(raw)) {
        return;
      }

      if (raw.type === 'join_request') {
        callbacks.onGuestJoin(
          raw.name,
          (assignedPlayerId, state) => {
            guestConnections.set(conn.peer, { conn, playerId: assignedPlayerId });
            conn.send({
              type: 'welcome',
              playerId: assignedPlayerId,
              roomCode,
              state,
            } satisfies NetworkMessage);
          },
          () => {
            conn.send({
              type: 'room_full',
              message: 'Room is already full (max 4 players).',
            } satisfies NetworkMessage);
            window.setTimeout(() => conn.close(), 150);
          },
        );
        return;
      }

      if (raw.type === 'input') {
        const mapped = guestConnections.get(conn.peer);
        if (mapped && mapped.playerId === raw.playerId) {
          callbacks.onGuestInput(raw.playerId, raw.direction);
        }
      }
    });

    conn.on('close', () => {
      guestConnections.delete(conn.peer);
    });
  });

  peer.on('error', (err) => {
    callbacks.onError(err.message || 'Unable to connect to signaling server.');
  });

  return {
    roomCode,
    broadcastState: (state) => {
      const payload: NetworkMessage = { type: 'state_sync', state };
      for (const { conn } of guestConnections.values()) {
        if (conn.open) {
          conn.send(payload);
        }
      }
    },
    destroy: () => {
      for (const { conn } of guestConnections.values()) {
        conn.close();
      }
      guestConnections.clear();
      peer.destroy();
    },
  };
}

export interface GuestSession {
  sendInput: (playerId: number, direction: Direction) => void;
  destroy: () => void;
}

export interface GuestCallbacks {
  readonly onWelcome: (playerId: number, state: MultiplayerState) => void;
  readonly onStateSync: (state: MultiplayerState) => void;
  readonly onError: (message: string) => void;
}

/**
 * Connect as a guest player to an existing host room code.
 */
export function createGuestSession(
  roomCode: string,
  playerName: string,
  callbacks: GuestCallbacks,
): GuestSession {
  const peer = new Peer();
  let hostConn: DataConnection | null = null;

  peer.on('open', () => {
    const conn = peer.connect(roomCodeToPeerId(roomCode), { reliable: true });
    hostConn = conn;

    conn.on('open', () => {
      conn.send({ type: 'join_request', name: playerName } satisfies NetworkMessage);
    });

    conn.on('data', (raw) => {
      if (!isValidNetworkMessage(raw)) {
        return;
      }

      if (raw.type === 'welcome') {
        callbacks.onWelcome(raw.playerId, raw.state);
      } else if (raw.type === 'state_sync') {
        callbacks.onStateSync(raw.state);
      } else if (raw.type === 'room_full' || raw.type === 'error') {
        callbacks.onError(raw.message);
      }
    });

    conn.on('close', () => {
      callbacks.onError('Disconnected from room host.');
    });

    conn.on('error', (err) => {
      callbacks.onError(err.message || 'Connection to host failed.');
    });
  });

  peer.on('error', (err) => {
    callbacks.onError(err.message || 'Could not reach room host.');
  });

  return {
    sendInput: (playerId, direction) => {
      if (hostConn && hostConn.open) {
        hostConn.send({ type: 'input', playerId, direction } satisfies NetworkMessage);
      }
    },
    destroy: () => {
      hostConn?.close();
      peer.destroy();
    },
  };
}
