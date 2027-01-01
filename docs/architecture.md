# Clusterio Asset Library Architecture

Clusterio Asset Library shares verified Factorio icons, sprite selections, and original textures across downstream applications without coupling to any consumer. Every architectural boundary below matches the code in `packages/` and `ci/`.

## Packages and Boundaries

| Workspace | Package | Visibility | Responsibility |
| --- | --- | --- | --- |
| `packages/asset-library` | `@solarcloud7/clusterio-asset-library` | Public (lockstep) | Shared service client, Clusterio controller bridge, zero-import browser selectors, offline layer renderer & catalog SDK, synthetic test kit |
| `packages/service` | `@solarcloud7/factorio-asset-service` | Public (lockstep) | Standalone Factorio asset service (also embeddable): source acquisition, CAS store, definition dumps, rail ID probes, on-demand image cache, HTTP/SSE v1 API |
| `packages/plugin` | `@solarcloud7/clusterio-asset-library-plugin` | Public (lockstep) | Clusterio controller plugin (`asset_library`): embeds the service (or connects remotely), tracks default + per-instance exports, serves `/asset-library` |
| `packages/capture` | `@solarcloud7/clusterio-capture` | Private | Independent offline graphical reference captures for renderer verification; never invoked by asset reads |

The three public packages publish in lockstep (`asset-library` -> `service` -> `plugin`). Asset Library owns world-blind prototype extraction, icon/sprite selection, layer ordering, verified cropping/resizing, and the [v1 contracts](../contracts/README.md). Callers own camera, zoom, chunk storage, tile pyramids, permissions, and final scene rendering.

## Two First-Class Modes

### 1. Live Service Mode

`@solarcloud7/factorio-asset-service` runs standalone (`pnpm service serve`, `packages/service/cli/main.js`) or embedded in a below-normal-priority child process managed by `@solarcloud7/clusterio-asset-library-plugin` (`@solarcloud7/factorio-asset-service/embedded`).

- **Client sources:** Uses read-only mounted full clients (`FACTORIO_ASSET_CLIENT_ROOT` / `clientRoot`), locally registered copies (`register`), or optional `factorio.com` downloads via `POST /v1/clients` (enabled by `FACTORIO_ASSET_CLIENT_DOWNLOADS=true` or `clientDownloads: true`, verified against published checksums before atomic unpack).
- **Selections and per-instance exports:** Tracks named assignments (`default`, `clusterio.default`) plus per-instance Clusterio exports (`<selection>:<version>:<packId>`). Changes fan out over SSE (`GET /v1/events`) so connected clients and dashboards stay current without polling loops.
- **Eager icon preparation vs. on-demand sprites:** Both `cli/main.js` and `cli/embedded.js` pass `prepareIcons: true`. When a new selection resolves, the service eagerly prepares capped icons (`capped: true, digest: true`) for every inventory category in `limits` plus `item-group` in batches of 256 before publishing the revision pointer. Full sprites, native icons, and `kind: "region"` crops are rendered on demand and cached for reuse across callers.

### 2. Offline SDK and Browser Selectors

`@solarcloud7/clusterio-asset-library` also works without a running service or Clusterio:

- **Zero-import browser selectors:** `./entities` (`entityPicture`, `entityDirections`), `./machines`, `./belts`, `./pipes`, `./natural`, `./vehicles`, `./rails`, `./rails/elevated`, and `./rails/signals` are pure ES modules with zero Node imports. They take resolved prototypes and caller-supplied state and return deterministic layer lists, bounds, exclusions, and explicit gaps.
- **Offline Node SDK:** `AssetLibrary.openSources(roots)` reads verified original PNGs from extracted directories or versioned mod ZIPs. `./offline` exports `createLayerRenderer` (which requires the optional `sharp` dependency for cropping and Lanczos3 scaling) and `compositeLayer` (pure RGBA straight-alpha and additive compositing that works without `sharp`); `createLayerRenderer` enforces `verifyRenderedImage()` before any write, reports unresolved runtime colors in `unresolvedColors`, and persists verified outputs in a content-addressed PNG disk cache (`recipes/` + `objects/`). `AssetLibrary.resolveDefinitions`, `AssetLibrary.buildFromGame`, and `AssetLibrary.openCatalog` support offline definition resolution and file catalogs.

```mermaid
flowchart LR
    subgraph ServiceMode["Mode 1: Live Service"]
        Plugin["Clusterio plugin\n(optional controller UI)"] -->|embedded or HTTP| Svc["Standalone Factorio\nasset service"]
        Factorio["factorio.com\n(optional POST /v1/clients)"] -->|verified download| Svc
        Svc -->|HTTP v1 + SSE| Client["AssetLibrary.connectService\n/ AssetLibrary.connect"]
    end

    subgraph OfflineMode["Mode 2: Offline SDK & Browser Selectors"]
        Protos["Resolved prototypes\n(data-raw-dump.json)"] --> Selectors["Pure ES selectors\n./entities ./machines ./belts\n./pipes ./natural ./vehicles ./rails*"]
        Roots["Game dirs / mod ZIPs\n(openSources)"] --> Renderer["./offline\ncreateLayerRenderer +\ncompositeLayer"]
        Selectors --> Renderer
        Renderer --> Cache[("Verified PNG\ndisk cache")]
    end
```

## Source Acquisition and Storage

One service process owns its store via an exclusive `writer.lock` lease. At startup, `clearStaging` removes unfinished `staging/` imports left by interrupted runs, and the client registry discovers mounted folders under `clientRoot` while answering requests for existing exports.

- **Original objects (CAS):** Imported mod ZIPs are verified against their pinned SHA-1 and `info.json`, unpacked per file, and stored read-only under `objects/<aa>/<sha256>`. Stored client installations copy every regular file into the same object store. Mounted clients under `clientRoot` are verified in place (path, size, SHA-256) without copying bytes; every new Factorio launch re-verifies the tree unless `FACTORIO_ASSET_IMMUTABLE_CLIENTS=true` is explicitly configured for a guaranteed immutable volume.
- **Disposable processing cache:** Prepared crops, resizes, tints, icon composites, alpha bounds, and `pixelDigestV1` results live under `prepared/<aa>/<sha256>.png` and `operations/<aa>/<key>.json`. Cache keys hash only the algorithm version, Sharp/libvips versions, and input digests — never pack IDs, file paths, or application names — so identical artwork is shared across packs and consumers.
- **Durable records:** Mutable pointers (`assignments.json`, `clients.json`) and immutable records (`installations/`, `revisions/<revision>.json`, `definitions/<inputKey>/`, `rail-ids-v1/<revision>.json`) use atomic sibling-file renames and SHA-256 envelopes.

## Definition Resolution and Rail Probe

Definition dumps (`--dump-data`) and ground rail ID measurements (`--create` with `rail-ids.lua`) share a single serialized queue (`limitConcurrency(1)`), running at most one Factorio process per service at a time while cached reads continue serving concurrently.

- **Definition identity (`inputKey`):** Hashes game version, enabled mod pins, executable SHA-256, `doc-html/runtime-api.json` SHA-256, retained manifest IDs (`retained-folders-v1`), and startup settings SHA-256. Each run executes in a private workspace with read-only views of verified sources and checks reported version, build, edition (`full` or `steam` only), mod checksums, and prototype checksum before persisting the dump and immutable revision record.
- **Ground rail probe (`rail-ids-v1`):** Runs only on an explicit `POST /v1/revisions/{revision}/rail-profile` when no verified record exists. It adds only the control-script probe mod (`asset-library-rail-ids`), checks that runtime build, edition, mod checksums, and prototype checksum match the definition run, and persists the observed rail IDs under `rail-ids-v1/<revision>.json`. Failed probes enter a 60-second cooldown before another explicit request retries.

```mermaid
flowchart LR
    Sources["Mounted clients,\nstored copies & mod ZIPs"] --> CAS[("CAS store\nobjects/ + manifests")]
    CAS --> Queue["Serialized Factorio queue\n(max 1 process)"]
    Queue -->|"--dump-data"| Defs[("definitions/ +\nrevisions/")]
    Queue -->|"--create\n(explicit rail-profile)"| RailIDs[("rail-ids-v1/")]
    Defs --> Eager["prepareIcons: true\n(capped icons on select)"]
    Defs --> OnDemand["On-demand batch,\nsprites & regions"]
    CAS --> OnDemand
    Eager --> Prep[("Disposable cache\nprepared/ + operations/")]
    OnDemand --> Prep
    Prep --> Readers["Service clients &\nClusterio plugin"]
```

## Revisions and Recovery

Each resolved pack produces an immutable `revision` SHA-256 digest. Updating a selection advances its `generation` and pointer while preserving prior revisions so pinned snapshots can finish cleanly. Callers guard current-selection actions with `snapshot.assertCurrent()` (async on direct service snapshots, synchronous on the Clusterio controller bridge).

### Scoped Revision Opens

`definitions.open(revision, scope)` opens only the minimum state required by each route:

| Scope | Used by | Behavior |
| --- | --- | --- |
| `"prepared"` | `GET /v1/revisions/{revision}/images/{sha256}` (without `?original=`) | Reads verified PNG bytes from `prepared/` without opening definitions or originals |
| `"originals"` | `original`/`region`-only `batch`, `images/{sha256}?original=…`, `status` with original-only declarations | Loads retained source manifests without opening the definition dump |
| `"cached"` (`cacheOnly: true`) | `POST /v1/revisions/{revision}/icon-menu`, `item-group`-only icon batches | Reads the cached definition dump only; **never** launches Factorio on a cache miss |
| `"definitions"` | Icon/sprite/machine/belt/pipe/vehicle/natural/tree/plant/rail-profile queries | Opens cached definitions or resolves them via the Factorio queue |

### Readiness and Failure Recovery

- **Coverage phases:** A resolved pack with zero declared application checks has phase `resolved` (`checked: 0`). Once at least one requirement is checked, zero required gaps yields `ready`; required gaps yield `incomplete` while all other verified assets remain readable.
- **Disposable cache repair:** Missing or corrupt files in `prepared/` or `operations/` are detected by digest/dimension checks and re-rendered from verified originals on the next request.
- **Startup resilience:** Corrupt `clients.json` or individual `installations/` manifests are logged and skipped at startup (mounted clients are re-discovered automatically). A corrupt `assignments.json` halts startup rather than guessing which artwork belongs to a selection.
- **Source repair:** Damaged mod objects are reported as missing repairs and restored by re-uploading or re-importing the pinned archive; mounted client damage is detected on read/re-check and clears once the verified installation is restored.

## Further Reading

- [Selectors and Offline Rendering](selectors.md) — full API guide for `./entities`, `./machines`, `./belts`, `./pipes`, `./natural`, `./vehicles`, `./rails*`, and `./offline`
- [Run the Standalone Service](service.md) — registration, downloads, credentials, CLI, and maintenance
- [Clusterio Controller Integration](clusterio.md) — embedded service, Docker volumes, permissions, and `/asset-library`
- [v1 Wire Contract](../contracts/README.md) — HTTP endpoints, SSE events, error statuses, and icon size limits
- [Consumer Guides](consumers/README.md) — integration patterns, error codes, and testing
- [Publishing & Releases](publishing.md) — three-channel lockstep release flow (`@canary` -> `@beta` -> `@latest`)
