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
  computeCellMetrics,
  createVisualEffects,
  getSnakePalette,
  renderGame,
  stepVisualEffects,
  triggerVisualEvent,
} from './renderer';

interface SavedPreferences {
  readonly highScore: number;
  readonly wallMode: WallMode;
  readonly difficulty: Difficulty;
  readonly muted: boolean;
  readonly playerName: string;
}

const PREFS_STORAGE_KEY = 'snake_aa_prefs_v1';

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

function mapKeyToDirection(key: string): Direction | null {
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
  const overlayFinalScoreEl = requireElement<HTMLElement>('#overlay-final-score');
  const newBestBadgeEl = requireElement<HTMLElement>('#new-best-badge');
  const playerNameInput = requireElement<HTMLInputElement>('#player-name-input');
  const overlayPrimaryBtn = requireElement<HTMLButtonElement>('#overlay-primary-btn');
  const overlaySecondaryBtn = requireElement<HTMLButtonElement>('#overlay-secondary-btn');
  const leaderboardListEl = requireElement<HTMLOListElement>('#leaderboard-list');
  const clearLeaderboardBtn = requireElement<HTMLButtonElement>('#clear-leaderboard-btn');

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
  let state: GameState = createInitialState({
    wallMode: prefs.wallMode,
    difficulty: prefs.difficulty,
    highScore: prefs.highScore,
    status: 'idle',
  });
  let runStartHighScore = prefs.highScore;
  let scoreDeltaTimer: number | null = null;
  let boardDisplaySize = 520;

  const effects = createVisualEffects();
  const sound = createSoundController(prefs.muted);

  playerNameInput.value = prefs.playerName;

  const persistPrefs = (): void => {
    prefs = {
      highScore: state.highScore,
      wallMode: state.wallMode,
      difficulty: state.difficulty,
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

  const syncControlButtons = (): void => {
    for (const btn of wallButtons) {
      const active = btn.dataset.wallMode === state.wallMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    for (const btn of difficultyButtons) {
      const active = btn.dataset.difficulty === state.difficulty;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    const muted = sound.isMuted();
    muteBtn.textContent = muted ? 'Sound: Off' : 'Sound: On';
    muteBtn.setAttribute('aria-pressed', String(muted));

    pauseBtn.disabled = state.status !== 'playing' && state.status !== 'paused';
    pauseBtn.textContent = state.status === 'paused' ? 'Resume' : 'Pause';
  };

  const syncHud = (): void => {
    scoreValueEl.textContent = String(state.score);
    bestValueEl.textContent = String(state.highScore);

    const baseMs = DIFFICULTY_SPEEDS[state.difficulty].baseMs;
    const currentMs = getTickIntervalMs(state.difficulty, state.score);
    const speedRatio = (baseMs / currentMs).toFixed(1);
    speedValueEl.textContent = `${speedRatio}×`;

    const palette = getSnakePalette(state.colorIndex);
    paletteDotEl.style.background = palette.head;
    paletteDotEl.style.color = palette.head;
    paletteNameEl.textContent = palette.name.split(' ')[0]!;

    boardFrame.classList.toggle(
      'fire-active',
      state.status === 'playing' && state.fireTicksRemaining > 0,
    );

    syncControlButtons();
  };

  const syncOverlay = (): void => {
    if (state.status === 'playing') {
      overlayEl.classList.add('hidden');
      return;
    }

    overlayEl.classList.remove('hidden');
    overlayBadgeEl.classList.remove('danger');
    overlaySummaryEl.classList.add('hidden');
    newBestBadgeEl.classList.add('hidden');
    overlaySecondaryBtn.classList.add('hidden');

    if (state.status === 'idle') {
      overlayBadgeEl.textContent = 'READY';
      overlayTitleEl.textContent = 'Ready to Slither';
      overlaySubtitleEl.textContent =
        'Eat oranges to grow & shift colors. Dodge chillies or breathe fire!';
      overlayPrimaryBtn.textContent = 'Start Game';
      return;
    }

    if (state.status === 'paused') {
      overlayBadgeEl.textContent = 'PAUSED';
      overlayTitleEl.textContent = 'Game Paused';
      overlaySubtitleEl.textContent = 'Catch your breath, then jump back into the grid.';
      overlayPrimaryBtn.textContent = 'Resume';
      overlaySecondaryBtn.classList.remove('hidden');
      return;
    }

    overlaySummaryEl.classList.remove('hidden');
    overlayFinalScoreEl.textContent = String(state.score);
    if (state.score > runStartHighScore && state.score > 0) {
      newBestBadgeEl.classList.remove('hidden');
    }

    if (state.status === 'won') {
      overlayBadgeEl.textContent = 'VICTORY';
      overlayTitleEl.textContent = 'Board Cleared!';
      overlaySubtitleEl.textContent = 'Every single cell conquered.';
      overlayPrimaryBtn.textContent = 'Play Again';
      return;
    }

    overlayBadgeEl.textContent = 'CRASHED';
    overlayBadgeEl.classList.add('danger');
    overlayTitleEl.textContent = 'Game Over';
    overlaySubtitleEl.textContent =
      state.wallMode === 'classic'
        ? 'You hit a wall or your own tail.'
        : 'You tangled into your own tail.';
    overlayPrimaryBtn.textContent = 'Play Again';
  };

  const finishRun = (): void => {
    if (state.score > 0) {
      leaderboard = recordLeaderboardScore(leaderboard, {
        player: playerNameInput.value,
        score: state.score,
        wallMode: state.wallMode,
        difficulty: state.difficulty,
      });
      saveLeaderboard(leaderboard);
      renderLeaderboard();
    }
    persistPrefs();
    syncOverlay();
  };

  const startFreshRun = (): void => {
    runStartHighScore = state.highScore;
    accumulatorMs = 0;
    effects.particles = [];
    effects.shakeIntensity = 0;
    effects.flashAlpha = 0;
    effects.shockwaveAlpha = 0;
    effects.eatPulse = 0;
    state = resetGame(state, { status: 'playing' });
    persistPrefs();
    syncHud();
    syncOverlay();
  };

  const handlePrimaryOverlayAction = (): void => {
    if (state.status === 'paused') {
      state = togglePause(state);
      syncHud();
      syncOverlay();
      return;
    }
    startFreshRun();
  };

  const handleDirectionInput = (dir: Direction): void => {
    if (state.status === 'idle') {
      startFreshRun();
    }
    state = queueDirection(state, dir);
  };

  // Measure board container responsively for crisp HiDPI rendering.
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

  // Controls event wiring
  for (const btn of wallButtons) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.wallMode as WallMode | undefined;
      if (!mode) {
        return;
      }
      state = { ...state, wallMode: mode };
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
      state = { ...state, difficulty: diff };
      persistPrefs();
      syncHud();
    });
  }

  pauseBtn.addEventListener('click', () => {
    state = togglePause(state);
    syncHud();
    syncOverlay();
  });

  muteBtn.addEventListener('click', () => {
    sound.toggleMute();
    persistPrefs();
    syncControlButtons();
  });

  playerNameInput.addEventListener('change', persistPrefs);
  overlayPrimaryBtn.addEventListener('click', handlePrimaryOverlayAction);
  overlaySecondaryBtn.addEventListener('click', startFreshRun);

  clearLeaderboardBtn.addEventListener('click', () => {
    leaderboard = [];
    saveLeaderboard(leaderboard);
    renderLeaderboard();
  });

  for (const btn of dpadButtons) {
    btn.addEventListener('click', () => {
      const dir = btn.dataset.dir as Direction | undefined;
      if (dir) {
        handleDirectionInput(dir);
      }
    });
  }

  // Touch swipe detection on canvas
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
      handleDirectionInput(dir);
    },
    { passive: true },
  );

  // Keyboard bindings
  window.addEventListener('keydown', (event) => {
    const isTyping = document.activeElement === playerNameInput;
    if (isTyping) {
      if (event.key === 'Enter') {
        event.preventDefault();
        playerNameInput.blur();
        handlePrimaryOverlayAction();
      }
      return;
    }

    const dir = mapKeyToDirection(event.key);
    if (dir) {
      event.preventDefault();
      handleDirectionInput(dir);
      return;
    }

    if (event.key === ' ' || event.key === 'p' || event.key === 'P') {
      event.preventDefault();
      if (state.status === 'idle') {
        startFreshRun();
      } else {
        state = togglePause(state);
        syncHud();
        syncOverlay();
      }
      return;
    }

    if (event.key === 'r' || event.key === 'R') {
      event.preventDefault();
      startFreshRun();
      return;
    }

    if (event.key === 'm' || event.key === 'M') {
      event.preventDefault();
      sound.toggleMute();
      persistPrefs();
      syncControlButtons();
      return;
    }

    if (event.key === 'Enter' && state.status !== 'playing') {
      event.preventDefault();
      handlePrimaryOverlayAction();
    }
  });

  // Fixed-timestep simulation + smooth 60fps+ visual animation loop
  let accumulatorMs = 0;
  let lastFrameMs = performance.now();

  const onFrame = (nowMs: number): void => {
    const dtMs = Math.min(250, Math.max(0, nowMs - lastFrameMs));
    lastFrameMs = nowMs;
    const dpr = window.devicePixelRatio || 1;
    const metrics = computeCellMetrics(boardDisplaySize, state.gridSize, dpr);

    if (state.status === 'playing') {
      accumulatorMs += dtMs;
      const tickMs = getTickIntervalMs(state.difficulty, state.score);

      while (state.status === 'playing' && accumulatorMs >= tickMs) {
        accumulatorMs -= tickMs;
        const prevScore = state.score;
        state = stepGame(state);

        if (state.lastEvent !== 'none') {
          triggerVisualEvent(effects, state, metrics.cellSize);
          sound.playEvent(state.lastEvent);

          if (state.lastEvent === 'eat_orange') {
            showScoreDelta('+1', 'positive');
          } else if (state.lastEvent === 'eat_chilli') {
            showScoreDelta(prevScore > 0 ? '-1 🔥' : '🔥', 'negative');
          }
        }

        if (state.status === 'gameover' || state.status === 'won') {
          finishRun();
          break;
        }
      }
      syncHud();
    }

    stepVisualEffects(effects, state, metrics.cellSize, dtMs / 1000);
    renderGame(canvas, state, effects, boardDisplaySize, dpr, nowMs);

    window.requestAnimationFrame(onFrame);
  };

  renderLeaderboard();
  syncHud();
  syncOverlay();
  window.requestAnimationFrame(onFrame);
}

if (typeof document !== 'undefined') {
  initApp();
}
