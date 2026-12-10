# sandboxification

A modern browser-based falling-sand / powder sandbox, in the spirit of [Sandboxels](https://sandboxels.R74n.com/) and [The Powder Toy](https://powdertoy.co.uk/).

## Highlights

- Runs in the browser, no install.
- WebGPU-accelerated.
- Built with [Babylon.js](https://www.babylonjs.com/) and [Havok](https://www.babylonjs.com/) physics.

## Tech stack

- **Platform:** modern browser with WebGPU support
- **Engine:** Babylon.js (WebGPU engine)
- **Physics:** Havok
- **Simulation:** GPU compute (WebGPU)
- **Language / tooling:** TypeScript, Vite, pnpm, Vitest
- **Lint / format:** Oxlint + Oxfmt

## Status

Early but playable: a WebGPU compute-shader falling-sand world (sand, water, lava, fire, acid, ice and about 160 elements, from thermite and neon to cloners, portals, lasers and plutonium) where **temperature matters**: things melt, boil, freeze, ignite and glow. Pick an element from the dock, paint with the mouse, and drop Havok crates from the Rigid tab.

## Getting started

Requires Node and pnpm, and a WebGPU-capable browser (recent Chrome/Edge).

```sh
pnpm install
pnpm dev
```

The world is a 2D grid simulated entirely on the GPU: a 2x2 block cellular automaton handles gravity, sliding and flow (with fall momentum and splashes), and a second pass handles heat diffusion, phase changes and reactions. Elements are plain data in `src/sim/elements.ts`.

Controls: **Space** pause, **.** step, **S** speed, **[ ]** or **mouse wheel** brush size, **right-drag** erase, **B** brush shape, **C** clear, **/** find an element, **1-9** pick an element in the current category, **Esc** menu, **G** gravity mode, **V** cycle the pressure / wind / temperature view, **M** mute, **Ctrl+S** quick save, **F9** quick load, **Ctrl+O** saves.

In dev mode, press **F2** to toggle the Babylon Inspector (scene tree, physics, GPU info). It is not included in production builds.

Formatting is handled by Oxfmt (Prettier-compatible) per `.oxfmtrc.json` and `.editorconfig`; linting config is in `.oxlintrc.json`. Tests are colocated as `*.test.ts`.

The game is a PWA with full offline support: after the first visit it works without a network and can be installed. The service worker only runs in production builds, so test it with `pnpm build && pnpm preview`. The build verifies that every shipped file, including the Havok WASM, is precached. Update, offline and install notices appear as toasts and dialogs.

Other scripts: `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format`, `pnpm test`.

## Contributing / project notes

Major decisions are recorded in [CLAUDE.md](CLAUDE.md) (decisions log) and summarized here. Both files are kept up to date with every major decision.

## Physics at a glance

- **Air layer:** a pressure and wind field runs on the GPU next to the sand. Blasts send shock waves, fans blow, sealed hot gas pressurises, and brittle walls (glass, brick, ice) burst under overpressure. Shock-sensitive Nitrogel and Boomdust chain-detonate. Pressure raises the boiling point.
- **Convection:** hot air rises and cold air sinks, so fire and lava make plumes that carry heat, smoke and light objects upward.
- **Electricity:** Copper wire carries sparks one cell per step, then recovers, so pulses run one way. Batteries emit, Lamps glow, Filaments heat up (lights oil, boils water), Thermal switches conduct only when warm, and current through water splits it into Hydrogen. Circuit logic: one-way **Diodes** (four directions), a latching **Switch** that a pulse from a **Signal wire** flips on and off, and **Lightning**: paint a dot high up and a branching bolt strikes down, sparking wires, igniting things and pushing air. Sparks hum, zap and crackle, lightning thunders and switches click.
- **Sand bearing:** loose sand under a crate carries its weight up to a capacity, so wooden crates rest on piles and heavy iron sinks slowly.
- **Gravity modes (G):** down, up, left, right, and radial inward/outward. Rigid bodies follow.
- **Havok bodies:** crates, iron crates, bouncy balls, planks, ropes pinned to an anchor, motorised paddles and see-saws on hinges.
- **Crates (Havok):** they float or sink by density (wooden Box floats in water, Iron box sinks), drag through liquids and sand, ride the wind, get thrown by blasts, displace loose matter, and collide with every wall you draw.
- **Saves:** Ctrl+S / F9, or the Saves dialog (slots in IndexedDB, plus `.sbx` file export and import).
- **Sound:** all synthesised in the browser (no audio files); toggle in Settings or with M.

### Performance notes

The simulation skips idle air: `react` and `move` return early where a cell or block is identical idle air, which is most of the world. In dev, `window.sim.skip = { air, move, react, render }` switches single passes off to see what each costs.

### Environment-aware reactions

Reactions can depend on temperature and air pressure and can trade heat (salt melts ice and chills it, acid eats metal faster when warm, steam under pressure condenses, coal under extreme pressure and heat becomes diamond, flames die in a vacuum). Wind also cools exposed hot matter. See `environmentRules()` in `src/sim/tables.ts`.

### Layers beyond the matter grid

- **Walls** (own layer): wall, stasis, air block, drafts, liquid/powder/gas-only gates, void, electric gate, zero-g, absorber.
- **Fast particles**: photons (they refract through glass, split into colours in a prism, bounce off mirrors, pass coloured filters), neutrons (moderated by water, they split plutonium and uranite), electrons and protons. Lasers, beacons, plasma and radioactive matter emit them.
- **Circuit parts with memory**: cloners and converters remember an element, portals and WiFi link by temperature channel, plus delay, detector, heat/frost/pressure/vacuum/light sensors, tesla coil, pumps.
- **Newtonian gravity** (G key, last mode): matter attracts matter; black holes, white holes and gravity wells are heavy elements.

**Render polish.** Bloom is gathered only for tiles that contain emitters (checked in workgroup memory), matter gets surface lighting and liquid glints, and output goes through a soft-shoulder tonemap with dithering.

**Look and feel.** Matter is lit from the upper left with bevels, ambient occlusion and rim light; liquids get depth shading and caustics; the backdrop is a starry night gradient with a vignette. The UI is a single glass-panel style with gradient accents and subtle motion.
