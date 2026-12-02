# Architectural & Design Decisions

1. **Monorepo & Module System**:
   - Using npm workspaces (`shared`, `server`, `client`) with native Node ESM (`"type": "module"`) and TypeScript `strict: true`.
   - `shared` compiles to `shared/dist` for production/server use, while `client` aliases `@football/shared` directly to `shared/src/index.ts` in Vite for instant HMR in dev.

2. **Coordinate System**:
   - `Y` is up (`+Y`).
   - `X` is pitch length (`-X` is Blue's defended goal at `x = -26`, `+X` is Red's defended goal at `x = +26`).
   - `Z` is pitch width (`z` from `-16` to `+16`).

3. **Physics Engine (`@dimforge/rapier3d-compat`)**:
   - Chosen `compat` package so the WASM binary initializes identically via `await RAPIER.init()` in both Node.js and browser without custom bundler WASM plugins.
   - Dynamic rigid-body sphere for the ball; kinematic/velocity-driven character movement with Rapier collision/wall clamping on players for responsive arcade control without capsule-tipping artifacts.

4. **Networking & Transport**:
   - Single Express + `ws` HTTP server on `process.env.PORT` (default `3000`) listening on `0.0.0.0`.
   - WebSocket endpoint mounted at `/ws` on the same HTTP server. In Vite dev (`5173`), `/ws` proxies to `localhost:3000`; in production (`wss://${location.host}/ws` or `ws://${location.host}/ws`), client connects directly to same host/port.
   - Server ticks at `60 Hz` fixed timestep and broadcasts snapshots at `25 Hz` (every 40ms).

5. **Client Offline / Sandbox Mode**:
   - Supports an immediate local offline/practice mode (used in early milestones and still accessible from the menu as "Practice") running the same shared Rapier/movement/kick logic locally in the browser.
