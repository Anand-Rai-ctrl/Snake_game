import './styles.css';
import { createSoundController } from './audio';
import {
  DIFFICULTY_SPEEDS,
  createInitialState,
  getTickIntervalMs,
  queueDirection,
  resetGame,
  stepGame,
  togglePause,
  type Difficulty,
  type Direction,
  type GameState,
  type WallMode,
} from './engine';
import {
  loadLeaderboard,
  recordLeaderboardScore,
  saveLeaderboard,
  type LeaderboardEntry,
} from './leaderboard';
import {
  MAX_PLAYERS,
  SNAKE_DESIGNS,
  addMultiplayerPlayer,
  createMultiplayerState,
  queuePlayerDirection,
  setPlayerDesign,
  stepMultiplayerGame,
  type MultiplayerPlayerInput,
  type MultiplayerState,
  type SnakeDesignId,
} from './multiplayer';
import {
  createGuestSession,
  createHostSession,
  normalizeRoomCode,
  type GuestSession,
  type HostSession,
} from './network';
import {
  computeCellMetrics,
  createVisualEffects,
  getSnakeDesignSpec,
  getSnakePalette,
  renderGame,
  renderMultiplayerGame,
  stepMultiplayerVisualEffects,
  stepVisualEffects,
  triggerMultiplayerEvents,
  triggerVisualEvent,
} from './renderer';

type PlayMode = 'solo' | 'local' | 'online';

interface SavedPreferences {
  readonly highScore: number;
  readonly wallMode: WallMode;
  readonly difficulty: Difficulty;
  readonly muted: boolean;
  readonly playerName: string;
}

const PREFS_STORAGE_KEY = 'snake_aa_prefs_v1';

const LOCAL_KEY_CONTROLS: readonly {
  readonly label: string;
  readonly keysHint: string;
}[] = [
  { label: 'P1', keysHint: 'Arrows' },
  { label: 'P2', keysHint: 'WASD' },
  { label: 'P3', keysHint: 'IJKL' },
  { label: 'P4', keysHint: 'TFGH / Num' },
];

function loadPreferences(): SavedPreferences {
  const defaults: SavedPreferences = {
    highScore: 0,
    wallMode: 'classic',
    difficulty: 'normal',
    muted: false,
    playerName: '',
  };

  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) {
      return defaults;
    }
    const parsed = JSON.parse(raw) as Partial<SavedPreferences>;
    return {
      highScore:
        typeof parsed.highScore === 'number' && parsed.highScore >= 0
          ? Math.floor(parsed.highScore)
          : defaults.highScore,
      wallMode: parsed.wallMode === 'wrap' ? 'wrap' : 'classic',
      difficulty:
        parsed.difficulty === 'relaxed' ||
        parsed.difficulty === 'normal' ||
        parsed.difficulty === 'fast'
          ? parsed.difficulty
          : 'normal',
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : false,
      playerName: typeof parsed.playerName === 'string' ? parsed.playerName : '',
    };
  } catch {
    return defaults;
  }
}

function savePreferences(prefs: SavedPreferences): void {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-browsing errors.
  }
}

function requireElement<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) {
    throw new Error(`Missing required DOM element: ${selector}`);
  }
  return el;
}

function mapSoloKeyToDirection(key: string): Direction | null {
  switch (key) {
    case 'ArrowUp':
    case 'w':
    case 'W':
      return 'up';
    case 'ArrowDown':
    case 's':
    case 'S':
      return 'down';
    case 'ArrowLeft':
    case 'a':
    case 'A':
      return 'left';
    case 'ArrowRight':
    case 'd':
    case 'D':
      return 'right';
    default:
      return null;
  }
}

function mapLocalKeyToPlayerMove(
  key: string,
): { readonly playerId: number; readonly direction: Direction } | null {
  switch (key) {
    case 'ArrowUp':
      return { playerId: 1, direction: 'up' };
    case 'ArrowDown':
      return { playerId: 1, direction: 'down' };
    case 'ArrowLeft':
      return { playerId: 1, direction: 'left' };
    case 'ArrowRight':
      return { playerId: 1, direction: 'right' };
    case 'w':
    case 'W':
      return { playerId: 2, direction: 'up' };
    case 's':
    case 'S':
      return { playerId: 2, direction: 'down' };
    case 'a':
    case 'A':
      return { playerId: 2, direction: 'left' };
    case 'd':
    case 'D':
      return { playerId: 2, direction: 'right' };
    case 'i':
    case 'I':
      return { playerId: 3, direction: 'up' };
    case 'k':
    case 'K':
      return { playerId: 3, direction: 'down' };
    case 'j':
    case 'J':
      return { playerId: 3, direction: 'left' };
    case 'l':
    case 'L':
      return { playerId: 3, direction: 'right' };
    case 't':
    case 'T':
    case '8':
      return { playerId: 4, direction: 'up' };
    case 'g':
    case 'G':
    case '5':
      return { playerId: 4, direction: 'down' };
    case 'f':
    case 'F':
    case '4':
      return { playerId: 4, direction: 'left' };
    case 'h':
    case 'H':
    case '6':
      return { playerId: 4, direction: 'right' };
    default:
      return null;
  }
}

function initApp(): void {
  const canvas = requireElement<HTMLCanvasElement>('#game-canvas');
  const boardFrame = requireElement<HTMLElement>('#board-frame');
  const scoreValueEl = requireElement<HTMLElement>('#score-value');
  const scoreDeltaEl = requireElement<HTMLElement>('#score-delta');
  const bestValueEl = requireElement<HTMLElement>('#best-value');
  const speedValueEl = requireElement<HTMLElement>('#speed-value');
  const paletteDotEl = requireElement<HTMLElement>('#palette-dot');
  const paletteNameEl = requireElement<HTMLElement>('#palette-name');
  const pauseBtn = requireElement<HTMLButtonElement>('#pause-btn');
  const muteBtn = requireElement<HTMLButtonElement>('#mute-btn');
  const overlayEl = requireElement<HTMLElement>('#game-overlay');
  const overlayBadgeEl = requireElement<HTMLElement>('#overlay-badge');
  const overlayTitleEl = requireElement<HTMLElement>('#overlay-title');
  const overlaySubtitleEl = requireElement<HTMLElement>('#overlay-subtitle');
  const overlaySummaryEl = requireElement<HTMLElement>('#overlay-score-summary');
  const overlaySummaryLabelEl = requireElement<HTMLElement>('#overlay-summary-label');
  const overlayFinalScoreEl = requireElement<HTMLElement>('#overlay-final-score');
  const newBestBadgeEl = requireElement<HTMLElement>('#new-best-badge');
  const playerNameInput = requireElement<HTMLInputElement>('#player-name-input');
  const localSetupPanel = requireElement<HTMLElement>('#local-setup-panel');
  const localRosterPreviewEl = requireElement<HTMLUListElement>('#local-roster-preview');
  const onlineSetupPanel = requireElement<HTMLElement>('#online-setup-panel');
  const onlineEntryControls = requireElement<HTMLElement>('#online-entry-controls');
  const onlineLobbyBox = requireElement<HTMLElement>('#online-lobby-box');
  const hostRoomBtn = requireElement<HTMLButtonElement>('#host-room-btn');
  const roomCodeInput = requireElement<HTMLInputElement>('#room-code-input');
  const joinRoomBtn = requireElement<HTMLButtonElement>('#join-room-btn');
  const roomCodeDisplayEl = requireElement<HTMLElement>('#room-code-display');
  const copyInviteBtn = requireElement<HTMLButtonElement>('#copy-invite-btn');
  const onlineRosterListEl = requireElement<HTMLUListElement>('#online-roster-list');
  const snakePickerGridEl = requireElement<HTMLElement>('#snake-picker-grid');
  const onlineStatusTextEl = requireElement<HTMLElement>('#online-status-text');
  const overlayPrimaryBtn = requireElement<HTMLButtonElement>('#overlay-primary-btn');
  const overlaySecondaryBtn = requireElement<HTMLButtonElement>('#overlay-secondary-btn');
  const keyHintsTextEl = requireElement<HTMLElement>('#key-hints-text');
  const standingsCardEl = requireElement<HTMLElement>('#multiplayer-standings-card');
  const aliveCountBadgeEl = requireElement<HTMLElement>('#alive-count-badge');
  const standingsListEl = requireElement<HTMLUListElement>('#standings-list');
  const leaderboardListEl = requireElement<HTMLOListElement>('#leaderboard-list');
  const clearLeaderboardBtn = requireElement<HTMLButtonElement>('#clear-leaderboard-btn');

  const playModeButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-play-mode]'),
  );
  const playerCountButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-player-count]'),
  );
  const wallButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-wall-mode]'),
  );
  const difficultyButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-difficulty]'),
  );
  const dpadButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-dir]'),
  );

  let prefs = loadPreferences();
  let leaderboard: LeaderboardEntry[] = loadLeaderboard();

  let playMode: PlayMode = 'solo';
  let localPlayerCount = 2;
  let localSelectedDesigns: SnakeDesignId[] = [...SNAKE_DESIGNS];
  let myPreferredDesign: SnakeDesignId = SNAKE_DESIGNS[0]!;

  let soloState: GameState = createInitialState({
    wallMode: prefs.wallMode,
    difficulty: prefs.difficulty,
    highScore: prefs.highScore,
    status: 'idle',
  });

  let mpState: MultiplayerState = createMultiplayerState(
    [prefs.playerName || 'Player 1', 'Player 2'],
    { wallMode: prefs.wallMode, difficulty: prefs.difficulty, status: 'lobby' },
  );

  let hostSession: HostSession | null = null;
  let guestSession: GuestSession | null = null;
  let onlineRole: 'none' | 'host' | 'guest' = 'none';
  let myOnlinePlayerId: number | null = null;
  let onlineStatusMsg = '';
  let onlineStatusIsError = false;

  let runStartHighScore = prefs.highScore;
  let scoreDeltaTimer: number | null = null;
  let boardDisplaySize = 520;
  let accumulatorMs = 0;

  const effects = createVisualEffects();
  const sound = createSoundController(prefs.muted);

  playerNameInput.value = prefs.playerName;

  const setOnlineStatus = (message: string, isError = false): void => {
    onlineStatusMsg = message;
    onlineStatusIsError = isError;
    onlineStatusTextEl.textContent = message;
    onlineStatusTextEl.classList.toggle('error', isError);
  };

  const resetEffects = (): void => {
    effects.particles = [];
    effects.shakeIntensity = 0;
    effects.flashAlpha = 0;
    effects.shockwaveAlpha = 0;
    effects.eatPulse = 0;
  };

  const destroyNetwork = (): void => {
    hostSession?.destroy();
    guestSession?.destroy();
    hostSession = null;
    guestSession = null;
    onlineRole = 'none';
    myOnlinePlayerId = null;
    setOnlineStatus('', false);
  };

  const persistPrefs = (): void => {
    prefs = {
      highScore: soloState.highScore,
      wallMode: soloState.wallMode,
      difficulty: soloState.difficulty,
      muted: sound.isMuted(),
      playerName: playerNameInput.value.trim(),
    };
    savePreferences(prefs);
  };

  const showScoreDelta = (text: string, kind: 'positive' | 'negative'): void => {
    scoreDeltaEl.textContent = text;
    scoreDeltaEl.className = `score-delta ${kind}`;
    if (scoreDeltaTimer !== null) {
      window.clearTimeout(scoreDeltaTimer);
    }
    scoreDeltaTimer = window.setTimeout(() => {
      scoreDeltaEl.className = 'score-delta';
      scoreDeltaEl.textContent = '';
    }, 650);
  };

  const renderLeaderboard = (): void => {
    leaderboardListEl.innerHTML = '';
    if (leaderboard.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'leaderboard-empty';
      empty.textContent = 'Complete a run with 1+ points to claim #1.';
      leaderboardListEl.appendChild(empty);
      return;
    }

    leaderboard.forEach((entry, index) => {
      const item = document.createElement('li');
      item.className = 'leaderboard-item';

      const rank = document.createElement('span');
      rank.className = `rank-badge rank-${index + 1}`;
      rank.textContent = `${index + 1}`;

      const meta = document.createElement('div');
      meta.className = 'entry-meta';

      const name = document.createElement('span');
      name.className = 'entry-player';
      name.textContent = entry.player;

      const tags = document.createElement('span');
      tags.className = 'entry-tags';
      tags.textContent = `${entry.wallMode} · ${entry.difficulty}`;

      const score = document.createElement('strong');
      score.className = 'entry-score';
      score.textContent = `${entry.score}`;

      meta.append(name, tags);
      item.append(rank, meta, score);
      leaderboardListEl.appendChild(item);
    });
  };

  const cycleLocalDesign = (slotIndex: number): void => {
    const current = localSelectedDesigns[slotIndex]!;
    const nextIdx = (SNAKE_DESIGNS.indexOf(current) + 1) % SNAKE_DESIGNS.length;
    const nextDesign = SNAKE_DESIGNS[nextIdx]!;
    const existingHolder = localSelectedDesigns.indexOf(nextDesign);
    if (existingHolder !== -1 && existingHolder !== slotIndex) {
      localSelectedDesigns[existingHolder] = current;
    }
    localSelectedDesigns[slotIndex] = nextDesign;
    mpState = createMultiplayerState(buildLocalInputs(), {
      wallMode: mpState.wallMode,
      difficulty: mpState.difficulty,
      status: 'lobby',
    });
    syncHud();
    syncOverlay();
  };

  const renderLocalRosterPreview = (): void => {
    localRosterPreviewEl.innerHTML = '';
    for (let i = 0; i < localPlayerCount; i += 1) {
      const designId = localSelectedDesigns[i] ?? SNAKE_DESIGNS[i]!;
      const spec = getSnakeDesignSpec(designId);
      const ctrl = LOCAL_KEY_CONTROLS[i]!;
      const li = document.createElement('li');
      li.className = 'roster-chip';

      const left = document.createElement('div');
      left.className = 'roster-left';

      const label = document.createElement('strong');
      label.textContent = ctrl.label;

      const keys = document.createElement('span');
      keys.className = 'roster-keys';
      keys.textContent = ctrl.keysHint;

      left.append(label, keys);

      const pickerBtn = document.createElement('button');
      pickerBtn.type = 'button';
      pickerBtn.className = 'local-design-btn';
      pickerBtn.title = 'Click to switch snake design';
      pickerBtn.addEventListener('click', () => cycleLocalDesign(i));

      const dot = document.createElement('span');
      dot.className = 'roster-dot';
      dot.style.background = spec.palette.head;
      dot.style.boxShadow = `0 0 8px ${spec.palette.head}`;

      const nameSpan = document.createElement('span');
      nameSpan.textContent = `${spec.label} ▾`;

      pickerBtn.append(dot, nameSpan);
      li.append(left, pickerBtn);
      localRosterPreviewEl.appendChild(li);
    }
  };

  const handleSelectOnlineSnake = (design: SnakeDesignId): void => {
    myPreferredDesign = design;

    if (onlineRole === 'none') {
      renderSnakePicker();
      return;
    }

    if (onlineRole === 'host' && myOnlinePlayerId !== null) {
      mpState = setPlayerDesign(mpState, myOnlinePlayerId, design);
      hostSession?.broadcastState(mpState);
      syncHud();
      syncOverlay();
      return;
    }

    if (onlineRole === 'guest' && myOnlinePlayerId !== null) {
      guestSession?.sendSelectDesign(myOnlinePlayerId, design);
    }
  };

  const renderSnakePicker = (): void => {
    snakePickerGridEl.innerHTML = '';

    for (const design of SNAKE_DESIGNS) {
      const spec = getSnakeDesignSpec(design);
      const owner =
        onlineRole === 'none'
          ? null
          : mpState.players.find((p) => p.design === design) ?? null;

      const isMine =
        onlineRole === 'none'
          ? myPreferredDesign === design
          : owner !== null && owner.id === myOnlinePlayerId;
      const isTakenByOther =
        onlineRole !== 'none' && owner !== null && owner.id !== myOnlinePlayerId;

      const card = document.createElement('button');
      card.type = 'button';
      card.className = `snake-card${isMine ? ' selected' : ''}${isTakenByOther ? ' taken' : ''}`;
      card.disabled = isTakenByOther || (onlineRole === 'guest' && myOnlinePlayerId === null);
      card.addEventListener('click', () => handleSelectOnlineSnake(design));

      const top = document.createElement('div');
      top.className = 'snake-card-top';

      const dot = document.createElement('span');
      dot.className = 'roster-dot';
      dot.style.background = spec.palette.head;
      dot.style.boxShadow = `0 0 8px ${spec.palette.head}`;

      const title = document.createElement('span');
      title.textContent = spec.label;

      top.append(dot, title);

      const tag = document.createElement('span');
      tag.className = 'snake-card-tag';
      if (isMine) {
        tag.textContent = 'Selected (You)';
      } else if (isTakenByOther && owner) {
        tag.textContent = `Taken by ${owner.name}`;
      } else {
        tag.textContent = `${spec.shape} · ${spec.headFeature}`;
      }

      card.append(top, tag);
      snakePickerGridEl.appendChild(card);
    }
  };

  const renderOnlineRoster = (): void => {
    onlineRosterListEl.innerHTML = '';
    if (onlineRole === 'guest' && myOnlinePlayerId === null) {
      return;
    }
    for (const player of mpState.players) {
      const spec = getSnakeDesignSpec(player.design);
      const li = document.createElement('li');
      li.className = 'roster-chip';

      const left = document.createElement('div');
      left.className = 'roster-left';

      const dot = document.createElement('span');
      dot.className = 'roster-dot';
      dot.style.background = spec.palette.head;
      dot.style.boxShadow = `0 0 8px ${spec.palette.head}`;

      const label = document.createElement('strong');
      const isMe = player.id === myOnlinePlayerId ? ' (You)' : '';
      label.textContent = `${player.name}${isMe}`;

      const designTag = document.createElement('span');
      designTag.className = 'roster-keys';
      designTag.textContent = spec.label;

      left.append(dot, label);
      li.append(left, designTag);
      onlineRosterListEl.appendChild(li);
    }
  };

  const renderMultiplayerStandings = (): void => {
    if (playMode === 'solo') {
      standingsCardEl.classList.add('hidden');
      return;
    }

    standingsCardEl.classList.remove('hidden');
    const aliveCount = mpState.players.filter((p) => p.alive).length;
    aliveCountBadgeEl.textContent = `${aliveCount}/${mpState.players.length} Alive`;

    standingsListEl.innerHTML = '';
    const ordered = [...mpState.players].sort((a, b) => {
      if (a.alive !== b.alive) {
        return a.alive ? -1 : 1;
      }
      return b.score - a.score;
    });

    for (const player of ordered) {
      const spec = getSnakeDesignSpec(player.design);
      const li = document.createElement('li');
      li.className = `leaderboard-item${player.alive ? '' : ' eliminated'}`;

      const badge = document.createElement('span');
      badge.className = 'rank-badge';
      badge.style.background = `${spec.palette.head}28`;
      badge.style.color = spec.palette.head;
      badge.textContent = `P${player.id}`;

      const meta = document.createElement('div');
      meta.className = 'entry-meta';

      const name = document.createElement('span');
      name.className = 'entry-player';
      name.textContent = player.name;

      const tags = document.createElement('span');
      tags.className = 'entry-tags';
      tags.textContent = `${spec.label} · ${player.alive ? 'Active' : 'Out'}`;

      const score = document.createElement('strong');
      score.className = 'entry-score';
      score.textContent = `${player.score}`;

      meta.append(name, tags);
      li.append(badge, meta, score);
      standingsListEl.appendChild(li);
    }
  };

  const syncControlButtons = (): void => {
    for (const btn of playModeButtons) {
      const active = btn.dataset.playMode === playMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    for (const btn of playerCountButtons) {
      const count = Number(btn.dataset.playerCount);
      const active = count === localPlayerCount;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    const activeWall = playMode === 'solo' ? soloState.wallMode : mpState.wallMode;
    const activeDiff = playMode === 'solo' ? soloState.difficulty : mpState.difficulty;

    for (const btn of wallButtons) {
      const active = btn.dataset.wallMode === activeWall;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    for (const btn of difficultyButtons) {
      const active = btn.dataset.difficulty === activeDiff;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    const muted = sound.isMuted();
    muteBtn.textContent = muted ? 'Sound: Off' : 'Sound: On';
    muteBtn.setAttribute('aria-pressed', String(muted));

    const canPause =
      playMode === 'solo'
        ? soloState.status === 'playing' || soloState.status === 'paused'
        : playMode === 'local'
          ? mpState.status === 'playing' || mpState.status === 'paused'
          : false;
    pauseBtn.disabled = !canPause;
    const isPaused =
      playMode === 'solo'
        ? soloState.status === 'paused'
        : mpState.status === 'paused';
    pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
  };

  const syncHud = (): void => {
    if (playMode === 'solo') {
      scoreValueEl.textContent = String(soloState.score);
      bestValueEl.textContent = String(soloState.highScore);

      const baseMs = DIFFICULTY_SPEEDS[soloState.difficulty].baseMs;
      const currentMs = getTickIntervalMs(soloState.difficulty, soloState.score);
      speedValueEl.textContent = `${(baseMs / currentMs).toFixed(1)}×`;

      const palette = getSnakePalette(soloState.colorIndex);
      paletteDotEl.style.background = palette.head;
      paletteDotEl.style.color = palette.head;
      paletteNameEl.textContent = palette.name.split(' ')[0]!;

      boardFrame.classList.toggle(
        'fire-active',
        soloState.status === 'playing' && soloState.fireTicksRemaining > 0,
      );
    } else {
      const focusPlayer =
        mpState.players.find((p) => p.id === (myOnlinePlayerId ?? 1)) ?? mpState.players[0]!;
      const topMpScore = Math.max(...mpState.players.map((p) => p.score));
      scoreValueEl.textContent = String(focusPlayer.score);
      bestValueEl.textContent = String(Math.max(soloState.highScore, topMpScore));

      const baseMs = DIFFICULTY_SPEEDS[mpState.difficulty].baseMs;
      const currentMs = getTickIntervalMs(mpState.difficulty, topMpScore);
      speedValueEl.textContent = `${(baseMs / currentMs).toFixed(1)}×`;

      const spec = getSnakeDesignSpec(focusPlayer.design);
      paletteDotEl.style.background = spec.palette.head;
      paletteDotEl.style.color = spec.palette.head;
      paletteNameEl.textContent = spec.label;

      const anyFire = mpState.players.some(
        (p) => p.alive && p.fireTicksRemaining > 0,
      );
      boardFrame.classList.toggle(
        'fire-active',
        mpState.status === 'playing' && anyFire,
      );
      renderMultiplayerStandings();
    }

    syncControlButtons();
  };

  const syncOverlay = (): void => {
    localSetupPanel.classList.add('hidden');
    onlineSetupPanel.classList.add('hidden');
    overlaySummaryEl.classList.add('hidden');
    newBestBadgeEl.classList.add('hidden');
    overlaySecondaryBtn.classList.add('hidden');
    overlayBadgeEl.classList.remove('danger');

    if (playMode === 'solo') {
      keyHintsTextEl.innerHTML =
        '<span><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> or <kbd>WASD</kbd></span><span><kbd>Space</kbd> Pause</span><span><kbd>R</kbd> Restart</span>';

      if (soloState.status === 'playing') {
        overlayEl.classList.add('hidden');
        return;
      }

      overlayEl.classList.remove('hidden');

      if (soloState.status === 'idle') {
        overlayBadgeEl.textContent = 'READY';
        overlayTitleEl.textContent = 'Ready to Slither';
        overlaySubtitleEl.textContent =
          'Eat oranges to grow & shift colors. Dodge spicy chillies or breathe fire!';
        overlayPrimaryBtn.textContent = 'Start Game';
        overlayPrimaryBtn.disabled = false;
        return;
      }

      if (soloState.status === 'paused') {
        overlayBadgeEl.textContent = 'PAUSED';
        overlayTitleEl.textContent = 'Game Paused';
        overlaySubtitleEl.textContent = 'Catch your breath, then jump back into the grid.';
        overlayPrimaryBtn.textContent = 'Resume';
        overlayPrimaryBtn.disabled = false;
        overlaySecondaryBtn.textContent = 'Restart';
        overlaySecondaryBtn.classList.remove('hidden');
        return;
      }

      overlaySummaryEl.classList.remove('hidden');
      overlaySummaryLabelEl.textContent = 'Final Score';
      overlayFinalScoreEl.textContent = String(soloState.score);
      if (soloState.score > runStartHighScore && soloState.score > 0) {
        newBestBadgeEl.classList.remove('hidden');
      }

      if (soloState.status === 'won') {
        overlayBadgeEl.textContent = 'VICTORY';
        overlayTitleEl.textContent = 'Board Cleared!';
        overlaySubtitleEl.textContent = 'Every single cell conquered.';
        overlayPrimaryBtn.textContent = 'Play Again';
        overlayPrimaryBtn.disabled = false;
        return;
      }

      overlayBadgeEl.textContent = 'CRASHED';
      overlayBadgeEl.classList.add('danger');
      overlayTitleEl.textContent = 'Game Over';
      overlaySubtitleEl.textContent =
        soloState.wallMode === 'classic'
          ? 'You hit a wall or your own tail.'
          : 'You tangled into your own tail.';
      overlayPrimaryBtn.textContent = 'Play Again';
      overlayPrimaryBtn.disabled = false;
      return;
    }

    if (playMode === 'local') {
      keyHintsTextEl.innerHTML =
        '<span>P1 <kbd>Arrows</kbd></span><span>P2 <kbd>WASD</kbd></span><span>P3 <kbd>IJKL</kbd></span><span>P4 <kbd>TFGH</kbd></span>';

      if (mpState.status === 'playing') {
        overlayEl.classList.add('hidden');
        return;
      }

      overlayEl.classList.remove('hidden');
      localSetupPanel.classList.remove('hidden');
      renderLocalRosterPreview();

      if (mpState.status === 'paused') {
        overlayBadgeEl.textContent = 'PAUSED';
        overlayTitleEl.textContent = 'Arena Paused';
        overlaySubtitleEl.textContent = 'Up to 4 snakes ready to resume.';
        overlayPrimaryBtn.textContent = 'Resume';
        overlayPrimaryBtn.disabled = false;
        overlaySecondaryBtn.textContent = 'Restart';
        overlaySecondaryBtn.classList.remove('hidden');
        return;
      }

      if (mpState.status === 'finished') {
        const winners = mpState.players.filter((p) =>
          mpState.winnerIds.includes(p.id),
        );
        const topScore = Math.max(...mpState.players.map((p) => p.score));
        overlayBadgeEl.textContent = 'MATCH OVER';
        overlayTitleEl.textContent =
          winners.length === 1
            ? `${winners[0]!.name} (${getSnakeDesignSpec(winners[0]!.design).label}) Wins!`
            : 'Draw Match!';
        overlaySubtitleEl.textContent = 'Choose 2–4 players and battle again.';
        overlaySummaryEl.classList.remove('hidden');
        overlaySummaryLabelEl.textContent = 'Top Score';
        overlayFinalScoreEl.textContent = String(topScore);
        overlayPrimaryBtn.textContent = 'Rematch';
        overlayPrimaryBtn.disabled = false;
        return;
      }

      overlayBadgeEl.textContent = 'LOCAL ARENA';
      overlayTitleEl.textContent = `${localPlayerCount}-Player Battle`;
      overlaySubtitleEl.textContent =
        'Every player gets a unique snake design. Last snake standing wins!';
      overlayPrimaryBtn.textContent = 'Start Match';
      overlayPrimaryBtn.disabled = false;
      return;
    }

    // Online 2-4P mode
    keyHintsTextEl.innerHTML =
      '<span><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> or <kbd>WASD</kbd> to steer your snake</span>';

    if (mpState.status === 'playing') {
      overlayEl.classList.add('hidden');
      return;
    }

    overlayEl.classList.remove('hidden');
    onlineSetupPanel.classList.remove('hidden');
    onlineStatusTextEl.textContent = onlineStatusMsg;
    onlineStatusTextEl.classList.toggle('error', onlineStatusIsError);
    renderSnakePicker();

    if (onlineRole === 'none') {
      onlineEntryControls.classList.remove('hidden');
      onlineLobbyBox.classList.add('hidden');
      overlayBadgeEl.textContent = 'ONLINE 2–4P';
      overlayTitleEl.textContent = 'Multiplayer Room';
      overlaySubtitleEl.textContent =
        'Pick your snake below, then host a room or join with a code.';
      overlayPrimaryBtn.textContent = 'Create Room';
      overlayPrimaryBtn.disabled = false;
      return;
    }

    onlineEntryControls.classList.add('hidden');
    onlineLobbyBox.classList.remove('hidden');
    renderOnlineRoster();

    if (mpState.status === 'finished') {
      const winners = mpState.players.filter((p) =>
        mpState.winnerIds.includes(p.id),
      );
      const topScore = Math.max(...mpState.players.map((p) => p.score));
      overlayBadgeEl.textContent = 'MATCH OVER';
      overlayTitleEl.textContent =
        winners.length === 1
          ? `${winners[0]!.name} (${getSnakeDesignSpec(winners[0]!.design).label}) Wins!`
          : 'Draw Match!';
      overlaySubtitleEl.textContent =
        onlineRole === 'host'
          ? 'Start a rematch with the connected players.'
          : 'Waiting for host to start a rematch...';
      overlaySummaryEl.classList.remove('hidden');
      overlaySummaryLabelEl.textContent = 'Top Score';
      overlayFinalScoreEl.textContent = String(topScore);
      overlayPrimaryBtn.textContent =
        onlineRole === 'host' ? 'Rematch' : 'Waiting for Host...';
      overlayPrimaryBtn.disabled = onlineRole !== 'host';
      overlaySecondaryBtn.textContent = 'Leave Room';
      overlaySecondaryBtn.classList.remove('hidden');
      return;
    }

    if (onlineRole === 'guest' && myOnlinePlayerId === null) {
      overlayBadgeEl.textContent = 'CONNECTING';
      overlayTitleEl.textContent = 'Joining Room...';
      overlaySubtitleEl.textContent =
        'Completing peer-to-peer connection with the host.';
      overlayPrimaryBtn.textContent = 'Connecting...';
      overlayPrimaryBtn.disabled = true;
      overlaySecondaryBtn.textContent = 'Cancel';
      overlaySecondaryBtn.classList.remove('hidden');
      return;
    }

    overlayBadgeEl.textContent = `LOBBY (${mpState.players.length}/${MAX_PLAYERS})`;
    overlayTitleEl.textContent =
      onlineRole === 'host' ? 'Share Room Invite' : 'Connected to Lobby';
    overlaySubtitleEl.textContent =
      onlineRole === 'host'
        ? 'Players can choose their own snake before you launch the match.'
        : 'Pick an unclaimed snake above while waiting for the host...';
    overlayPrimaryBtn.textContent =
      onlineRole === 'host'
        ? `Start Match (${mpState.players.length}/${MAX_PLAYERS})`
        : 'Waiting for Host...';
    overlayPrimaryBtn.disabled = onlineRole !== 'host';
    overlaySecondaryBtn.textContent = 'Leave Room';
    overlaySecondaryBtn.classList.remove('hidden');
  };

  const recordRunScore = (player: string, score: number, wallMode: WallMode, difficulty: Difficulty): void => {
    if (score <= 0) {
      return;
    }
    leaderboard = recordLeaderboardScore(leaderboard, {
      player,
      score,
      wallMode,
      difficulty,
    });
    saveLeaderboard(leaderboard);
    renderLeaderboard();
  };

  const finishSoloRun = (): void => {
    recordRunScore(
      playerNameInput.value,
      soloState.score,
      soloState.wallMode,
      soloState.difficulty,
    );
    persistPrefs();
    syncOverlay();
  };

  const finishMultiplayerRun = (): void => {
    const topPlayer = [...mpState.players].sort((a, b) => b.score - a.score)[0];
    if (topPlayer && topPlayer.score > 0) {
      if (topPlayer.score > soloState.highScore) {
        soloState = { ...soloState, highScore: topPlayer.score };
      }
      recordRunScore(
        topPlayer.name,
        topPlayer.score,
        mpState.wallMode,
        mpState.difficulty,
      );
      persistPrefs();
    }
    syncOverlay();
  };

  const startSoloRun = (): void => {
    runStartHighScore = soloState.highScore;
    accumulatorMs = 0;
    resetEffects();
    soloState = resetGame(soloState, { status: 'playing' });
    persistPrefs();
    syncHud();
    syncOverlay();
  };

  const buildLocalInputs = (): MultiplayerPlayerInput[] => {
    const p1 = playerNameInput.value.trim() || 'Player 1';
    const inputs: MultiplayerPlayerInput[] = [
      { name: p1, design: localSelectedDesigns[0] },
    ];
    for (let i = 2; i <= localPlayerCount; i += 1) {
      inputs.push({
        name: `Player ${i}`,
        design: localSelectedDesigns[i - 1],
      });
    }
    return inputs;
  };

  const startLocalMatch = (): void => {
    accumulatorMs = 0;
    resetEffects();
    mpState = createMultiplayerState(buildLocalInputs(), {
      wallMode: mpState.wallMode,
      difficulty: mpState.difficulty,
      status: 'playing',
    });
    syncHud();
    syncOverlay();
  };

  const startOnlineHostMatch = (): void => {
    if (onlineRole !== 'host' || !hostSession) {
      return;
    }
    accumulatorMs = 0;
    resetEffects();
    const playerInputs: MultiplayerPlayerInput[] = mpState.players.map((p) => ({
      name: p.name,
      design: p.design,
    }));
    mpState = createMultiplayerState(playerInputs, {
      wallMode: mpState.wallMode,
      difficulty: mpState.difficulty,
      status: 'playing',
    });
    hostSession.broadcastState(mpState);
    syncHud();
    syncOverlay();
  };

  const beginHostOnlineRoom = (): void => {
    destroyNetwork();
    onlineRole = 'host';
    myOnlinePlayerId = 1;
    const hostName = playerNameInput.value.trim() || 'Host';
    mpState = createMultiplayerState(
      [{ name: hostName, design: myPreferredDesign }],
      {
        wallMode: mpState.wallMode,
        difficulty: mpState.difficulty,
        status: 'lobby',
      },
    );
    roomCodeDisplayEl.textContent = '......';
    setOnlineStatus('Opening room on signaling network...');
    syncHud();
    syncOverlay();

    hostSession = createHostSession({
      onReady: (code) => {
        roomCodeDisplayEl.textContent = code;
        setOnlineStatus(`Room ${code} ready. Share link for up to 4 players.`);
        syncOverlay();
      },
      onGuestJoin: (guestName, preferredDesign, accept, rejectFull) => {
        const nextState = addMultiplayerPlayer(mpState, guestName, preferredDesign);
        if (!nextState) {
          rejectFull();
          return;
        }
        mpState = nextState;
        const assigned = mpState.players[mpState.players.length - 1]!;
        accept(assigned.id, mpState);
        hostSession?.broadcastState(mpState);
        setOnlineStatus(
          `${assigned.name} joined as ${getSnakeDesignSpec(assigned.design).label} (${mpState.players.length}/4).`,
        );
        syncHud();
        syncOverlay();
      },
      onGuestInput: (playerId, direction) => {
        mpState = queuePlayerDirection(mpState, playerId, direction);
      },
      onGuestSelectDesign: (playerId, design) => {
        mpState = setPlayerDesign(mpState, playerId, design);
        hostSession?.broadcastState(mpState);
        syncHud();
        syncOverlay();
      },
      onError: (msg) => {
        setOnlineStatus(msg, true);
      },
    });
  };

  const beginJoinOnlineRoom = (rawCode: string): void => {
    const code = normalizeRoomCode(rawCode);
    if (code.length < 4) {
      setOnlineStatus('Enter a valid room code first.', true);
      return;
    }

    destroyNetwork();
    onlineRole = 'guest';
    myOnlinePlayerId = null;
    const guestName = playerNameInput.value.trim() || 'Guest';
    roomCodeDisplayEl.textContent = code;
    setOnlineStatus(`Connecting to room ${code}...`);
    syncOverlay();

    guestSession = createGuestSession(code, guestName, myPreferredDesign, {
      onWelcome: (assignedId, initialState) => {
        myOnlinePlayerId = assignedId;
        mpState = initialState;
        setOnlineStatus(
          `Joined as P${assignedId} (${getSnakeDesignSpec(mpState.players[assignedId - 1]!.design).label}).`,
        );
        syncHud();
        syncOverlay();
      },
      onStateSync: (synced) => {
        const prevStatus = mpState.status;
        mpState = synced;
        const dpr = window.devicePixelRatio || 1;
        const metrics = computeCellMetrics(boardDisplaySize, mpState.gridSize, dpr);

        if (mpState.events.length > 0) {
          triggerMultiplayerEvents(effects, mpState, metrics.cellSize);
          for (const ev of mpState.events) {
            sound.playEvent(ev.event);
          }
        }

        if (prevStatus !== 'finished' && mpState.status === 'finished') {
          finishMultiplayerRun();
        } else {
          syncHud();
          syncOverlay();
        }
      },
      onError: (msg) => {
        setOnlineStatus(msg, true);
      },
    });
  };

  const switchPlayMode = (nextMode: PlayMode): void => {
    if (nextMode === playMode) {
      return;
    }
    destroyNetwork();
    playMode = nextMode;
    accumulatorMs = 0;
    resetEffects();

    if (nextMode === 'local') {
      mpState = createMultiplayerState(buildLocalInputs(), {
        wallMode: soloState.wallMode,
        difficulty: soloState.difficulty,
        status: 'lobby',
      });
    } else if (nextMode === 'online') {
      const name = playerNameInput.value.trim() || 'Player 1';
      mpState = createMultiplayerState([{ name, design: myPreferredDesign }], {
        wallMode: soloState.wallMode,
        difficulty: soloState.difficulty,
        status: 'lobby',
      });
    }

    syncHud();
    syncOverlay();
  };

  const handlePrimaryOverlayAction = (): void => {
    if (playMode === 'solo') {
      if (soloState.status === 'paused') {
        soloState = togglePause(soloState);
        syncHud();
        syncOverlay();
        return;
      }
      startSoloRun();
      return;
    }

    if (playMode === 'local') {
      if (mpState.status === 'paused') {
        mpState = { ...mpState, status: 'playing' };
        syncHud();
        syncOverlay();
        return;
      }
      startLocalMatch();
      return;
    }

    // Online mode
    if (onlineRole === 'none') {
      beginHostOnlineRoom();
    } else if (onlineRole === 'host') {
      startOnlineHostMatch();
    }
  };

  const handleSecondaryOverlayAction = (): void => {
    if (playMode === 'solo') {
      startSoloRun();
      return;
    }
    if (playMode === 'local') {
      startLocalMatch();
      return;
    }
    destroyNetwork();
    const name = playerNameInput.value.trim() || 'Player 1';
    mpState = createMultiplayerState([name], {
      wallMode: mpState.wallMode,
      difficulty: mpState.difficulty,
      status: 'lobby',
    });
    syncHud();
    syncOverlay();
  };

  const handleDirectionalInput = (dir: Direction): void => {
    if (playMode === 'solo') {
      if (soloState.status === 'idle') {
        startSoloRun();
      }
      soloState = queueDirection(soloState, dir);
      return;
    }

    if (playMode === 'local') {
      if (mpState.status === 'playing') {
        mpState = queuePlayerDirection(mpState, 1, dir);
      }
      return;
    }

    if (mpState.status !== 'playing' || myOnlinePlayerId === null) {
      return;
    }

    if (onlineRole === 'host') {
      mpState = queuePlayerDirection(mpState, myOnlinePlayerId, dir);
    } else if (onlineRole === 'guest') {
      guestSession?.sendInput(myOnlinePlayerId, dir);
    }
  };

  // Responsive HiDPI board measurement
  const updateBoardSize = (): void => {
    const innerWidth = Math.max(240, Math.floor(boardFrame.clientWidth - 20));
    boardDisplaySize = innerWidth;
  };
  updateBoardSize();

  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(updateBoardSize);
    observer.observe(boardFrame);
  } else {
    window.addEventListener('resize', updateBoardSize);
  }

  // Event listeners
  for (const btn of playModeButtons) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.playMode as PlayMode | undefined;
      if (mode) {
        switchPlayMode(mode);
      }
    });
  }

  for (const btn of playerCountButtons) {
    btn.addEventListener('click', () => {
      const count = Number(btn.dataset.playerCount);
      if (count >= 2 && count <= MAX_PLAYERS) {
        localPlayerCount = count;
        mpState = createMultiplayerState(buildLocalInputs(), {
          wallMode: mpState.wallMode,
          difficulty: mpState.difficulty,
          status: 'lobby',
        });
        syncHud();
        syncOverlay();
      }
    });
  }

  for (const btn of wallButtons) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.wallMode as WallMode | undefined;
      if (!mode) {
        return;
      }
      soloState = { ...soloState, wallMode: mode };
      mpState = { ...mpState, wallMode: mode };
      persistPrefs();
      syncHud();
    });
  }

  for (const btn of difficultyButtons) {
    btn.addEventListener('click', () => {
      const diff = btn.dataset.difficulty as Difficulty | undefined;
      if (!diff) {
        return;
      }
      soloState = { ...soloState, difficulty: diff };
      mpState = { ...mpState, difficulty: diff };
      persistPrefs();
      syncHud();
    });
  }

  pauseBtn.addEventListener('click', () => {
    if (playMode === 'solo') {
      soloState = togglePause(soloState);
    } else if (playMode === 'local') {
      if (mpState.status === 'playing') {
        mpState = { ...mpState, status: 'paused' };
      } else if (mpState.status === 'paused') {
        mpState = { ...mpState, status: 'playing' };
      }
    }
    syncHud();
    syncOverlay();
  });

  muteBtn.addEventListener('click', () => {
    sound.toggleMute();
    persistPrefs();
    syncControlButtons();
  });

  playerNameInput.addEventListener('change', persistPrefs);
  hostRoomBtn.addEventListener('click', beginHostOnlineRoom);
  joinRoomBtn.addEventListener('click', () => beginJoinOnlineRoom(roomCodeInput.value));

  copyInviteBtn.addEventListener('click', () => {
    if (!hostSession) {
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set('room', hostSession.roomCode);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url.toString()).then(() => {
        setOnlineStatus(`Copied invite link for room ${hostSession?.roomCode ?? ''}!`);
      });
    } else {
      setOnlineStatus(`Share room code: ${hostSession.roomCode}`);
    }
  });

  overlayPrimaryBtn.addEventListener('click', handlePrimaryOverlayAction);
  overlaySecondaryBtn.addEventListener('click', handleSecondaryOverlayAction);

  clearLeaderboardBtn.addEventListener('click', () => {
    leaderboard = [];
    saveLeaderboard(leaderboard);
    renderLeaderboard();
  });

  for (const btn of dpadButtons) {
    btn.addEventListener('click', () => {
      const dir = btn.dataset.dir as Direction | undefined;
      if (dir) {
        handleDirectionalInput(dir);
      }
    });
  }

  // Touch swipe detection
  let touchStart: { x: number; y: number } | null = null;
  canvas.addEventListener(
    'touchstart',
    (event) => {
      if (event.touches.length > 0) {
        touchStart = {
          x: event.touches[0]!.clientX,
          y: event.touches[0]!.clientY,
        };
      }
    },
    { passive: true },
  );

  canvas.addEventListener(
    'touchend',
    (event) => {
      if (!touchStart || event.changedTouches.length === 0) {
        return;
      }
      const dx = event.changedTouches[0]!.clientX - touchStart.x;
      const dy = event.changedTouches[0]!.clientY - touchStart.y;
      touchStart = null;

      if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) {
        return;
      }
      const dir: Direction =
        Math.abs(dx) > Math.abs(dy)
          ? dx > 0
            ? 'right'
            : 'left'
          : dy > 0
            ? 'down'
            : 'up';
      handleDirectionalInput(dir);
    },
    { passive: true },
  );

  // Keyboard bindings
  window.addEventListener('keydown', (event) => {
    const activeEl = document.activeElement;
    const isTyping = activeEl === playerNameInput || activeEl === roomCodeInput;
    if (isTyping) {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (activeEl === roomCodeInput) {
          beginJoinOnlineRoom(roomCodeInput.value);
        } else {
          playerNameInput.blur();
        }
      }
      return;
    }

    if (playMode === 'local') {
      const move = mapLocalKeyToPlayerMove(event.key);
      if (move) {
        event.preventDefault();
        if (mpState.status === 'playing') {
          mpState = queuePlayerDirection(mpState, move.playerId, move.direction);
        }
        return;
      }
    } else {
      const dir = mapSoloKeyToDirection(event.key);
      if (dir) {
        event.preventDefault();
        handleDirectionalInput(dir);
        return;
      }
    }

    if (event.key === ' ' || event.key === 'p' || event.key === 'P') {
      if (playMode === 'online') {
        return;
      }
      event.preventDefault();
      if (playMode === 'solo') {
        if (soloState.status === 'idle') {
          startSoloRun();
        } else {
          soloState = togglePause(soloState);
          syncHud();
          syncOverlay();
        }
      } else if (mpState.status === 'playing' || mpState.status === 'paused') {
        mpState = {
          ...mpState,
          status: mpState.status === 'playing' ? 'paused' : 'playing',
        };
        syncHud();
        syncOverlay();
      }
      return;
    }

    if (event.key === 'r' || event.key === 'R') {
      if (playMode === 'online') {
        return;
      }
      event.preventDefault();
      if (playMode === 'solo') {
        startSoloRun();
      } else {
        startLocalMatch();
      }
      return;
    }

    if (event.key === 'm' || event.key === 'M') {
      event.preventDefault();
      sound.toggleMute();
      persistPrefs();
      syncControlButtons();
      return;
    }

    if (event.key === 'Enter') {
      const isIdleOrOver =
        playMode === 'solo'
          ? soloState.status !== 'playing'
          : mpState.status !== 'playing';
      if (isIdleOrOver) {
        event.preventDefault();
        handlePrimaryOverlayAction();
      }
    }
  });

  // Main animation & simulation loop
  let lastFrameMs = performance.now();

  const onFrame = (nowMs: number): void => {
    const dtMs = Math.min(250, Math.max(0, nowMs - lastFrameMs));
    lastFrameMs = nowMs;
    const dpr = window.devicePixelRatio || 1;

    if (playMode === 'solo') {
      const metrics = computeCellMetrics(boardDisplaySize, soloState.gridSize, dpr);

      if (soloState.status === 'playing') {
        accumulatorMs += dtMs;
        const tickMs = getTickIntervalMs(soloState.difficulty, soloState.score);

        while (soloState.status === 'playing' && accumulatorMs >= tickMs) {
          accumulatorMs -= tickMs;
          const prevScore = soloState.score;
          soloState = stepGame(soloState);

          if (soloState.lastEvent !== 'none') {
            triggerVisualEvent(effects, soloState, metrics.cellSize);
            sound.playEvent(soloState.lastEvent);

            if (soloState.lastEvent === 'eat_orange') {
              showScoreDelta('+1', 'positive');
            } else if (soloState.lastEvent === 'eat_chilli') {
              showScoreDelta(prevScore > 0 ? '-1 🔥' : '🔥', 'negative');
            }
          }

          if (soloState.status === 'gameover' || soloState.status === 'won') {
            finishSoloRun();
            break;
          }
        }
        syncHud();
      }

      stepVisualEffects(effects, soloState, metrics.cellSize, dtMs / 1000);
      renderGame(canvas, soloState, effects, boardDisplaySize, dpr, nowMs);
    } else {
      const metrics = computeCellMetrics(boardDisplaySize, mpState.gridSize, dpr);
      const isAuthoritative = playMode === 'local' || onlineRole === 'host';

      if (isAuthoritative && mpState.status === 'playing') {
        accumulatorMs += dtMs;
        const topScore = Math.max(...mpState.players.map((p) => p.score));
        const tickMs = getTickIntervalMs(mpState.difficulty, topScore);

        while (mpState.status === 'playing' && accumulatorMs >= tickMs) {
          accumulatorMs -= tickMs;
          mpState = stepMultiplayerGame(mpState);

          if (mpState.events.length > 0) {
            triggerMultiplayerEvents(effects, mpState, metrics.cellSize);
            for (const ev of mpState.events) {
              sound.playEvent(ev.event);
            }
          }

          if (onlineRole === 'host') {
            hostSession?.broadcastState(mpState);
          }

          if (mpState.status === 'finished') {
            finishMultiplayerRun();
            break;
          }
        }
        syncHud();
      }

      stepMultiplayerVisualEffects(effects, mpState, metrics.cellSize, dtMs / 1000);
      renderMultiplayerGame(canvas, mpState, effects, boardDisplaySize, dpr, nowMs);
    }

    window.requestAnimationFrame(onFrame);
  };

  // Auto-select Online mode if URL includes ?room=CODE
  const roomFromUrl = new URLSearchParams(window.location.search).get('room');
  if (roomFromUrl) {
    const clean = normalizeRoomCode(roomFromUrl);
    if (clean.length >= 4) {
      switchPlayMode('online');
      roomCodeInput.value = clean;
      setOnlineStatus(`Room ${clean} pre-filled from invite link. Click Join!`);
    }
  }

  renderLeaderboard();
  syncHud();
  syncOverlay();
  window.requestAnimationFrame(onFrame);
}

if (typeof document !== 'undefined') {
  initApp();
}
