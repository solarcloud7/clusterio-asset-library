# Working on Clusterio Asset Library

Read the [architecture overview](docs/architecture/README.md) before architectural work.

Run with Node 24 and pnpm. Run the workspace tests and git diff --check before pushing. Use codex/ branches for changes. Keep real artwork, client installs, mod archives, credentials and full game exports outside Git. Test with generated images and temporary directories.

Keep catalog lookup and validation in the shared reader. Put game-file resolution and compositing in reusable exporter modules. Consumers own presentation, Discord permissions and map rendering. Keep the reader usable without Clusterio, Docker or a Factorio installation. Do not depend on Clusterio test-only helpers. Never replace the standard export.

## Boundary with Clusterio Atlas and Other Consumers

Apply the **Second Consumer Test** before adding code or documentation here. *Would a standalone blueprint renderer such as Factograph or a Discord bot such as Chat Relay use this verbatim?*

- **Asset Library** owns world-blind prototype extraction, sprite and icon selection, machine, belt, pipe, rail and vehicle selectors, layer order, cropping and resizing verified source regions (`kind: "region"`), and the versioned service and client contracts in `contracts/`.
- **Clusterio Atlas** owns camera, zoom, viewport, chunk storage, tile pyramids, live entity synchronization and map architecture documentation.
- Keep binary save parsing and cross-repository visual proof tools in the private harness. Runtime and CI must work without sibling checkouts.
- Follow the parent workspace guidance when present. Report contract gaps through private handoffs. Never edit sibling repositories or import Atlas internals here.

Coordinate changes in the linked issues. Verify migration parity before retiring an existing asset path in another repository. Publishing packages and changing live services are separate steps.
