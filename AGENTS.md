# Working on Clusterio Asset Library

Read the [architecture overview](docs/architecture.md) before architectural work.

## Core Invariants

- **Canonical naming:** Always use **`Clusterio Asset Library`** as the project name and top-level title (never `# Factorio Asset Library`). Always describe `@solarcloud7/factorio-asset-service` as *the standalone Factorio asset service*.
- **Timeless documentation only:** Never put live status reports, pinned version numbers, PR lists, or temporary pause banners in `AGENTS.md` or `docs/` — live status belongs strictly in GitHub PRs, Issues, and Releases.
- **One doc per topic & truthful prose:** Keep zero duplicate `.md` basenames under `docs/` (excluding `README.md`), update existing docs in place instead of spawning new chapters, and verify every claim against actual code in `packages/` and `ci/`.
- **Zero legacy holdovers:** Maintain zero `FG` Mermaid node IDs, zero `graphics-*` prose holdovers, and zero broken relative markdown links.
- **Verification & cache safety:** Never write unverified renders to persistent caches, never rely on `d0`-only proofs (satisfy multi-direction prototype coverage), and never add bespoke Docker PNG or single-query capture scripts.

## Service Boundary and Consumer Agnosticism

Keep this repository strictly consumer-agnostic. Before adding code or documentation here, verify it describes only Asset Library's own generic, versioned Factorio prototype, sprite, icon, and original-texture APIs that any caller can use verbatim.

- **Asset Library** owns world-blind prototype extraction, sprite and icon selection, entity, machine, belt, pipe, natural, rail, and vehicle selectors, layer order, verified offline layer compositing, cropping/resizing verified source regions (`kind: "region"`), and the versioned service and client contracts in `contracts/`.
- **Callers / consumers** own application-specific presentation, camera, zoom, viewport, chunk storage, tile pyramids, live entity synchronization, permissions, and scene rendering.
- Keep real artwork, client installs, mod archives, credentials, full game exports, binary save parsers, and cross-repository visual proof harnesses outside Git. Runtime and CI must work without sibling checkouts. Never edit sibling repositories or import consumer internals here.

## Development Workflow

- Use Node 24 and pnpm. Test with generated images and temporary directories.
- Run focused tests while iterating (never run cold 20k-file rebuilds or heavy full-stack loops on small edits).
- Before PR handoff, run the micro-workflow scripts for the areas you changed (`pnpm run test:selectors`, `pnpm run test:service`, `pnpm run test:controller`, `pnpm run test:browser:selectors`, `pnpm run test:ui`, `pnpm run test:e2e`, plus `pnpm run test:types`, `pnpm run lint`, `pnpm run test:package`, and `git diff --check`), and review `git diff origin/main...HEAD` for determinism, cache safety, fail-loud gap symmetry, consumer-agnostic boundaries, and failure-path test coverage.
- Keep catalog lookup and validation in the shared reader, put game-file resolution and compositing in reusable offline/exporter modules, and keep the reader usable without Clusterio, Docker, or a Factorio installation. Never replace Clusterio's standard export.
