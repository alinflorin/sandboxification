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

Early but playable: a WebGPU compute-shader falling-sand world (sand, water, lava, fire, acid, ice and 20+ more elements) where **temperature matters**: things melt, boil, freeze, ignite and glow. Pick an element from the dock, paint with the mouse, and drop Havok crates from the Rigid tab.

## Getting started

Requires Node and pnpm, and a WebGPU-capable browser (recent Chrome/Edge).

```sh
pnpm install
pnpm dev
```

The world is a 2D grid simulated entirely on the GPU: a 2x2 block cellular automaton handles gravity, sliding and flow (with fall momentum and splashes), and a second pass handles heat diffusion, phase changes and reactions. Elements are plain data in `src/sim/elements.ts`.

Controls: **Space** pause, **.** step, **S** speed, **[ ]** brush size, **B** brush shape, **C** clear, **/** find an element, **1-9** pick an element in the current category, **Esc** menu.

In dev mode, press **F2** to toggle the Babylon Inspector (scene tree, physics, GPU info). It is not included in production builds.

Formatting is handled by Oxfmt (Prettier-compatible) per `.oxfmtrc.json` and `.editorconfig`; linting config is in `.oxlintrc.json`. Tests are colocated as `*.test.ts`.

The game is a PWA with full offline support: after the first visit it works without a network and can be installed. The service worker only runs in production builds, so test it with `pnpm build && pnpm preview`. The build verifies that every shipped file, including the Havok WASM, is precached. Update, offline and install notices appear as toasts and dialogs.

Other scripts: `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format`, `pnpm test`.

## Contributing / project notes

Major decisions are recorded in [CLAUDE.md](CLAUDE.md) (decisions log) and summarized here. Both files are kept up to date with every major decision.
