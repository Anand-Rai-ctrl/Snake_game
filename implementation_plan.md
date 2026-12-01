# Serpent AA — TypeScript Multiplayer Snake Implementation Plan

## Goal
Build and deploy a responsive, visually polished **TypeScript + Vite** Snake web game (`snake_AA`) featuring Solo play, **2–4 player Local & Online Multiplayer** with **4 distinct snake designs**, rich Canvas animations & Web Audio SFX, a `localStorage` leaderboard, and **one-click Vercel deployment**.

---

## Architecture & Module Breakdown

| File | Purpose |
| --- | --- |
| `vercel.json` | Zero-config Vercel import (`framework: "vite"`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`). |
| `package.json` & `tsconfig.json` | Strict TypeScript (`7.0.2`), Vite (`8.4.0`), Vitest (`5.1.2`), and PeerJS (`peerjs`) dependencies & scripts. |
| `index.html` & `src/styles.css` | Glassmorphic dark-arcade UI, HUD stat pills, Solo / Local 2–4P / Online 2–4P controls, live Arena Standings, Local Leaderboard, Field Guide, and mobile D-pad. |
| `src/engine.ts` | Pure Solo `20 × 20` simulation (`createInitialState`, `queueDirection`, `spawnFreeCell`, `maybeSpawnChilli`, `getTickIntervalMs`, `stepGame`, `togglePause`, `resetGame`). |
| `src/multiplayer.ts` | Pure 2–4 player `24 × 24` arena engine (`createMultiplayerState`, `addMultiplayerPlayer`, `queuePlayerDirection`, `stepMultiplayerGame`) with simultaneous ticks, corner spawns, and last-snake-standing / score-tie winner resolution. |
| `src/renderer.ts` | HiDPI Canvas renderer, 6 cycling Solo palettes, 4 distinct multiplayer snake designs (**Cyber Viper**, **Solar Dragon**, **Plasma Cobra**, **Frost Bot**), pulsing oranges & chillies, eat-orange shockwaves/particles, chilli mouth fire-breath, and crash debris + screen-shake. |
| `src/network.ts` | Serverless WebRTC P2P room host & guest sessions via PeerJS (`generateRoomCode`, `roomCodeToPeerId`, `isValidNetworkMessage`, `createHostSession`, `createGuestSession`) supporting up to 4 players with `?room=` invite links. |
| `src/audio.ts` | Synthesized Web Audio API SFX (`eat_orange`, `eat_chilli`, `crash`, `win`) with mute toggle and graceful fallback. |
| `src/leaderboard.ts` | `localStorage` persistence and ranking helpers for top completed runs. |
| `src/main.ts` | Fixed-timestep `requestAnimationFrame` loop, keyboard (`Arrows`/`WASD`/`IJKL`/`TFGH`), touch swipe/D-pad, HUD/overlay state sync, and PeerJS room orchestration. |

---

## Gameplay Mechanics
- **Oranges:** `+1` point, grows the snake, and shifts the snake's color/pulse.
- **Random Chillies:** Deducts `1` point (clamped at `0`) and triggers directional **fire breath** from the snake's mouth with fiery SFX.
- **Wall Modes:** **Classic** (fatal walls, default) and **Wrap-Around** toggle.
- **Multiplayer (2–4 Players):**
  - **Local 2–4P:** Shared-keyboard battle (`P1` Arrows, `P2` WASD, `P3` IJKL, `P4` TFGH / Numpad).
  - **Online 2–4P:** Host creates a 6-character room code & shareable `?room=CODE` link; up to 3 friends join directly browser-to-browser via WebRTC (`peerjs`) with no backend server required on Vercel.

---

## Verification
- **TypeScript:** `npx tsc --noEmit` (`0` errors).
- **Unit Tests:** `npx vitest run` (`49` tests passing across `engine.test.ts`, `multiplayer.test.ts`, `renderer.test.ts`, `network.test.ts`, `leaderboard.test.ts`, and `audio.test.ts`).
- **Production Build:** `npm run build` outputs clean static assets to `dist/`.
