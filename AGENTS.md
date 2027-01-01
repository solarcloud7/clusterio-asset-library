# Working on Clusterio Asset Library

> [!CAUTION]
> **HARD BANS & RELEASE GATE (READ FIRST — ALL AGENTS)**
>
> - **Greenfield v2 active on `main` (`0.0.1-canary.52`):** `./entities`, named shadow helpers, `fencePass()`, and `verifyRenderedImage()` are live. Feature PRs onto `main` are open; `@beta` -> `@latest` promotion remains paused until visual sign-off.
> - **ZERO `factograph`:** archived outside the workspace and permanently retired. Never reference, copy, or depend on it.
> - **STRICTLY CONSUMER-AGNOSTIC:** never name, branch on, or couple to specific downstream consumers.
> - **ZERO bespoke Docker PNG or single-query capture scripts** (built-in Factorio 2.1.25 PNGs are pre-warmed offline).
> - **ZERO `d0`-only proofs:** every entity must satisfy multi-direction prototype coverage.
> - **ZERO unverified cache writes** and **ZERO cold 20k-file rebuilds** in dev loops.

Read the [architecture overview](docs/architecture/README.md) before architectural work.

Run with Node 24 and pnpm. Run `pnpm test`, `pnpm run test:package`, and `git diff --check` before pushing (and `pnpm run test:browser` for plugin-page or browser-module changes). Before pushing any branch, run a read-only self-review over `git diff origin/main...HEAD` checking determinism & cache safety, fail-loud gap symmetry, consumer-agnostic boundaries, and real failure-path tests. Use codex/ branches for changes. Keep real artwork, client installs, mod archives, credentials and full game exports outside Git. Test with generated images and temporary directories.

Keep catalog lookup and validation in the shared reader. Put game-file resolution and compositing in reusable exporter modules. Callers own presentation, permissions and scene rendering. Keep the reader usable without Clusterio, Docker or a Factorio installation. Do not depend on Clusterio test-only helpers. Never replace the standard export.

## Service Boundary and Consumer Agnosticism

Keep this repository strictly consumer-agnostic. Before adding code or documentation here, verify it describes only Asset Library's own generic, versioned Factorio prototype, sprite, icon, and original-texture APIs that any caller can use verbatim.

- **Asset Library** owns world-blind prototype extraction, sprite and icon selection, machine, belt, pipe, rail and vehicle selectors, layer order, cropping and resizing verified source regions (`kind: "region"`), and the versioned service and client contracts in `contracts/`.
- **Callers / consumers** own application-specific presentation, camera, zoom, viewport, chunk storage, tile pyramids, live entity synchronization, Discord/bot permissions, and scene rendering.
- Keep binary save parsing and cross-repository visual proof tools in the private harness. Runtime and CI must work without sibling checkouts.
- Follow the parent workspace guidance when present. Report contract gaps through private handoffs. Never edit sibling repositories or import consumer internals here.

Coordinate changes in the linked issues. Verify migration parity before retiring an existing asset path in another repository. Publishing packages and changing live services are separate steps.
