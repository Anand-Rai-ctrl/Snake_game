/**
 * Serverless WebRTC peer-to-peer room networking powered by PeerJS.
 * Allows up to 4 players to host and join rooms on static hosts like Vercel.
 */

import Peer, { type DataConnection } from 'peerjs';
import type { Direction } from './engine';
import {
  SNAKE_DESIGNS,
  type MultiplayerState,
  type SnakeDesignId,
} from './multiplayer';

export const ROOM_PEER_PREFIX = 'serpent-aa-room-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const PEER_OPTIONS = {
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ],
  },
};

export type NetworkMessage =
  | {
      readonly type: 'join_request';
      readonly name: string;
      readonly preferredDesign?: SnakeDesignId;
    }
  | {
      readonly type: 'welcome';
      readonly playerId: number;
      readonly roomCode: string;
      readonly state: MultiplayerState;
    }
  | { readonly type: 'state_sync'; readonly state: MultiplayerState }
  | { readonly type: 'input'; readonly playerId: number; readonly direction: Direction }
  | {
      readonly type: 'select_design';
      readonly playerId: number;
      readonly design: SnakeDesignId;
    }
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

function isSnakeDesignId(value: unknown): value is SnakeDesignId {
  return typeof value === 'string' && (SNAKE_DESIGNS as readonly string[]).includes(value);
}

/** Type guard validating incoming peer data payloads. */
export function isValidNetworkMessage(candidate: unknown): candidate is NetworkMessage {
  if (typeof candidate !== 'object' || candidate === null) {
    return false;
  }

  const msg = candidate as Record<string, unknown>;
  switch (msg.type) {
    case 'join_request':
      return (
        typeof msg.name === 'string' &&
        (msg.preferredDesign === undefined || isSnakeDesignId(msg.preferredDesign))
      );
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
    case 'select_design':
      return typeof msg.playerId === 'number' && isSnakeDesignId(msg.design);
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
    preferredDesign: SnakeDesignId | undefined,
    accept: (assignedPlayerId: number, state: MultiplayerState) => void,
    rejectFull: () => void,
  ) => void;
  readonly onGuestInput: (playerId: number, direction: Direction) => void;
  readonly onGuestSelectDesign: (playerId: number, design: SnakeDesignId) => void;
  readonly onError: (message: string) => void;
}

/**
 * Open a PeerJS host session for up to 4 players using a short room code.
 */
export function createHostSession(callbacks: HostCallbacks): HostSession {
  const roomCode = generateRoomCode();
  const peer = new Peer(roomCodeToPeerId(roomCode), PEER_OPTIONS);

  interface PeerRecord {
    readonly conn: DataConnection;
    readonly pending: NetworkMessage[];
    playerId: number | null;
    joined: boolean;
  }

  const connections = new Map<string, PeerRecord>();

  const sendSafe = (record: PeerRecord, payload: NetworkMessage): void => {
    if (record.conn.open) {
      record.conn.send(payload);
    } else {
      record.pending.push(payload);
    }
  };

  const flushPending = (record: PeerRecord): void => {
    if (!record.conn.open || record.pending.length === 0) {
      return;
    }
    while (record.pending.length > 0 && record.conn.open) {
      record.conn.send(record.pending.shift()!);
    }
  };

  const handleJoin = (
    record: PeerRecord,
    name: string,
    preferredDesign?: SnakeDesignId,
  ): void => {
    if (record.joined) {
      return;
    }
    record.joined = true;

    callbacks.onGuestJoin(
      name,
      preferredDesign,
      (assignedPlayerId, state) => {
        record.playerId = assignedPlayerId;
        sendSafe(record, {
          type: 'welcome',
          playerId: assignedPlayerId,
          roomCode,
          state,
        });
      },
      () => {
        sendSafe(record, {
          type: 'room_full',
          message: 'Room is already full (max 4 players).',
        });
        window.setTimeout(() => record.conn.close(), 200);
      },
    );
  };

  peer.on('open', () => {
    callbacks.onReady(roomCode);
  });

  peer.on('connection', (conn) => {
    const record: PeerRecord = {
      conn,
      pending: [],
      playerId: null,
      joined: false,
    };
    connections.set(conn.peer, record);

    conn.on('open', () => {
      flushPending(record);
      // Support metadata-carried join details immediately when the channel opens.
      const meta = conn.metadata as { name?: unknown; preferredDesign?: unknown } | undefined;
      if (meta && typeof meta.name === 'string' && !record.joined) {
        const design = isSnakeDesignId(meta.preferredDesign)
          ? meta.preferredDesign
          : undefined;
        handleJoin(record, meta.name, design);
      }
    });

    conn.on('data', (raw) => {
      if (!isValidNetworkMessage(raw)) {
        return;
      }

      if (raw.type === 'join_request') {
        handleJoin(record, raw.name, raw.preferredDesign);
        return;
      }

      if (raw.type === 'input' && record.playerId === raw.playerId) {
        callbacks.onGuestInput(raw.playerId, raw.direction);
        return;
      }

      if (raw.type === 'select_design' && record.playerId === raw.playerId) {
        callbacks.onGuestSelectDesign(raw.playerId, raw.design);
      }
    });

    conn.on('close', () => {
      connections.delete(conn.peer);
    });

    conn.on('error', (err) => {
      callbacks.onError(err.message || 'Peer connection error.');
    });
  });

  peer.on('error', (err) => {
    callbacks.onError(err.message || 'Unable to connect to signaling server.');
  });

  return {
    roomCode,
    broadcastState: (state) => {
      const payload: NetworkMessage = { type: 'state_sync', state };
      for (const record of connections.values()) {
        if (record.playerId !== null) {
          sendSafe(record, payload);
        }
      }
    },
    destroy: () => {
      for (const record of connections.values()) {
        record.conn.close();
      }
      connections.clear();
      peer.destroy();
    },
  };
}

export interface GuestSession {
  sendInput: (playerId: number, direction: Direction) => void;
  sendSelectDesign: (playerId: number, design: SnakeDesignId) => void;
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
  preferredDesign: SnakeDesignId | undefined,
  callbacks: GuestCallbacks,
): GuestSession {
  const peer = new Peer(PEER_OPTIONS);
  let hostConn: DataConnection | null = null;
  let welcomed = false;
  let destroyed = false;

  const connectTimeout = window.setTimeout(() => {
    if (!welcomed && !destroyed) {
      callbacks.onError(
        `Could not complete WebRTC handshake with room ${normalizeRoomCode(roomCode)}. Verify the room is open or try Local 2–4P on one device.`,
      );
    }
  }, 12000);

  peer.on('open', () => {
    const conn = peer.connect(roomCodeToPeerId(roomCode), {
      reliable: true,
      serialization: 'json',
      metadata: { name: playerName, preferredDesign },
    });
    hostConn = conn;

    conn.on('open', () => {
      conn.send({
        type: 'join_request',
        name: playerName,
        preferredDesign,
      } satisfies NetworkMessage);
    });

    conn.on('data', (raw) => {
      if (!isValidNetworkMessage(raw)) {
        return;
      }

      if (raw.type === 'welcome') {
        welcomed = true;
        window.clearTimeout(connectTimeout);
        callbacks.onWelcome(raw.playerId, raw.state);
      } else if (raw.type === 'state_sync') {
        callbacks.onStateSync(raw.state);
      } else if (raw.type === 'room_full' || raw.type === 'error') {
        window.clearTimeout(connectTimeout);
        callbacks.onError(raw.message);
      }
    });

    conn.on('close', () => {
      window.clearTimeout(connectTimeout);
      if (!destroyed) {
        callbacks.onError('Disconnected from room host.');
      }
    });

    conn.on('error', (err) => {
      window.clearTimeout(connectTimeout);
      callbacks.onError(err.message || 'Connection to host failed.');
    });
  });

  peer.on('error', (err) => {
    window.clearTimeout(connectTimeout);
    callbacks.onError(err.message || 'Could not reach room host.');
  });

  return {
    sendInput: (playerId, direction) => {
      if (hostConn && hostConn.open) {
        hostConn.send({ type: 'input', playerId, direction } satisfies NetworkMessage);
      }
    },
    sendSelectDesign: (playerId, design) => {
      if (hostConn && hostConn.open) {
        hostConn.send({
          type: 'select_design',
          playerId,
          design,
        } satisfies NetworkMessage);
      }
    },
    destroy: () => {
      destroyed = true;
      window.clearTimeout(connectTimeout);
      hostConn?.close();
      peer.destroy();
    },
  };
}
