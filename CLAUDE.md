# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Rules

1. **Always keep `CLAUDE.md` and `README.md` up to date with major decisions.**
   - `CLAUDE.md` is for Claude/agents: conventions, constraints, decisions and their rationale.
   - `README.md` is for developers and humans: what the project is, how to run/build it, high-level architecture.
   - Any major decision (tech choice, architecture change, simulation model, dependency, file layout) must be recorded in both, in the same change that makes it.
2. **Originality first.** Sandboxels and The Powder Toy are inspiration only: study how they model elements, mixing, gravity and heat, then build something new. Do not clone their element lists, UI, art or behaviour tables. Aim for fancy new features, original elements, noticeably better physics (very important) and a polished look. Everything simulated runs on the GPU (WGSL compute), and rendering should look good (glow, lighting, heat tint), not just flat pixels.
3. **Follow The Powder Toy mainly.** It is the more mature project, so when deciding how a mechanic should work (air pressure and velocity, heat, phase changes, walls, state transitions, balance) default to The Powder Toy's model, and use Sandboxels as a secondary source. Following means studying and matching the mechanics, not copying code, element tables or art (Rule 2 still applies; the license caveat below still applies). Physics depth is the top priority: pressure, wind, temperature, buoyancy and displacement, and force exchange between the grid and rigid bodies.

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

- 2026-12-10: **Physics v2 (top priority per owner).** Rule 3 added: follow The Powder Toy mainly. New **air layer**: a coarse 4x4-cell field of velocity + pressure (`airprep` builds sources and a wall mask, `airstep` does a wave-equation update plus semi-Lagrangian advection, viscosity, damping, open world edges). Sources: element `pressure` (Blast, Compressor, Intake), `wind` (four Fans), hot gas expansion (sealed vessels pressurise), moving rigid bodies. Effects: wind pushes loose matter in `move` (scaled by `windK` from density), overpressure breaks cells (`burst` -> target: glass shatters, boomdust and nitrogel detonate, so blasts chain), pressure raises the boiling point (pressure cooker). Walls are solids that are not `porous` (grates and fans let air through); an air block with >= 6 solid cells is a wall. Keep thermal air sources limited to gas elements: hot empty air lingers and would pump pressure forever.
- 2026-12-10: **Grid <-> Havok coupling.** Crates are uploaded each frame as rotated rectangles (`setBodies`). In `move`, cells under a body are locked as immovable and loose matter inside is shoved out into free neighbours (displacement; fully submerged cells stay as hidden ghost matter). A `sense` pass (one workgroup per body, 16x16 samples) sums fluid density, centroid, air velocity and pressure gradient; a tiny async readback feeds `applyGridForces` in `src/physics.ts`: buoyancy (weight of displaced matter, at its centroid, normalised by crate density: wood 4 floats in water 6, iron 14 sinks), drag in liquids and sand, wind, blast force. Grid walls become static Havok colliders: `readSolidMask` reads the coarse wall mask back every 12 frames (only while crates exist) and `updateTerrain` rebuilds a merged-rectangle collider when its hash changes. Max 16 crates. Powder and liquid piles do not collide with crates, they only buoy and drag them.
- 2026-12-10: **Save/load.** `src/game/save.ts` (gzip, "SBX1", JSON header with the element palette by name so saves survive element changes, raw cells, crates), IndexedDB slots in `save-db.ts`, `persist.ts` glue, a Saves dialog, .sbx import/export. Keys: Ctrl+S quick save, F9 quick load, Ctrl+O saves dialog. Air is reset to calm on load.
- 2026-12-10: **Sound is fully procedural** (`src/audio/audio.ts`, Web Audio, no asset files, so nothing extra to precache). Brush sound follows the element category, ambient layers (fire crackle, lava rumble, water, steam, wind) follow a GPU `stats` pass (cell counts per element, peak pressure, peak wind, read back every 6 frames), pressure spikes trigger booms, crate impacts and splashes come from physics events. Settings: sound on/off and volume; M mutes. View overlays (V): pressure, wind, temperature.
- 2026-12-10: **Studied TPT's `Air.cpp`.** Same shape as ours (4x4-cell pressure and velocity grid, pressure <-> velocity exchange, advection, edge relaxation, walls zero velocity). The piece we lacked was **ambient air heat with convection** (hot air rises). We do it on the cell grid instead: in `move`, empty air cells swap by temperature (warm below cool trades places, probability grows with the difference), so flames, lava and heaters drive real thermal plumes that also push crates and loose matter, and hot air no longer lingers. Pressure thermal expansion stays gas-only.
- 2026-12-10: **Havok is used for more than crates.** `src/physics.ts` has a kind table: Box, Iron box, Ball (circle, bouncy, floats; GPU mask supports circles via negative halfH), Plank, Rope (a chain of `link` bodies joined with Havok `BallAndSocketConstraint`s; joints are not saved) and `chunk` debris. Grid feedback per body: buoyancy, drag, wind, blast force, and heat. Wooden bodies that sit in flames burn up (`burnt` event -> the grid gets fire and ash), and brittle ones break into four chunks when the pressure gradient is high (`shatter` event). Max 32 bodies; after the body list changes feedback is ignored for a few frames because readback is delayed. Ideas queue: electricity (wires that conduct sparks), motors and hinges, rope anchors, radial gravity.
- 2026-12-10: **UI rules.** No visible scroll bars anywhere (global `scrollbar-width: none`; lists still scroll by wheel/touch). The dock wraps its tabs and chips instead of scrolling. Toasts appear at the top centre, never over the dock. Keep every control inside a panel with a clear purpose; do not add floating one-off elements.
- 2026-12-10: **Electricity (TPT spark conduction, our own encoding).** Circuit parts keep their charge in the otherwise unused momentum nibble of solid cells: 15/14 = live, 13..1 = recovering (refractory, so pulses travel one way), 0 = idle. A spark moves one cell per step, deterministically, because `react` is double buffered. Element flags: `electric: 'wire' | 'source' | 'load'` (flags bits 1-3), `joule` (resistive heating K/step), `gate` (thermal switch), `shock: [target, p]` (electrolysis: water and saltwater make hydrogen, oil ignites, explosives detonate next to a live wire). The momentum decay in `move` skips electric parts. Render: live wires flash and bloom, lamps glow by charge. Category `circuit`: Copper, Battery, Lamp, Filament, Thermal switch (Steel conducts too).
- 2026-12-10: **Gravity modes** (G key, HUD button): down, up, left, right, inward, outward. In `move` each 2x2 block is rotated so "down" is the real gravity direction (radial picks the dominant axis toward or away from the world centre per block). Havok follows: engine gravity for the four axis modes, per-body force for radial (`applyRadialGravity`), buoyancy opposes the fall direction. The ceiling is now just above the world so gravity-up bodies stay visible.
- 2026-12-10: **More Havok joints.** Ropes are pinned to a fixed anchor. Motor = paddle on a 6-DoF hinge (Havok `Physics6DoFConstraint`, linear and X/Y angular axes locked, angular Z motorised, `setAxisMotorType` VELOCITY). See-saw = beam on a free hinge. Hubs are static spheres owned by the body (`Crate.hub`); paddle and beam are not restored from saves (joints are not saved).
- 2026-12-10: **Circuit logic.** Diodes are four elements (flag bits 4-6 hold direction + 1): a diode takes sparks only from the side opposite its direction and hands them only to the cell it points at. Stateful switch = two elements (`switch`, hidden `switch-on`) that turn into each other (`flip`): a **Signal wire** (flag bit 7) whose charge is exactly 15 (one step) flips adjacent switch cells; a flipped cell carries a marker in the top colour-seed bit for one step so the flip spreads through a block without bouncing back. Lightning (`bolt`, `grow`): air next to a _young_ bolt cell (age in the momentum nibble, < 3) becomes bolt, mostly downwards, with a two-cell leap, and only if at most 2 bolt cells touch it (8-neighbourhood), which keeps it a thin branching line; bolts are permanent electric sources, 2600 K, and decay to air. Elements stride is now 30 (slot 28 `flipTo`, 29 `grow`). Gotcha when probing with `debugRead`: 3 steps per frame aliases against the 15-step spark cycle, so sampled charge values look like 1/4/7/10/13.
- 2026-12-10: **Sand bearing.** The `sense` pass (stride 16 now) also reports how much of a body's lowest third (along gravity) is in powder. `applyGridForces` adds the part of the weight that sand carries (capacity 11 in crate-density units: wood rests, iron sinks) minus buoyancy already applied, plus sideways friction. The first crate now waits for the collider build before it spawns (otherwise it fell through walls). Pressure-gradient force on bodies raised to 60 x mass.
- 2026-12-10: **Sound for circuits.** The stats pass counts live electric cells (`stats[66]`): hum layer, random zaps by rate, thunder when a bolt appears, click when switches flip.
- 2026-12-10: **Measured** on an Intel gen-7 iGPU: about 38 fps with an empty world and 35 fps with a full world, so cost is mostly fixed per frame (the 9x9 bloom in render is the prime suspect), not per element. Optimised: the bloom now takes 25 taps (every other cell) instead of 81, giving about 43 fps empty and 41.5 full on that GPU (+13-19%). Dev helper: `window.draw(id, x0, y0, x1, y1, radius)` paints from the console (radius < 1 paints nothing; radius 1 is a 2x2 brush).
- 2026-12-10: **Frame cost profiled** with `window.sim.skip` (dev: `{air, move, react, render}` drop a pass). On the iGPU: air about 8 ms, move 7, react 12, render small, per frame at 3 steps. Fix: idle-air fast paths. `react` returns early for an air cell whose four neighbours are identical idle air (unless a bolt is two cells above), `move` returns early for a 2x2 block of identical idle air, `airprep` skips air cells. Result: about 35 -> 56 fps (vsync-bound), matter-heavy worlds about 51-54. Rule table: `a: '*'` matches any element (Void is one rule instead of one per element). Stats pass now counts 128 element ids (stats words 128-130 = peak pressure, peak wind, live count).
- 2026-12-10: **More elements** (16): Coal, Thermite (+ Slag, its white-hot flash that settles as lava), Dry ice (+ CO2, heavy gas that smothers fire), Clay (+ Mud, bakes to brick), Quicksilver, Rust (steel in brine), Neon (+ hidden Lit neon, glows next to a live wire), Fuse, Cement (+ Concrete), Uranite (self-heating ore), Snow. Mostly data only, using the existing `hold`, `shock`, `decay` and rule table.

## Commands

- `pnpm dev`: dev server
- `pnpm build`: typecheck + production build + precache verification
- `pnpm generate-pwa-assets`: regenerate PWA icons from `public/icon.svg`
- `pnpm typecheck` / `pnpm lint` / `pnpm format` / `pnpm format:check` / `pnpm test`

## Layout

- `index.html`, `src/main.ts`: entry; creates the `WebGPUEngine` and an empty scene.
- `vite.config.ts`: Vite + PWA/Workbox config and web manifest.
- `pwa-assets.config.ts`, `public/icon.svg`: PWA icon source and generator config.
- `src/physics.ts`: Havok setup, world bounds, 2D-locked crates, grid forces, terrain collider.
- `src/audio/audio.ts`: procedural sound. `src/game/save*.ts`, `persist.ts`: save/load.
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

The game plays: a GPU falling-sand world with powders, liquids, gases, solids and energy, temperature-driven phase changes, fire spread, acid, brine, moss and more, a brush with shapes and sizes, pause/step/speed, plus Havok crates. Also: air pressure and wind, explosives, walls and fans, crate buoyancy/displacement/terrain collision, save/load, procedural sound. Also: electricity (wires, batteries, lamps, filaments, electrolysis), gravity modes incl. radial, motors/hinges/anchored ropes. Also diodes, latching switches, lightning, spark sounds, and sand that carries crates. Missing: mobile tuning, balancing, more TPT elements (cloner, virus, plasma), profiling of the sense pass.
