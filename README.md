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

Early stage: the WebGPU engine boots and Havok physics runs a demo (click or tap to drop boxes). No sand simulation yet.

## Getting started

Requires Node and pnpm, and a WebGPU-capable browser (recent Chrome/Edge).

```sh
pnpm install
pnpm dev
```

In dev mode, press **F2** to toggle the Babylon Inspector (scene tree, physics, GPU info). It is not included in production builds.

Formatting is handled by Oxfmt (Prettier-compatible) per `.oxfmtrc.json` and `.editorconfig`; linting config is in `.oxlintrc.json`. Tests are colocated as `*.test.ts`.

The game is a PWA with full offline support: after the first visit it works without a network and can be installed. The service worker only runs in production builds, so test it with `pnpm build && pnpm preview`. The build verifies that every shipped file, including the Havok WASM, is precached. Update, offline and install notices appear as toasts and dialogs.

Other scripts: `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format`, `pnpm test`.

## Contributing / project notes

Major decisions are recorded in [CLAUDE.md](CLAUDE.md) (decisions log) and summarized here. Both files are kept up to date with every major decision.
