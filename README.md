# Clusterio Asset Library

[![GitHub Release](https://img.shields.io/github/v/release/solarcloud7/clusterio-asset-library?label=Release)](https://github.com/solarcloud7/clusterio-asset-library/releases)
[![Plugin Downloads](https://img.shields.io/npm/dm/%40solarcloud7%2Fclusterio-asset-library-plugin?label=Plugin%20downloads)](https://www.npmjs.com/package/@solarcloud7/clusterio-asset-library-plugin)
[![Library Downloads](https://img.shields.io/npm/dm/%40solarcloud7%2Fclusterio-asset-library?label=Library%20downloads)](https://www.npmjs.com/package/@solarcloud7/clusterio-asset-library)

[![Last Commit](https://img.shields.io/github/last-commit/solarcloud7/clusterio-asset-library?label=Last%20commit)](https://github.com/solarcloud7/clusterio-asset-library/commits/main)
[![CI Status](https://img.shields.io/github/actions/workflow/status/solarcloud7/clusterio-asset-library/ci.yml?branch=main&label=Tests)](https://github.com/solarcloud7/clusterio-asset-library/actions/workflows/ci.yml)

Share verified Factorio icons, entity/sprite layer selections, and original textures across Clusterio plugins, renderers, bots, and offline tools. Run the standalone Factorio asset service (embedded in Clusterio or separately) or use the offline SDK and zero-import browser selectors directly.

## Workspace Packages

All three public packages publish in lockstep (`asset-library` -> `service` -> `plugin`). `packages/capture` stays private and is scheduled to move out of this repository.

| Workspace | Package | Responsibility |
| --- | --- | --- |
| [asset-library](packages/asset-library) | `@solarcloud7/clusterio-asset-library` | Service client, Clusterio bridge, pure browser selectors (`./entities`, `./machines`, `./belts`, `./pipes`, `./natural`, `./vehicles`, `./rails*`), offline layer renderer (`./offline`), test kit (`./testing`) |
| [service](packages/service) | `@solarcloud7/factorio-asset-service` | Standalone Factorio asset service: source acquisition, CAS store, definition resolution, rail probes, and on-demand image cache |
| [plugin](packages/plugin) | `@solarcloud7/clusterio-asset-library-plugin` | Clusterio controller plugin (`asset_library`): embeds the service (or connects remotely), per-instance exports, `/asset-library` dashboard |
| [capture](packages/capture) | `@solarcloud7/clusterio-capture` (private) | Independent offline Factorio reference captures for renderer verification |

## Quickstart

### Live Service Client (Node 24)

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const client = AssetLibrary.connectService({
  url: process.env.FACTORIO_ASSET_URL,
  token: process.env.FACTORIO_ASSET_READ_TOKEN,
});
try {
  const snapshot = await client.forPack("clusterio.default").snapshot();
  const plate = await snapshot.getIcon({category: "item", name: "iron-plate"});
  const png = await plate?.toPNG();
  await snapshot.assertCurrent();
} finally {
  await client.close();
}
```

### Offline Selectors & Layer Renderer

Select static entity layers with zero Node imports via `@solarcloud7/clusterio-asset-library/entities` (or family selectors under `./machines`, `./belts`, `./pipes`, `./natural`, `./vehicles`, `./rails*`) and composite verified PNGs offline with `createLayerRenderer` from `@solarcloud7/clusterio-asset-library/offline` and `AssetLibrary.openSources(roots)`. See [Selectors and Offline Rendering](docs/selectors.md).

## Documentation

- [Architecture](docs/architecture.md) — packages, live service vs. offline modes, CAS storage, definition resolution, and recovery
- [Selectors and Offline Rendering](docs/selectors.md) — `./entities`, `./machines`, `./belts`, `./pipes`, `./natural`, `./vehicles`, `./rails*`, and `./offline`
- [Run the Standalone Service](docs/service.md) — client registration, `factorio.com` downloads, credentials, and CLI
- [Clusterio Controller Integration](docs/clusterio.md) — embedded service, Docker volumes, permissions, and `/asset-library`
- [Consumer Guides](docs/consumers/README.md) — service client, controller integration, error codes, and testing
- [v1 Wire Contract](contracts/README.md) — HTTP endpoints, SSE events, error codes, and icon size limits
- [Publishing & Releases](docs/publishing.md) — `@canary`, `@beta`, and `@latest` release workflow
- [Reference Captures](docs/shared-capture.md) — offline verification captures and viewer

## Verify a Candidate

- `pnpm test` — lint, TypeScript contract checks, standalone suite (`pnpm run test:standalone`), and controller suite (`pnpm run test:controller`).
- `pnpm run test:package` — packs all three public lockstep packages, builds the plugin bundle, and exercises installed tarballs in isolation.
- `pnpm run test:browser` — runs Playwright checks for the plugin dashboard and browser selectors (install Chromium once from `packages/plugin` with `npx playwright install --only-shell chromium`).
- `pnpm run test:artwork /game/data` and `pnpm run test:principal /game/data` — optional real-client verification against a clean full Factorio installation.
