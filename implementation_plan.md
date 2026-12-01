# Serpent AA — TypeScript Multiplayer Snake Implementation Plan

## Goal
Build and deploy a responsive, visually polished **TypeScript + Vite** Snake web game (`snake_AA`) featuring Solo play, **2–4 player Local & Online Multiplayer** with **4 selectable snake designs**, rich Canvas animations & Web Audio SFX, a `localStorage` leaderboard, and **one-click Vercel deployment**.

---

## Architecture & Module Breakdown

| File | Purpose |
| --- | --- |
| `vercel.json` | Zero-config Vercel import (`framework: "vite"`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`). |
| `package.json` & `tsconfig.json` | Strict TypeScript (`7.0.2`), Vite (`8.4.0`), Vitest (`5.1.2`), and PeerJS (`1.5.5`) dependencies & scripts. |
| `index.html` & `src/styles.css` | Glassmorphic dark-arcade UI, HUD stat pills, Solo / Local 2–4P / Online 2–4P controls, **Choose Your Snake** 2×2 card picker, live Arena Standings, Local Leaderboard, Field Guide, and mobile D-pad. |
| `src/engine.ts` | Pure Solo `20 × 20` simulation (`createInitialState`, `queueDirection`, `spawnFreeCell`, `maybeSpawnChilli`, `getTickIntervalMs`, `stepGame`, `togglePause`, `resetGame`). |
| `src/multiplayer.ts` | Pure 2–4 player `24 × 24` arena engine (`createMultiplayerState`, `addMultiplayerPlayer`, `pickAvailableDesign`, `setPlayerDesign`, `queuePlayerDirection`, `stepMultiplayerGame`) with simultaneous ticks, corner spawns, unique snake assignments, and winner resolution. |
| `src/renderer.ts` | HiDPI Canvas renderer, 6 cycling Solo palettes, 4 distinct multiplayer snake designs (**Cyber Viper**, **Solar Dragon**, **Plasma Cobra**, **Frost Bot**) with player name labels above heads, pulsing oranges & chillies, eat shockwaves/particles, chilli mouth fire-breath, and crash debris + screen-shake. |
| `src/network.ts` | Serverless WebRTC P2P room host & guest sessions via PeerJS (`generateRoomCode`, `roomCodeToPeerId`, `isValidNetworkMessage`, `createHostSession`, `createGuestSession`) with `conn.open` outbound queuing, JSON serialization, Google + Cloudflare STUN servers, `?room=` invite links, and live `select_design` sync. |
| `src/audio.ts` | Synthesized Web Audio API SFX (`eat_orange`, `eat_chilli`, `crash`, `win`) with mute toggle and graceful fallback. |
| `src/leaderboard.ts` | `localStorage` persistence and ranking helpers for top completed runs. |
| `src/main.ts` | Fixed-timestep `requestAnimationFrame` loop, keyboard (`Arrows`/`WASD`/`IJKL`/`TFGH`), touch swipe/D-pad, HUD/overlay state sync, snake picker wiring, Host `Start Match` orchestration, and PeerJS room sync. |

---

## Gameplay Mechanics
- **Oranges:** `+1` point, grows the snake, and shifts the snake's color/pulse.
- **Random Chillies:** Deducts `1` point (clamped at `0`) and triggers directional **fire breath** from the snake's mouth with fiery SFX.
- **Wall Modes:** **Classic** (fatal walls, default) and **Wrap-Around** toggle.
- **Multiplayer (2–4 Players):**
  - **Local 2–4P:** Shared-keyboard battle (`P1` Arrows, `P2` WASD, `P3` IJKL, `P4` TFGH / Numpad) with per-player snake design buttons.
  - **Online 2–4P:** Players pick from 4 distinct snake designs before hosting/joining or inside the lobby (unclaimed designs stay selectable, claimed ones show `Taken by <Name>`). Host opens a 6-character room code & `?room=CODE` invite link via WebRTC (`peerjs`) and launches the match anytime with `Start Match (N/4)`.

---

## Verification
- **TypeScript:** `npx tsc --noEmit` (`0` errors).
- **Unit Tests:** `npx vitest run` (**50** tests passing across `engine.test.ts` [22], `renderer.test.ts` [12], `multiplayer.test.ts` [7], `leaderboard.test.ts` [4], `network.test.ts` [3], and `audio.test.ts` [2]).
- **Production Build:** `npm run build` outputs clean static assets to `dist/`.
