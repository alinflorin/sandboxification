# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Rules

1. **Always keep `CLAUDE.md` and `README.md` up to date with major decisions.**
   - `CLAUDE.md` is for Claude/agents: conventions, constraints, decisions and their rationale.
   - `README.md` is for developers and humans: what the project is, how to run/build it, high-level architecture.
   - Any major decision (tech choice, architecture change, simulation model, dependency, file layout) must be recorded in both, in the same change that makes it.
2. **Originality first.** Sandboxels and The Powder Toy are inspiration only: study how they model elements, mixing, gravity and heat, then build something new. Do not clone their element lists, UI, art or behaviour tables. Aim for fancy new features, original elements, noticeably better physics (very important) and a polished look. Everything simulated runs on the GPU (WGSL compute), and rendering should look good (glow, lighting, heat tint), not just flat pixels.

## Project overview

**sandboxification** is a browser game: a falling-sand / "powder game" sandbox in the vein of _Sandboxels_ and _The Powder Toy_, but more modern.

- Runs entirely in the browser.
- **WebGPU-accelerated** rendering/simulation.
- **Babylon.js** as the 3D/rendering engine (WebGPU engine).
- **Havok** physics (Babylon's Havok integration).

## Reference projects

Inspiration and prior art for gameplay, element behaviour and simulation design:

- [The Powder Toy](https://github.com/The-Powder-Toy/The-Powder-Toy): C++ powder game with a large element set and heat/pressure/electricity simulation.
- [Sandboxels](https://github.com/R74nCom/sandboxels/): browser-based sandbox with many elements and reactions, closest to this project's platform.

Treat both as references only. Check their licenses before copying any code or assets; prefer reimplementing ideas.

## Tech stack

| Concern    | Choice                                                          |
| ---------- | --------------------------------------------------------------- |
| Platform   | Browser (WebGPU required)                                       |
| Engine     | Babylon.js (WebGPUEngine)                                       |
| Physics    | Havok (via `@babylonjs/havok`)                                  |
| Simulation | GPU-accelerated (compute shaders, WebGPU)                       |
| Language   | TypeScript (strict-ish, `erasableSyntaxOnly`)                   |
| Bundler    | Vite (scaffolded via `pnpm create vite`, `vanilla-ts` template) |
| Packages   | pnpm                                                            |
| Tests      | Vitest                                                          |
| Lint       | Oxlint                                                          |
| Format     | Oxfmt                                                           |

## Decisions log

Record major decisions here (newest last), with date and rationale.

- 2026-12-10: Project started. Stack: browser + WebGPU + Babylon.js + Havok. Genre: modern Sandboxels/Powder Toy-style sandbox.
- 2026-12-10: Lint/format toolchain: **Oxlint + Oxfmt** (the Oxc toolchain) instead of Biome. Rationale: fastest option, and consistent with the Vite/Vitest (VoidZero) ecosystem. Tradeoff: Oxfmt and type-aware linting are younger than Biome's equivalents; revisit if they cause problems.
- 2026-12-10: Bootstrapped with `pnpm create vite` (`vanilla-ts`), then stripped the demo. Language TypeScript, package manager pnpm, tests Vitest, WebGPU typings via `@webgpu/types`. Babylon is imported tree-shakably from `@babylonjs/core/...` paths (no monolithic bundle). World assumed **2D grid** for now (not yet confirmed by the owner); keep buffer layout open to 3D.
- 2026-12-10: Architecture intent: sand/liquids/gas run as a GPU cellular automaton (WGSL compute via Babylon `ComputeShader`). Havok is CPU/WASM, so it is only for discrete rigid bodies, not for particles.

- 2026-12-10: Formatting config: `.oxfmtrc.json` (Prettier-compatible options: no semicolons, single quotes, trailing commas, width 100), `.editorconfig` (LF, 2 spaces, UTF-8), `.oxlintrc.json` (typescript/unicorn/oxc/import/vitest plugins; correctness=error, suspicious=warn). Prettier itself is deliberately not installed: Oxfmt is a Prettier-compatible replacement, so a second formatter would conflict.
- 2026-12-10: Simulation logic that does not need the GPU lives in `src/sim/` as pure functions with colocated `*.test.ts` Vitest tests, since WebGPU is hard to test headlessly.

- 2026-12-10: **PWA with full offline play** via `vite-plugin-pwa` (Workbox `generateSW`). Everything is precached (JS, CSS, WASM, shaders, icons); there is no backend, so the whole game works offline after the first load. `registerType: 'prompt'`: users are asked before a new version replaces the running one, to avoid stale/silent swaps mid-game. The service worker is disabled in `pnpm dev` (production builds only; test with `pnpm build && pnpm preview`). `maximumFileSizeToCacheInBytes` is raised to 20 MiB because Babylon and the Havok WASM exceed Workbox's 2 MiB default, which would otherwise silently skip them. Icons are generated from `public/icon.svg` with `pnpm generate-pwa-assets`. **When Havok is first imported, confirm the `.wasm` shows up in the precache list in the build output.** Save data should go in IndexedDB/OPFS (call `navigator.storage.persist()`).

- 2026-12-10: **Precache guarantee.** `pnpm build` runs `scripts/check-precache.mjs` after Vite and fails if any file in `dist/` is missing from the service worker precache, or if no `.wasm` is precached. Everything is fetched at service-worker install, nothing is lazily cached at runtime, so the game is fully offline after first load. Havok is now in use (`src/physics.ts`: `HavokPhysics({ locateFile })` with the WASM imported via `?url` so Vite emits it as a hashed asset). Demo: a ground plane and click-to-drop boxes.
- 2026-12-10: **PWA UX** is custom, dependency-free DOM UI in `src/ui/` (`toast.ts`, `dialog.ts`, `ui.css`; native `<dialog>`, `aria-live` toasts, reduced-motion respected). `src/pwa.ts` owns service-worker registration: update dialog (Later/Reload), "ready offline" toast, online/offline toasts, install-prompt toast with an Install action. Babylon gotcha: `Scene.enablePhysics`/`getPhysicsEngine` are only defined by the side-effect import `@babylonjs/core/Physics/joinedPhysicsEngineComponent`; without it, `PhysicsAggregate` throws "No Physics Engine available". `enablePhysics()` in `src/physics.ts` now imports it and throws if enabling fails. Use these helpers for any future in-game notifications instead of `alert`/`confirm`.
- 2026-12-10: Icon is a pixel-art sandbox (box with sand), source `public/icon.svg`. Oxlint rules `no-new` and `import/no-unassigned-import` are off: Babylon constructors attach to the scene and CSS/side-effect imports are intentional.
- 2026-12-10: **Debug tooling:** Babylon Inspector (`@babylonjs/inspector`, devDependency), toggled with **F2**, loaded via dynamic import from `src/debug.ts` only when `import.meta.env.DEV`. It is excluded from production builds so the precache stays small.
- 2026-12-10: **World is 2D** (confirmed by the owner). A 3D voxel mode may come later on the same element rules; 2.5D lighting/depth is an option. Babylon renders the grid via an orthographic camera and a texture quad; Havok rigid bodies are locked to the 2D plane.
- 2026-12-10: **Game shell** (UI only, no simulation yet). Original design inspired by Sandboxels (top controls, category tabs plus element grid, pause/step/brush size) and The Powder Toy (element search, quick keys), but with its own look: floating glass panels, a bottom dock with category tabs and element chips, a title/pause menu, a settings dialog, and a `/` quick-search palette. State is a tiny dependency-free store (`src/game/store.ts`); `src/game/state.ts` holds game state (screen, pause, speed, brush, selected element, step/clear request tokens that the simulation will consume) and `src/game/settings.ts` holds persisted settings (localStorage, validated on load). `src/sim/elements.ts` is the element catalogue (data only; behaviour rules come later). Shortcuts: Space pause, `.` step, `S` speed, `[` `]` brush size, `B` shape, `C` clear, `/` search, `1`-`9` pick element in the current category, Esc menu. HUD uses plain DOM via `src/ui/dom.ts` (`h()` helper; custom properties go through `style.setProperty`).
- 2026-12-10: **GPU simulation (first version).** `src/sim/simulation.ts` + `src/sim/shaders.ts` (WGSL via Babylon `ComputeShader`, bindings via storage buffers, output to a storage texture shown on an orthographic-camera quad by `src/world.ts`). Grid 768x432, one u32 per cell: element id (8 bits), temperature in Kelvin (12), fall momentum (4), colour seed (8). Per step: **`move`** = Margolus 2x2 block cellular automaton (offset alternates every step; blocks are disjoint, so it runs in place with no write conflicts) doing signed-density gravity (sinking and rising, so gases/liquids/powders share one rule), diagonal sliding, liquid/gas sideways flow, and **momentum** (falling cells build momentum that turns into splash when blocked); then **`react`** (double buffered) doing energy-conserving heat diffusion with per-element conductivity and **thermal mass**, temperature phase changes (melt/boil/freeze/condense/ignite), pairwise reaction rules and decay. `tick` advances the step counter on the GPU, because params written with `queue.writeBuffer` apply to every dispatch in a frame. Everything is data driven from `src/sim/elements.ts` and packed by `src/sim/tables.ts` (unit tested); add elements there, not in WGSL. 1x speed = 3 steps/frame.
- 2026-12-10: **Original features so far** (beyond the reference games): temperature as a first-class dimension with thermal mass, fall momentum and splashing, GPU bloom/heat-haze/heat-tint rendering, and new elements (Lumen, Frost, Ember, Gel, Argent, Aether, Moss, Void, Heater, Freezer). Rigid bodies (Havok crates) are locked to the XY plane and live in the same orthographic scene; they do not yet exchange forces with the grid. Ideas queue: sand/liquid ↔ rigid-body coupling (buoyancy, displacement), pressure and wind, per-element lighting with real shadows, reactions that need more than one neighbour, chunk skipping for bigger worlds.
- 2026-12-10: Babylon gotchas for compute: `StorageBuffer` creation flags default to read/write storage; bindings need an explicit `bindingsMapping`; the storage texture is flipped vertically relative to grid rows (the render shader writes row `H-1-y`); `erasableSyntaxOnly` forbids constructor parameter properties. `window.sim.debugRead()` (dev only) reads the cell grid back for debugging.

## Commands

- `pnpm dev`: dev server
- `pnpm build`: typecheck + production build + precache verification
- `pnpm generate-pwa-assets`: regenerate PWA icons from `public/icon.svg`
- `pnpm typecheck` / `pnpm lint` / `pnpm format` / `pnpm format:check` / `pnpm test`

## Layout

- `index.html`, `src/main.ts`: entry; creates the `WebGPUEngine` and an empty scene.
- `vite.config.ts`: Vite + PWA/Workbox config and web manifest.
- `pwa-assets.config.ts`, `public/icon.svg`: PWA icon source and generator config.
- `src/physics.ts`: Havok setup, world bounds, 2D-locked crates.
- `src/world.ts`: orthographic camera, simulation quad, pointer to cell mapping.
- `src/game/painter.ts`: pointer input to brush strokes.
- `src/debug.ts`: dev-only Babylon Inspector (F2).
- `src/pwa.ts`: service worker registration and PWA UX.
- `src/ui/`: toast, dialog, HUD, menu, search, settings dialog, brush cursor, shortcuts + styles.
- `src/game/`: store, game state, persisted settings.
- `scripts/check-precache.mjs`: build-time precache check.
- `src/style.css`: fullscreen canvas.
- `src/sim/`: element catalogue and GPU tables (`elements.ts`, `tables.ts`, tested), WGSL (`shaders.ts`), GPU driver (`simulation.ts`), helpers (`grid.ts`) with colocated `*.test.ts`.

## Status

The game plays: a GPU falling-sand world with powders, liquids, gases, solids and energy, temperature-driven phase changes, fire spread, acid, brine, moss and more, a brush with shapes and sizes, pause/step/speed, plus Havok crates. Missing: save/load, rigid-body coupling with the grid, sound, mobile tuning, balancing.
