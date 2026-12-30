# Shared offline Factorio references

## Inspect saved captures

Run `pnpm viewer` at the repository root. Open the printed local address in Edge or Chrome. The viewer discovers the private collection automatically. **Refresh collection** picks up new captures and comparison reports. Stop the launcher with Ctrl+C. It serves only the viewer and display artifacts on a random loopback port. Keep the session URL private.

The same viewer is available in **Asset Library → Captures** and as a portable file built by `pnpm viewer:build` at `dist/capture-viewer.html`. Where supported, **Remember collection** stores a directory handle for this browser and site. Select the collection root once. The browser may require another permission grant later. **Forget collection** removes the saved handle. No files are uploaded to the controller.

1. To inspect a different set once, use **Open folder**. Select a directory named by its request digest, the `captures` directory or a parent containing several runs. Include only folders you trust. The viewer never runs the scene driver.
2. Choose two captures and ticks. The camera center, image dimensions and pixels per tile must match. Focus on a placement in A to compare the same area in B, even when the entity is absent. Open **Observed state** for the recorded facts at each tick.
3. Use **1:1** for one display pixel per source pixel. **Fit** scales the preview. The two panels scroll together. **Difference** highlights pixels where any original 8-bit RGBA channel differs by more than the selected tolerance. The count covers the entire selected rectangle, including terrain and neighbors, independent of zoom.
4. **Compare with PNG** replaces B with a local full-scene 8-bit PNG from another renderer. Match its framing and tick yourself. The viewer checks dimensions and labels this file unverified.

The browser checks the request key, manifest digest, selected image and observation hashes and ticks. These checks detect changes within the chosen folder. For independent acceptance use [openReference](#shared-evidence) with the expected evidence digest to also verify the original dump and the complete run.

### Named comparisons

An optional `comparisons.json` anywhere in the chosen folder supplies bookmarks. Each side uses the full evidence digest from its own manifest. Replace the example strings with real digests. Omit `focus` for a whole scene.

```json
[
  {
    "label": "Signal before and after connection",
    "a": {"evidence": "<digest>", "tick": 55, "label": "Detached"},
    "b": {"evidence": "<digest>", "tick": 95, "label": "Connected"},
    "focus": {"name": "rail-signal", "x": 2, "y": 3, "direction": 4},
    "note": "Check the connection in the observation for each tick."
  }
]
```

Notes and optional `work` counters come from the author of the comparison. They are separate from the capture evidence. Without counters the viewer reports processing and reuse as unmeasured. A pixel match alone cannot establish reuse.

## Compare offline renders

The private capture package exports `compareRegion` and `writeScores` from
`@solarcloud7/clusterio-capture/comparison`. If the offline runner takes a file URL for
`capture/index.js`, load `new URL("./comparison.js", captureEntry)` from the same package.
Keep both files in the offline copy. The comparison module uses only Node built-ins.

Pass equally sized, packed 8-bit RGB buffers for the game, render and empty background.
Coordinates are pixels, with the right and bottom edges excluded. Omitted edges default
to the image boundaries. For example, this scores a single equipment cell.

```js
import {compareRegion, writeScores} from "@solarcloud7/clusterio-capture/comparison";

const result = compareRegion(game, render, {
  width, height, background, left, top, right: left + cellWidth, bottom: top + cellHeight,
});
const passed = await writeScores(outputFile, [{tick, ...result}]);
```

`measured` counts pixels where either image differs from the background. `changed` counts
those with a channel difference above `tolerance` (default 3). `peak` is the largest
channel difference. Empty regions and empty reports are errors. `writeScores` saves
the rows even on a mismatch and returns true only if every row has zero changes.

## Shared collection

The default root is `.local/captures/collection` under the repository. Set `FACTORIO_CAPTURE_DIRECTORY` to use another private directory. Keep it outside version control. From the repository root, `pnpm capture SCENE.json FACTORIO_ROOT` uses this root when the output argument is omitted.

Use `pnpm capture:import ROOT [ROOT...]` for existing proof directories. The importer checks each reference and its definition dump with `openReference`, registers named comparisons, and uses same-volume hard links. The old and new names share file contents. Treat both as immutable. Removing one link leaves the other intact. An invalid run, conflicting evidence for a request, or a volume boundary fails the import for that run. The importer continues checking the others and returns a nonzero status on failure.

The viewer reads `captures/<key>`, `notes/<id>/comparisons.json` and `reports/<id>/comparisons.json`. Historical images placed under `review/captures/<key>` are labeled **Review only** and excluded from automated reference lookup.

## Replay application output

Run `pnpm capture:check ATLAS STAGED_TABLES FACTOGRAPH ORIGINAL_ART_ROOT` with trusted local checkouts and private inputs. This runs the Atlas offline browser workflow and Factograph's native blueprint renderer. It needs the consumer dependencies, Edge, Atlas's staged tables directory and Factograph's art directory containing the pinned manifest and textures under each definition input key.

The belt contract identifies the original and east-shifted Space Age references by request key and evidence digest. Atlas supplies the actual browser frames for the lower half. Factograph supplies a static blueprint preview for both halves. The preview is reused when the blueprint and offset match. A tick identifies the game observation and does not imply that the preview simulates animation.

The library scores visible pixels against the empty background and reports any RGB channel difference above three. The command saves reports before failing on pixel mismatches. Filter the viewer by application name. The orange overlay covers the selected rectangle, while the report notes give scores for the tested regions. A matching report is reused on an identical replay.

## Retained source option

With the service stopped, set `FACTORIO_ASSET_DIRECTORY` to its private store and run `pnpm capture:retained SCENE.json SELECTION`. The local diagnostic receives the selected definition dump, game view, enabled mod folders and startup settings. It records evidence under the store's `captures` directory and links the verified result into the collection. Keep the collection on the same volume as the store. No service HTTP request can start this operation. The independent graphical run still requires a compatible full client and graphical environment.

The private [capture package](../packages/capture) creates a common game reference for independent renderer checks. Atlas can read tick-matched state and derive review previews. Factograph can render a blueprint and compare its own output against the same lossless pixels. Neither consumer supplies expected pixels or alignment hints to the other. Production icon requests never start captures.

## Run a reference

Use Node 24 and the workspace's frozen installation. The following example assumes a trusted full Factorio 2.1.25 Linux client with bundled runtime API documentation at `/game`, Xvfb, working OpenGL and an output directory outside Git. Keep the client and archives read-only. Run in a network-disabled container with a writable temporary directory and ample graphics memory. The stock test uses roughly 10 GiB of texture memory. Use only trusted game files, mods and scene scripts.

```sh
export LIBGL_ALWAYS_SOFTWARE=1 SDL_AUDIODRIVER=dummy
xvfb-run -a node packages/capture/cli.js packages/capture/upperRegular-line.json /game /work/proof
node packages/capture/cli.js packages/capture/upperRegular-line.json /game /work/proof
```

The first command uses the full Space Age pack. The second command should print `cached: true` and the same key and evidence digest without starting Factorio. A fresh run resolves original definitions, verifies a diagnostic dump, creates a disposable save, and runs one graphical benchmark for the full sequence of frames. All game writes occur in a separate working directory.

For a modded pack, append a directory containing `mod-list.json`, the enabled mod archives and an optional `mod-settings.dat`. Each enabled entry needs `name`, exact `version` and `enabled: true`. Include the enabled built-ins. Use `<name>_<version>.zip` for each external mod. The CLI checks any supplied SHA-1 and pins each unpinned local archive to its actual contents. The programmatic API requires explicit pins.

```sh
xvfb-run -a node packages/capture/cli.js packages/capture/upperRegular-line.json /game /work/proof /mods
```

To exercise a mod that supplies custom signal names, tints and frame assignments, generate an isolated 2.1.25 pack. Choose a new output directory for the generator.

```sh
node test/capture-fixture.mjs /work/synthetic
xvfb-run -a node packages/capture/cli.js /work/synthetic/transitions.json /game /work/proof /work/synthetic
```

The sequence starts with two unattached signals at tick 55. They connect at 95. A locomotive occupies the block at 125 and the regular signal closes. The central rail is gone at 155 and a new rail reconnects the signals at 190. Use each observation's unit numbers to check that the connection changed.

## Shared evidence

The package exports `capture({scene, executable, game, roots, mods, settings, directory, timeoutMs})`, `openReference(directory, key, expectedEvidence)` and `project(scene, worldPoint)`. Use the Asset Library's definition inputs for the full client, roots, enabled mods and optional settings bytes. Use the same output directory as the shared cache root to reuse verified definitions.

Give both consumers the returned `key` and `evidence`. Each calls `openReference` with that pair, which verifies the manifest, original dump digest, observations and each declared capture artifact. Keep the original definitions alongside the captures. Only share the references within trusted local storage.

| Output | Purpose |
| --- | --- |
| `definitions/<inputKey>/data-raw-dump.json` | Original prototype data at `result.dumpPath`. No diagnostic changes. |
| `captures/<key>/manifest.json` | Pack and runtime identities, scene, projection, graphics settings, tool hashes, source digests, shadow changes, blueprint offsets and individual artifact hashes |
| `runtime.json` | Loaded mods including the probe, startup values, feature flags, surface and pack-specific rail ordinals |
| `empty.png`, `empty.json` | Lossless background at the recorded tick |
| `<tick>.png`, `<tick>.json` | Lossless scene, screenshot and observation ticks, actual placements, rail ends, layers, connection identities and signal states |
| `<tick>.bp` | Blueprint when one can be exported. Runtime-only observations remain in the JSON. |

`result.observations.packIdentity` follows the Atlas inventory calculation using original checksums. Compare against the expected consumer pack. The diagnostic identity includes the modified dump digest and temporary mod checksum. A scene with a different pack, startup configuration, selected art, pose, tick, framing, driver or tool version gets a separate key. A renderer change can reuse the captured evidence and rerun the independent renderer check. Concurrent processes sharing the same output root coordinate through a per-key pending directory. An interrupted or damaged reference fails closed. To recover, verify no producers are running and use a fresh output directory.

## Scenes and observations

[upperRegular-line](../packages/capture/upperRegular-line.json) places seven elevated rails and two signals. At tick 95 both signals should be open and connected to the central rail. The 1664 × 1920 frame is centered at world (101504, −4096) at 64 pixels per tile. Use the image top left as the origin. Add the recorded blueprint offset to a blueprint position to get its world point before calling `project`. The engine uses high-quality uncompressed textures, all video memory, streaming off, noon and no screenshot antialiasing.

Use the exact prototype `type` and `name` for each placement, including modded entities. The type selects signal or rail observations. `direction` and `layer` default to zero. Each entity may override its `place` tick or set a `remove` tick. List observation ticks in increasing order in `frames`. A disconnected signal can have an empty connection table. A replacement rail can occupy the same position while carrying a different unit number.

For train or circuit setup, an optional trusted `driver` string is a Lua module returning a function of `(surface, tick, placed)`. It runs after placement and removal, before each potential observation. Keep captured entities in the declared list so their shadow references, positions and identities are checked. The harness expects stationary declared poses. Atlas owns validation of live transitions through its collector, ingest and viewer. A static screenshot alone proves no live transition.

### Check the rendered tick

For animation studies, reserve the top-left 216 × 12 pixels and exclude that strip
from the artwork scores. Wrap the scene before capture, then check the decoded RGBA
pixels of every requested frame before using it. The empty background has no marker.

```js
import {withTickMarker, verifyTickMarker} from "@solarcloud7/clusterio-capture/timing";

const timed = withTickMarker(scene);
const reference = await capture({...options, scene: timed});
for (const tick of reference.request.scene.frames) {
  verifyTickMarker(await readFrame(reference.folder, tick), tick);
}
```

Here `readFrame` decodes the corresponding PNG into `{width, height, data}`.
The marker draws two reference cells and the sixteen bits of the game tick.
A mismatch or unreadable cell throws, even if the observation JSON has the expected
tick. Keep the marker clear of artwork. The wrapped driver is part of the capture
identity. Ordinary scenes keep their original identity. For a timing study, capture
into a private staging directory and use `pnpm capture:import` to add the reference
to the collection. The importer checks every marked frame before linking the run.

## Verification boundaries

Only declared `draw_as_shadow` references on placed prototypes are rewritten. Each changed path receives a transparent PNG matching the original dimensions. The probe copies the modified table branches so a shared visible reference keeps its original pixels. The entire diagnostic prototype dump must equal the original with precisely those paths substituted. A missing shadow texture, unsupported declaration, wrong game or mod checksum, degraded graphics setting, failed placement, stale tick or damaged image rejects the run. Compare `unsupportedTextures` separately with the consumer's texture coverage.

`node --test test/capture.test.js` checks generated evidence, paths, placement state and rejection cases without a game. Real client checks require the local files above. Reference captures, archives and dumps stay outside the repository.
