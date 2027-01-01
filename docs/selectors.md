# Selectors and Offline Rendering

[Architecture](architecture.md) · [Package Quickstart](../packages/asset-library/README.md) · [v1 Wire Contract](../contracts/README.md)

This guide documents the pure browser/Node sprite selectors, the offline layer renderer, native icon requests, and pinned source-region preparation in `@solarcloud7/clusterio-asset-library`.

## Universal entity selector (`./entities`)

`@solarcloud7/clusterio-asset-library/entities` selects static idle artwork layers for any resolved Factorio entity prototype. It runs in Node and browsers with zero Node imports and knows no downstream consumer.

```js
import {entityDirections, entityPicture, pictureBounds} from "@solarcloud7/clusterio-asset-library/entities";

for (const direction of entityDirections(prototype)) {
  const {layers, bounds, gaps, excluded} = entityPicture(prototype, {direction});
  if (gaps.length) console.warn(prototype.name, direction, gaps);
  if (bounds) console.log(direction, layers.length, pictureBounds(layers));
}
```

- **`entityPicture(prototype, options?)`** returns `{layers, bounds, gaps, excluded}` in entity drawing order (`entityOrder`), preserving full declared sprite bounds and shifts while stripping both `draw_as_shadow` layers and unflagged named shadow keys (e.g. `hand_base_shadow`, `shadow_animation`).
- **Machine delegation:** Automatically delegates `graphics_set` entities, direct machine types (`reactor`, `lab`, `generator`, `boiler`, `burner-generator`, `rocket-silo`, `agricultural-tower`, `beacon`, `thruster`), named 8-way folded ammo turrets, and fluid-connected `storage-tank` / `pump` / `pipe-to-ground` / `valve` prototypes (when `options.connections !== undefined`) to `machinePicture()`.
- **Specialized & generic prototypes:** Handles static, 4-way, 8-way, 16-way, rotated, and composite entities (solar panels, accumulators, lightning attractors, lamps, speakers, power switches, containers, combinators, display panels, walls, gates, train stops, electric poles, radars, robots, turrets, cars, roboports, inserters, cargo landing pads/bays, belts, underground belts, splitters, pipes, heat pipes, land mines, and generic `picture`/`pictures`/`sprites`/`animation` fields).
  - `transport-belt` returns body-only frame layers; curved pieces and start/end caps remain in `./belts`.
  - `underground-belt` places the full belt tile beneath the hood structure without pixel-clipping the covered half.
  - `ghost: true` or `type === "entity-ghost"` returns an explicit `unsupported-ghost` gap.
- **Options:** Extends `MachineOptions` with 16-way `direction` (`0..15`), `variation`, `pipePicture` / `pipeSides`, `heatPipePicture` (from `heatPipePictures`), `beltType` (`"input"` | `"output"`), `sideLoading`, and `safe` (for unarmed `land-mine` `picture_safe`).
- **`entityDirections(prototype)`** returns the canonical direction list to inspect for a prototype (for example, `[0]` for symmetric entities, 4-way `[0, 4, 8, 12]`, 8-way, 16-way for signals/robots, and `[0..7]` for `rail-support` matching `transitionPictures()`).

## Offline layer renderer (`./offline` and `openSources`)

`@solarcloud7/clusterio-asset-library/offline` exports `createLayerRenderer` and `compositeLayer` for compositing `RenderableLayer[]` (from `entityPicture`, `machinePicture`, `vehiclePicture`, etc.) against local game files or mod ZIPs opened via `AssetLibrary.openSources(roots)`.

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {entityPicture} from "@solarcloud7/clusterio-asset-library/entities";
import {createLayerRenderer} from "@solarcloud7/clusterio-asset-library/offline";

const roots = {core: "/game/data/core", base: "/game/data/base"};
const renderer = await createLayerRenderer({roots, cacheDirectory: "/tmp/layer-cache", cacheVersion: 1});
try {
  const {layers, gaps} = entityPicture(prototype, {direction: 0});
  const out = await renderer.render(layers, {sourcePixelsPerTile: 64, pixelsPerTile: 64});
  if ("error" in out) console.warn(out.error, out.unresolvedColors);
  else console.log(out.width, out.height, out.opaquePixels, out.cached, renderer.stats);
} finally {
  await renderer.close();
}

// Direct original texture reads without compositing:
const sources = await AssetLibrary.openSources(roots);
try {
  const texture = await sources.getTexture("__base__/graphics/icons/iron-plate.png");
  if (texture) console.log(texture.width, texture.height, (await texture.toPNG()).length);
} finally {
  await sources.close();
}
```

- **Input sources:** Pass either `{roots}` (extracted directories or versioned mod ZIPs keyed by mod name) or `{sources}` (any `{getTexture(filename)}` reader). Passing `cacheDirectory` with `{sources}` also requires `getSourceDigest(filename)` so every cache entry is bound to verified source SHA-256 digests. Unique filenames within a `render()` call are digested once, and decoded RGBA textures are cached in memory via LRU up to `maxDecodedBytes` (default 256 MiB; pass `0` to disable in-memory decoded texture caching).
- **Compositing (`compositeLayer`):** Straight-alpha (`"normal"`) and `"additive"` RGBA compositing with tint multiplication, exported separately for callers that manage their own buffers. `createLayerRenderer` uses Sharp (optional dependency) for region extraction and Lanczos3 scaling when `pixelsPerTile !== sourcePixelsPerTile` or a layer's target dimensions differ from its source region.
- **Unresolved runtime colors:** Layers carrying `runtimeTint`, `applyTint`, `recipeTint`, or `moduleTint` are excluded from compositing and listed in `unresolvedColors` rather than silently drawn white. If every layer has an unresolved color, `render()` returns `{error: "all-layers-unresolved-color", unresolvedColors}`.
- **Verified PNG disk cache:** Every rendered canvas is validated with `verifyRenderedImage()` (rejecting invalid dimensions, buffer mismatches, or fully transparent outputs unless `allowEmpty: true`) before writing to `<cacheDirectory>/objects/<sha256>.png` and `<cacheDirectory>/recipes/<key>`. Cache keys hash `layer-png-v1`, package version, `cacheVersion`, Sharp/libvips versions, pixel scales, `allowEmpty`, layer geometry/tints/blends, and every source SHA-256. Corrupt cache entries fail digest or dimension checks and re-render automatically.

## Read one native icon

Use the same snapshot for the selection, artwork and visual digest. A controller snapshot exposes this method when its provider supports it. A service snapshot can also request it. A saved catalog contains only the sizes it was built with.

The first layer sets the native resolution. The library keeps that scale and extends the transparent square only when visible artwork would be clipped. A badge can make a 256 px icon wider than 256 px. Read the returned dimensions and choose a display size in the application.

```js
export async function researchImage(pack, name) {
  const snapshot = await pack.snapshot();
  const image = await snapshot.getNativeIcon?.({type: "technology", name});
  if (!image) return;
  const png = await image.toPNG();
  await snapshot.assertCurrent();
  return {png, width: image.width, height: image.height, digest: image.digest};
}
```

`image.digest` is the `pixelDigestV1` of this image. The inventory digest belongs to the inventory size. Keep approvals tied to the dimensions and pixels that were reviewed. The native request prepares only the selected icon. It leaves `getIcon`, `getSignalIcon` and `getInventory` on their usual size policy.

Missing or incomplete artwork, or an icon requiring more than 2,048 px per side, returns `undefined`. An older service can reject this request with `INCOMPATIBLE_SERVICE` while continuing to serve the catalog. If the selection changes, open a fresh snapshot before using its images.

## Preparing selected rectangles

`snapshot.getMachines(queries)` selects layers with the pack's original sheet, position and source rectangle. Check the selection gaps and decide which layers are visible before requesting any pixels. On the same snapshot, ask for those regions together.

```js
const pieces = await snapshot.batch(visibleLayers.map(({source, region}) => ({
  kind: "region", path: source.path, sha256: source.sha256, region,
})));
for (const [index, piece] of pieces.entries()) {
  if (piece.gaps.length) throw new Error(piece.gaps[0].reason);
  const png = await piece.layers[0].image.toPNG();
  const {x, y} = visibleLayers[index];
  draw(png, x, y);
}
```

The service checks the digest against the path in that revision. A missing or changed source gives a gap. Omit `size` for native pixels. The entire sheet passes through unchanged. A smaller rectangle shares its crop with other consumers. Optional `size: {width, height}` reduces the rectangle to those exact dimensions without padding. Neither dimension may increase. The request applies no tint, opacity, placement or compositing. A region is an on-demand operation, so it cannot be declared as a readiness requirement.

When a shader uses the original channel values as data, add `sourcePixels: true` and omit `size`.
The resulting RGBA values match the same rectangle decoded from the original with `toRGBA()`.
This preserves the reader's treatment of embedded color profiles and 16-bit PNGs.
The service reuses ordinary 8-bit crops when the values agree. Older services can reject this option.

## Solid ore

Use `naturalPicture(prototype, state)` offline or `snapshot.getNaturalPictures(queries)` on a pinned service snapshot.
Supply the remaining `amount` of **one deposit** and its observed, one-based `LuaEntity.graphics_variation`.
An omitted or null variation gives a `missing-graphics-variation` gap, even on a one-column sheet.
A patch total cannot identify a deposit's picture.

```js
import {naturalPicture} from "@solarcloud7/clusterio-asset-library/natural";

const state = {amount: 15000, graphicsVariation: 8};
const offline = naturalPicture(prototype, state);
if (offline.complete) console.log(offline.layers[0].filename, offline.layers[0].region);

if (!snapshot.getNaturalPictures) throw new Error("Upgrade the Asset Library client");
const [picture] = await snapshot.getNaturalPictures([{type: "resource", name: "iron-ore", state}]);
if (picture.complete) {
  const [{source, region}] = picture.layers;
  const [piece] = await snapshot.batch([{kind: "region", path: source.path, sha256: source.sha256, region}]);
  if (piece.gaps.length) throw new Error(piece.gaps[0].reason);
  const png = await piece.layers[0].image.toPNG();
  console.log(region, png.length);
} else {
  for (const gap of picture.gaps) console.warn(gap.part, gap.field, gap.reason);
}
```

For a finite solid resource with a single `stages.sheet`, the first descending `stage_counts` entry at or below the
amount selects the row. Smaller amounts stay on the last row. The graphics variation selects the column.
The native rectangle uses zero-based pixels. `shift` contains the prototype shift in tiles. The
`randomizeVisualPosition` flag reflects `randomize_visual_position`, which defaults to true. The caller places the deposit.

Offline completeness covers selection only. The service also checks the original and rectangle, then attaches
`source` and a lazy `image` of the whole sheet. A valid body can accompany an unsupported effect with
`complete: false`. Infinite solid resources and unsupported layouts return gaps. A service without
this endpoint rejects with `INCOMPATIBLE_SERVICE`. Existing sprite and region queries keep their behavior.

## Fluid wells

Use the same `amount` and one-based `graphicsVariation` for crude oil, sulfuric acid geysers, lithium brine
and fluorine vents. Their `stage_counts: [0]` gives a single body row. The observed variation selects a column
in `stages.sheet` or the sole `stages.layers[0]`. Changing the positive amount or the initial amount of an
infinite well leaves that column unchanged. A missing or invalid observation gives no body.

These wells also have animated effects. Each unresolved animation has an `unverified-effect-phase` gap
and keeps `complete` false. A caller that can use a partial picture can still fetch the body.

```js
const [well] = await snapshot.getNaturalPictures([{type: "resource", name: "crude-oil",
  state: {amount: 300000, graphicsVariation: 3}}]);
for (const gap of well.gaps) console.warn(gap.part, gap.field, gap.reason);
const body = well.layers.find(layer => layer.role === "body");
if (body) {
  const {source, region} = body;
  const [crop] = await snapshot.batch([{kind: "region", path: source.path, sha256: source.sha256, region}]);
  if (crop.gaps.length) throw new Error(crop.gaps[0].reason);
  console.log(region, (await crop.layers[0].image.toPNG()).length);
}
```

The caller owns placement and effect visibility under buildings. Neither the body variation nor an animation
step establishes the phase of bubbles or smoke. A service with only solid ore support reports
`unsupported-fluid-stage` for wells. Pass `{wells: false}` as the third argument to `naturalPicture`
to reproduce that behavior offline.

## Nauvis trees

Use `treePicture` for static, dry-land artwork. Supply a tree prototype and observations from the
same pack. The selector preserves the native source rectangles, scale and shift in tiles of each
part. The caller owns placement and applies each part's normalized RGBA tint.

```js
import {treePicture} from "@solarcloud7/clusterio-asset-library/natural";

const state = {graphicsVariation: 2, treeStageIndex: 3, treeColorIndex: 1, treeGrayStageIndex: 0};
const picture = treePicture(prototype, state);
for (const {part, field, reason} of picture.gaps) console.warn(part, field, reason);
for (const {part, filename, region, tint} of picture.layers) {
  console.log(part, filename, region, tint === null ? "color unresolved" : tint);
}
```

- For the 15 layered Nauvis types, `graphicsVariation` selects a one-based entry in `variations`.
  The trunk comes first. The first three `treeStageIndex` values select the leaves from left to
  right. Stage 4 returns the trunk alone and records the leafless state in `excluded`. A missing
  stage leaves the trunk usable with a gap.
- A leaf cell needs a one-based `treeColorIndex` in this prototype's `colors` and a
  `treeGrayStageIndex` from 0 through 15. Gray stages move the hue toward 44 degrees along the
  shorter arc and reduce saturation to half at stage 15. Only the leaves receive this adjustment.
  An unresolved color leaves the cell available with `tint: null` and `complete: false`.
- The five dry and dead types select one entry in `pictures` using only `graphicsVariation`.
  Both layouts require an observed variation. Shadows, normal maps and water reflections are
  outside the static color layers. Unsupported layouts and effects produce gaps.

The optional `getTreePictures` method on a pinned service snapshot also validates the source files
and bounds. It returns rows in request order, including repeated names with different states. Each
layer has a lazy `image` of the whole original. Use `batch` to fetch untinted cells. The same cell
can be reused across palette and gray stages.

```js
if (snapshot.getTreePictures) {
  const [tree] = await snapshot.getTreePictures([{type: "tree", name: prototype.name, state}]);
  if (tree.complete) {
    const cells = await snapshot.batch(tree.layers.map(({source, region}) => ({
      kind: "region", path: source.path, sha256: source.sha256, region,
    })));
    for (const [i, cell] of cells.entries()) {
      if (cell.gaps.length) console.warn(cell.gaps);
      else console.log(cell.layers[0].image, tree.layers[i].tint);
    }
  } else console.warn(tree.gaps);
}
```

A client connected to an older service receives `INCOMPATIBLE_SERVICE` for the tree request.
Resource queries still use `getNaturalPictures`. Original and region requests keep their existing behavior.

## Plants

Plant rendering is experimental. It draws wind-free stills of juvenile and mature `tree-plant`,
`yumako-tree` and `jellystem` at a local pixel origin. The same observation and source bytes
produce the same layers offline and through a pinned service snapshot.

Even a complete result can differ visibly from a Factorio screenshot. The game can sample a
neighboring row of a trunk or canopy when it packs the same artwork into a different texture
atlas. On growing plants, subpixel alignment can also change which pixels are averaged or
revealed. The renderer uses a fixed local sampling grid. `complete` describes coverage of the
requested inputs and effects. It does not certify a pixel match to a game frame.

Use `plantPicture` to select the inputs for one plant and `renderPlant` to draw its color layers.
The caller supplies an observation from the same pack as the prototype. Subtract the sample tick
from the plant's observed maturity tick, including any change to that deadline. A positive
`ticksUntilGrown` selects growth. Zero and negative values select mature artwork. An unknown
deadline leaves the picture incomplete. Juveniles require the stock growth exponent of 1.
Other exponents report `unsupported-growth` without selecting mature art.

Use the tick of the frame you want to draw. For example, a deadline of 18,660 and an
observation at tick 660 give 18,000 ticks remaining. If a capture instead represents the
state after that update, its tick is 661 and the same plant has 17,999 ticks remaining.
The renderer never advances the observation on its own.

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {plantPicture, renderPlant} from "@solarcloud7/clusterio-asset-library/natural";

const state = {
  graphicsVariation: 1, treeStageIndex: 1, treeColorIndex: 1, treeGrayStageIndex: 0,
  ticksUntilGrown: tickGrown - sampleTick,
};
const sources = await AssetLibrary.openSources(roots);
try {
  const picture = plantPicture(prototype, state);
  const result = await renderPlant(picture, sources);
  if (result.complete) {
    for (const {part, width, height, shift, scale, rgba} of result.layers) {
      console.log(part, width, height, shift, scale, rgba.byteLength);
    }
  } else console.warn(result.gaps);
} finally {
  await sources.close();
}
```

Keep the whole selection, including `picture.state`. A plant's gray stage changes the leaf pixels
before the palette tint is applied. This also affects white palettes. The renderer reads the
selected rectangles in `picture.inputs`. The warp and opacity maps
are data. Only the returned `layers` are drawable. Each contains fresh, row-major straight-alpha
RGBA bytes at native resolution. Apply the supplied shift in tiles and scale once, in layer
order. The renderer has already applied tint and growth. Shadows, normal maps and reflections
are excluded. Early stages can have an empty canopy. A hidden canopy still requires its original
artwork and reveal map. An observed leafless stage needs neither. Missing or fully transparent
color sources, including juvenile soil, leave gaps. Script-driven effects with unknown state
produce an explicit gap.

For a browser or an application with its own cache, pass a function in place of `sources`.
It receives one input including `filename` and `region` and returns the untinted cropped RGBA
bytes as a `Uint8Array` or `Uint8ClampedArray`, or `undefined` for a missing file. An async
function works too. Keep the original rectangles cached separately from the rendered results
so different ages can reuse them.

On a service snapshot, request plant metadata in batches. Pass each row and the same snapshot to
the shared renderer. It fetches the pinned source regions through the existing region cache.

```js
if (snapshot.getPlantPictures) {
  const [picture] = await snapshot.getPlantPictures([{type: "plant", name: "jellystem", state}]);
  const result = await renderPlant(picture, snapshot);
  if (!result.complete) console.warn(result.gaps);
}
```

Selection checks the prototype and observations. The service also checks file identity and
bounds. Always check the rendered result for missing or empty artwork. An older service can
return `INCOMPATIBLE_SERVICE` for plant requests. Tree, resource and original requests are unchanged.

## Machine bodies offline

`@solarcloud7/clusterio-asset-library/machines` says which rectangles of which
original files make up a machine, and where they go. It works in Node and in
browsers, reads no files and knows no machine by its name. Give it a resolved
prototype from the same pack as your textures.

```js
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

// `drawLayer` is yours: cut `region` out of the file `filename`, multiply it by `tint`, and draw it with `blend`
// at x and y, `width` by `height` pixels large. These layers come from back to front.
export function drawMachine(prototype, drawLayer) {
  const {layers, gaps, bounds} = machinePicture(prototype, {direction: 4});
  for (const {path, reason} of gaps) console.warn("Missing in the picture:", path, reason);
  if (!bounds) return;
  for (const layer of layers) {
    // The game picks this color while it runs, such as red or green for a lamp. In white it would be wrong.
    const color = layer.applyTint ?? layer.recipeTint ?? layer.moduleTint ?? (layer.runtimeTint && "force");
    if (color) console.warn("Left out without its color:", layer.path, color);
    else drawLayer(layer, bounds.anchorX + layer.x, bounds.anchorY + layer.y);
  }
  return {width: bounds.width, height: bounds.height};
}
```

To draw on a map, add `x` and `y` to the centre of the entity instead.
If you leave out layers, `pictureBounds(layers)` gives the size of the rest.

Every texture of the prototype ends up in exactly one place:

- `layers` are drawn. Each has a `role`, a word from the same list as for belts
  and pipes. You get `body` and `glow`, the ordinary artwork. Ask for more with
  `roles: ["body", "glow", "shadow"]`. The game draws a `glow` once more as a light.
  Only `body` and `glow` are in drawing order. Factorio doesn't document where it
  draws a shadow or light among them, so place those yourself.
- `excluded` are known parts that this picture doesn't show, such as a frozen
  patch, another direction or a pipe connection.
- `gaps` are parts that couldn't be selected, also unknown ones from a mod. The
  layers beside them stay usable. Check for both selection gaps and unresolved
  colors before treating a picture as complete.

Each entry has a `path`, which is a place in the prototype and not a file, and a
`reason`. `exclusionReasons` and `gapReasons` list all reasons. Later versions can
add some. An invalid or misspelled option, or a graphics set
that doesn't exist, returns no layers, and `gaps` only says why.

| Option | Meaning |
| --- | --- |
| `direction` | 0 north (default), 4 east, 8 south or 12 west. Eight-way folded ammo turrets also take 2 northeast, 6 southeast, 10 southwest and 14 northwest |
| `ghost` | Pass `true` for a planned building. Returns `unsupported-ghost` and no layers |
| `resourceTarget` | Pass `"present"` for a known target, `"absent"` for an observed empty target or `"inapplicable"` when there is no mining interface. Omit when unknown |
| `fusionDisconnected` | With `connections`, pass `true` only for an isolated fusion reactor with no neighbor links |
| `heat` | Observed `{temperature, connected}` in °C with a boolean for any heat neighbor. Omit when unknown |
| `pixelsPerTile` | The size of the output. The default is 64, like most original pictures |
| `frame` | Steps since the start of the animation, from 0. Each layer starts over after its own `frames` steps |
| `active` | `true` shows the running instead of the idle animation. Effects such as smoke and fire stay excluded |
| `recipeAssigned` | Pass `false` only when the machine has no recipe. Recipe-colored working visuals are then excluded with reason `no-recipe`. Pass `true` for an assigned recipe or omit the option when unknown. Both keep the layers and their `recipeTint` requirements, even when idle |
| `fluidEmpty` | With `connections`, pass `true` for an observed empty pump or tank, `false` for fluid present, or omit for unknown contents. A pump with a fluid animation also needs `active: false` |
| `state`, `waypoint` | A visual state by its name, and a stop of a drill's head. The default is the first one |
| `wet`, `flipped` | `true` selects another graphics set of the prototype: `wet_mining_graphics_set`, `graphics_set_flipped` or `wet_mining_graphics_set_flipped`. Check that it exists first, because most machines have no flipped set and mirroring the picture would be wrong |
| `enabledVisuals` | Names of optional parts to show, such as the pipes of a foundry |
| `connections` | What each pipe connection leads to. See [pipe connections](#pipe-connections) |

To draw other things between the layers, see [several entities](#draw-several-entities).
`renderLayers` is Factorio's own list from back to front.

Colors that depend on the game stay yours. A layer with `applyTint`, `recipeTint` or
`moduleTint` is finished only when you multiply it by that color too:

| Field | Where the color comes from |
| --- | --- |
| `applyTint: "status"` | Look up the observed status (such as `no_power`) in `status_colors` of the selected graphics set. An idle animation alone does not tell you the status |
| `applyTint: "resource-color"` | The observed resource prototype's `mining_visualisation_tint` from the same pack |
| Other `applyTint` | The ore, the fluid or the visual state, as its name says |
| `recipeTint` | Look up that channel in the assigned recipe's `crafting_machine_tint`, such as `crafting_machine_tint.primary` |
| `moduleTint` | `beacon_tint` of the installed module. Without a module it is `no_modules_tint` of the graphics set. Its default is "no color", so leave the layer out then |

`runtimeTint` marks the color of the player or force, and `tintAsOverlay` says how to
apply it. When a color or its source is unknown, draw only the resolved layers, report
the missing input and keep the picture incomplete. Never substitute white.

For a normal `runtimeTint` mask without overlay, use
`blendForceMask(background, mask, forceColor)` from the machines entry point.
Supply premultiplied background and mask pixels and the observed force RGBA
unchanged, all in the range 0–1. The result is premultiplied. Multiply mask
RGBA by force RGBA component by component, then blend with factors `ONE` and
`ONE_MINUS_SRC_ALPHA`. Multiplying RGB by force alpha again darkens translucent
colors. Keep RGB values above alpha until the blend.

For a drill with a known ore, multiply the layer's RGBA tint by the ore color
component by component. An unknown target keeps the same color requirement.
An observed empty target excludes that visual as `no-resource`. An assembler
reusing the drill art has no mining interface and can exclude it as
`inapplicable-resource`. Neither observation suppresses a status lamp or a
recipe tint. Choose `wet` independently, from the enabled fluid input. A drill's
static `integration_patch` remains visible even with an empty target. Its default
render layer is `lower-object`.

### Idle pictures and unverified states

`machineDirections(prototype)` lists the headings to check. A folded, uncharged
ammo turret with named eight-way pictures uses the exact heading of both the base
and folded animation. The ammo cell stays parked at step zero. Supply the force
color for both masks. Charge effects, indicators and attack phases are excluded.
A missing heading is a gap. Attacking and rotated-sheet turrets remain unsupported.

For an idle heat exchanger or reactor with no heat neighbors, pass the measured
state, for example `heat: {temperature: 15, connected: false}`. Below the
prototype's minimum glow temperature, an exchanger uses ordinary `pipe_covers`
one tile outside each port. A reactor or heating tower uses the disconnected
patches in connection order. Connected, glowing, active, flipped and rotated
reactor poses remain unverified and report gaps. Leave out `heat` to exclude
heat connections. Fluid `connections` are independent.

The doors of a silo are closed and the slots of a beacon are empty. A tower's
parked arm needs joint angles, 3D projection and telescoping crops. There is no
supported crane pose input yet. Keep `unsupported-crane-geometry` even if the
base is visible. A primary overlay still needs the assigned recipe's primary
color. Leave `recipeAssigned` unset when the recipe was never observed.

`machinePicture` returns `unsupported-growth-stage` for plants and
`unsupported-fluid-stage` for resources with fluid products. An animation step
cannot establish growth or depletion. Use the [plant renderer](#plants) for
observed plants. For a ghost, leave the artwork out until an isolated game capture
verifies the treatment of shadows, working visuals, tint and blending. Do not
recolor the built machine as a substitute.

In a browser without a bundler, serve `machines/`, `images/layers.js` and
`pipes/index.js` from the same folders as in this package.

### Pipe connections

With the option `connections`, a picture also has the pipe ends and covers of the
machine. Storage tanks, underground pipes, pumps and valves need it for any picture.
Ask twice: the first answer says where the connections are, and the second one draws them.

```js
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

// `isConnected` is yours. It says whether a neighbour on `target` connects to this side of the machine.
export function connectedMachine(prototype, options, isConnected) {
  const {connections} = machinePicture(prototype, {...options, connections: {}});
  const states = connections.map(({path, side, target}) => [path, isConnected(side, target) ? "connected" : "open"]);
  return machinePicture(prototype, {...options, connections: Object.fromEntries(states)});
}
```

Each connection has a `path`, its `type`, the `side` it leads to, its own tile as
`position` and the next tile outside as `target`. Both are in tiles from the centre of
the entity, already turned by `direction` and mirrored by `flipped`. An `underground`
connection leads to a partner further away on that line.

| State | Meaning |
| --- | --- |
| `connected` | A neighbour is connected here |
| `open` | Nothing is connected |
| `unused` | The machine doesn't have this connection now: the recipe has no use for it, or a drill is on dry ore. A machine without a recipe has all its connections, unless the prototype sets `fluid_boxes_off_when_no_fluid_recipe` |

If the game tells you the connections of an entity, use that. Two neighbours can also
stay apart because of their fluids or connection categories. A connection that you
leave out is a gap when it changes the picture. A misspelled state returns no layers.

Layers of a pipe end or cover have the `path` of their `connection`. The parts that
`enable_working_visualisations` names are switched on for you.

An empty storage tank draws its window background behind the body, centered on
`window_bounding_box` plus the sprite's shift. Its fluid and flow layers are excluded.
Open ports alone say nothing about the contents. For filled or unobserved tanks the
window and fluid layers remain `unsupported-fluid` gaps. A zero box at the origin
can stand for no window with the one-pixel transparent core placeholder.

For a plain linked tank port, the link has no surface tile. Its path appears
in an `unknown-connection` gap instead of in the list of positioned connections.
If the tank is empty and the link is observed unpaired, pass `fluidEmpty: true`
and `"open"` at that path. Leave unknown links out. Connected links, unused
links and links with unverified artwork stay incomplete.

A pump with a fluid animation keeps an `unsupported-fluid` gap until the caller
reports both `active: false` and `fluidEmpty: true`. An idle dry pump still
draws its glass and observed pipe covers. At 64 pixels per tile a native body
can repeat a row or column. Draw **every** region in order, even if the path
and sheet recur. Adjacent pieces share source pixels but have separate
destinations. On each axis, the native rule covers an aligned cell with output
pixels from −101 through 96 and fractional origins from 0.25 through 0.75 at 1/40-pixel
steps with at most one repeat. Unsupported native shifts return
`unsupported-layout`. Other output sizes retain ordinary placement and resizing.
Pumps without a fluid animation retain their existing structural selection.

An idle fusion reactor has separate neighbor links. Report every fluid port as
`"open"` and set `fusionDisconnected: true` only when both observations are
confirmed. The selector uses the direction table and each link's category to
place the disconnected coolant and plasma sockets. Fluid ports alone cannot
establish this state. Connected or unknown links remain `unsupported-connection`.
Pictures of a pipe itself come from `pipePicture`.

### Draw several entities

`drawingOrder` sorts everything on a map from back to front. Give it each layer with
the position of its entity.

```js
import {drawingOrder} from "@solarcloud7/clusterio-asset-library/machines";

// Each entity has its position in tiles and its layers.
export const sortScene = entities =>
  entities.flatMap(({x, y, layers}) => layers.map(layer => ({x, y, layer}))).sort(drawingOrder);
```

It compares, in this order:

1. `renderLayer`
2. the y of the entity plus `depth`. The larger one is in front
3. the x of the entity. The larger one is in front
4. `secondaryDrawOrder`

Equal parts keep their input order. Pass the layers of an entity as they came and
use its centre for every part. With `connections`, machine layers return `depth: 0`.
The comparator still honors a supplied depth, including in older service answers.

A fluid pipe cover is drawn at the outer tile but sorts at the machine centre on
the `object` layer. Its `secondaryDrawOrder` is −64 when the turned and mirrored
connection's `target[1]` is negative and +64 otherwise. This uses the target row
before any sprite shift. The fluid box's render layer and secondary order apply
to the pipe end.

A pipe is `{renderLayer: "object"}`. Rails name theirs in `pictures.render_layers` of
the prototype. `beltParts` gives none, so choose one for a belt. An unknown render
layer throws a `TypeError`. The order is for ordinary artwork, not for shadows and lights.

### What is certain about connections and the order

Factorio documents the render layers, and that `secondary_draw_order` counts for parts
of one layer in one position. A saved picture of the game shows two more things. The
south is in front of the north. Among pipes, the one with the larger x is in front,
also when it was built first.

Isolated and paired tests in Factorio 2.1.25 used solid markers to distinguish
placement from draw order. They confirmed the following for the tested prototypes.

- The y came before the x, and the x before `secondaryDrawOrder`. Large and
  asymmetric machines sorted at the entity position.
- Cover order switched at the machine centre in both axes, tested down to 1/64
  tile. The ±64 thresholds held with custom fluid box orders. At exact ties the
  first-built entity appeared in front in these pairs. To reproduce those ties,
  supply the later-built entity first. The library has no construction history.
- Flipping mirrored the ports along the facing axis in all four directions.
- With `always_draw_covers`, an assembler kept covers on unused ports for a dry
  recipe. With `fluid_boxes_off_when_no_fluid_recipe` enabled, the covers disappeared
  both without a recipe and with a dry recipe. A dry drill showed no unused covers.
- The pipe ignored its own covers. On the assembler, `draw_only_when_connected`
  hid the open end while leaving its cover visible.

Belts, rails, trains, and parts with a position of their own in
`working_visualisations` weren't compared.

## Locomotives and wagons offline

`@solarcloud7/clusterio-asset-library/vehicles` does the same for locomotives and
for cargo, fluid and artillery wagons, also those of mods. You know where a train
is. The library knows which pictures it has there and where its wheels and its
cannon go.

```js
import {drawingOrder} from "@solarcloud7/clusterio-asset-library/machines";
import {rampWheels, vehiclePicture} from "@solarcloud7/clusterio-asset-library/vehicles";

// `position` and `drawData` are `position` and `draw_data` of a vehicle's `LuaEntity`. `drawLayer` is yours, as for machines.
export function drawTrain(vehicles, drawLayer) {
  const parts = vehicles.flatMap(({prototype, position: {x, y}, drawData, elevated, color}) => {
    const {orientation, slope, height, position} = drawData;
    const wheels = slope ? rampWheels(prototype, {orientation, slope, height}) : undefined;
    const {layers, gaps} = vehiclePicture(prototype, {orientation, slope, wheels, elevated});
    for (const {path, reason} of gaps) console.warn("Missing in the picture:", path, reason);
    return layers.map(layer => ({x, y, layer, at: position, color: layer.runtimeTint ? color : undefined}));
  });
  // Every wheel comes before every body, so sort the whole train and not each vehicle.
  for (const {layer, at, color} of parts.sort(drawingOrder)) drawLayer(layer, at.x * 64 + layer.x, at.y * 64 + layer.y, color);
}
```

`layers`, `excluded`, `gaps`, `bounds` and the colors are as for machines. `bounds`
and all positions belong to `draw_data.position`. The game has already moved that
position up by the height of the track, and along the track by an amount that depends
on `vertical_selection_shift`. So draw at `draw_data.position`, and use the position of
the entity only for `drawingOrder`.
`x` and `y` are whole pixels, so together with a position between two pixels they can
be one off. For the game's own pixel, add `shift`, the middle of the layer in tiles, to
the position, subtract half the size, and round only the result.
`vehicleGapReasons` lists all reasons for a gap.

Each layer also says what it is in `part`: `wheels`, `body`, `mask` for the part that
gets the color of the train, `cannon-barrel`, `cannon-base` or `lights`.

| Option | Meaning |
| --- | --- |
| `orientation` | Where the front points, from 0 to 1: 0 north, 0.25 east |
| `slope` | The height that the vehicle gains for each tile, positive when its front is higher. The default is 0 |
| `wheels` | The slope and height of the front and then the back wheels. Without them, a vehicle on a slope has no wheels and a gap |
| `elevated` | `true` for the raised level. It changes only `renderLayer` |
| `pixelsPerTile`, `roles` | As for machines |

With a service, `snapshot.getVehicles()` returns the prototype and the original files of
every vehicle of a pack in one answer. Pass that prototype to these functions.

A thousand locomotives use the same pictures. `vehicleCells(prototype)` lists each of
them once, so you can prepare them all. The layer shows
`cells[layer.picture.index]` of the sheet with the same `path`.

The library knows wheels, cannons and ramps only in exactly the four main directions,
because the game's pictures for ramps show no others. If your `orientation` can be off
by a calculation error, such as 0.2501, round it first. Otherwise a train loses its
wheels and cannon, and on a slope also its body. `gaps` names each missing part with
`unsupported-heading`.

`rampWheels` calculates `wheels` for the game's rail ramp. It returns `undefined` for a
height and slope that no vehicle can have there. For another track, give your own
`wheels`. A height alone never changes a picture.

The definitions of the game don't say everything. This was measured in pictures and
data of Factorio 2.1.25:

- On a rail ramp, the track climbs 3 tiles over a length of 14, along a cosine. Of 105
  wheels on ramps, 99 had the same picture as in the game and 6 the one next to it.
- Wheels are 0.25 tiles higher when a train points east or west. When it points north or
  south, they are closer together by a factor of 0.866. All vehicles that were measured
  have a `joint_distance` of 4, so other distances are assumed to behave the same.
- Between two pictures of a level body, the game cuts off instead of rounding. That
  comes from one wagon on a diagonal track.
- A cannon rests, points forward and has its barrel pulled back, as
  `cannon_parking_frame_count` says. The doors of a wagon are closed.
- `renderLayer` and `secondaryDrawOrder`. It isn't certain which of two coupled wagons is
  in front. `drawingOrder` puts the southern or eastern one there.

These are gaps: the wheels and the cannon between the four main directions, such as on a
curve, and shadows on a ramp or on the raised level. The only picture of wheels on a
diagonal track didn't confirm the calculated places. The others were never compared
with the game. On a curve you still get the body.

In a browser without a bundler, serve `vehicles/`, `machines/`, `images/layers.js` and
`pipes/index.js` from the same folders as in this package.

## Ground rail bodies

Use a direct service snapshot to build a static rail catalog. The first explicit
profile request can run Factorio once. Save the returned JSON with the revision's
frame table and verify their hashes together before using them offline.

```js
import {groundColumns, profileGap, uniformColumns} from "@solarcloud7/clusterio-asset-library/rails";

const snapshot = await client.forPack(selection).snapshot();
const profile = await snapshot.railProfile();
const problem = profileGap(profile);
if (problem) throw new Error(problem.reason);
const saved = JSON.stringify(profile);

// This part also runs offline in a browser with just rails/index.js and the saved data.
const at = {type: "straight-rail", name: "straight-rail", direction: 8, x: -47, y: -47};
const choice = groundColumns(JSON.parse(saved), at);
if ("reason" in choice) throw new Error(choice.reason);

// Online builders can request just the chosen body, or enumerate the distinct frames.
const query = columns1 => ({kind: "sprite", type: at.type, name: at.name,
  state: {direction: at.direction, columns1}});
const [body] = await snapshot.batch([query(choice.columns1)]);
const row = profile.rows.find(r => r.name === at.name && r.direction === at.direction);
const frames = await snapshot.batch(Array.from({length: row.count}, (_, i) => query(uniformColumns(i + 1))));
```

Check each result's `gaps` before using it. Index layers by `bodyDirection`, piece
and one-based column. Keep the original heading for the placement. A mod can
supply its own reverse picture. Identical pixels may have different shifts.

An explicit record supplies all five columns independently, including metals
and backplates. Pass only `direction` and `columns1` in its state. It needs no
measurement or coordinates. Legacy `variation` is zero-based. Body results
cover the requested five pieces only. Whole-family checks also report
unsupported attachments such as endings and fences.

### Elevated rails offline

Serve the standalone `./rails/elevated` export alongside the viewer. Use the
prototype **type** for geometry and the exact pack's **name** for artwork.
During catalog preparation, call `deckPictures` for each canonical direction.
The frame callback takes a sheet, a one-based spatial column and the column
count. Return a single handle per strip. Use `transitionPictures` for supports
and ramps. Compose each requested visible layer list at its position, split
at `cutY` in tiles before trimming, and return lower and upper handle lists.
The supported 2.1.25 layer layout is checked during preparation. A rejected
layout must not be published as covered.

For a grid-aligned rail support at 32 pixels per tile, compose the visible
layers at 64 pixels per tile first. Pass `sampleRailSupport({data, width,
height, x, y})` the tightly packed RGBA bytes and the integer top-left
offset from the support centre in native pixels. Include any trimming in
that offset. The helper copies the top-left pixel of each aligned 2 × 2
block, including alpha, and returns the same fields in 32 px/tile units.
For example, a crop at `(-4, -3)` starts with column 0 and row 1 at
`(-2, -1)`. A crop between samples returns `undefined`. Cache this frame
separately from the native one. This rule applies only to supports.

Cache those tables by pack revision. At draw time supply `selectDeck` with
the two known connections and a relative same-layer track lookup by type.
Return `undefined` from the lookup when side-track coverage is incomplete.
`selectTransition` uses downhill then uphill connectivity. Unknown connections
produce no selection. A support requires no connections.

The default is the settled scene after redraw. For a first-draw preview,
pass a final `{mode: "first-draw", earlier: [true, false]}` argument to
`fenceSections`, `selectDeck`, `rampFenceEnd` or `selectTransition`. Both
connection pairs are front then back. Pass the full physical connections
and query the full elevated neighbourhood in either mode. For each end,
set `earlier` if any connected neighbour drew earlier. For a blueprint use
smaller world Y, then smaller X for a tie. An unknown pair or an earlier
neighbour on a disconnected end gives no selection. The same crossing and
turnout geometry applies in both modes. A perpendicular track through the
centre clears the fences. An adjacent segment can still have a short cap.

Only the fences depend on earlier visibility. For example, a ramp joined
at both ends with just its downhill neighbour drawn uses fence end 4 on
both sides and has no buffers. After redraw it uses end 2 and still has
no buffers. `rampFenceEnd(connected, options)` gives that one-based index
without preparing artwork. `fenceSections` returns the two sides in spatial
column order. Both helpers are independent of the pack's render passes.
Keep off-grid clipping in the preview application. Reuse the same artwork
tables across modes. If caching selections, include the mode, connections,
earlier flags and relevant nearby tracks.

Keep the returned lists in order. Draw ramp rear before ground trains, object
and supports after them, upper between deck structure and plates, back before
metal, high between fence and foreground, and near after elevated trains.
The application owns topology, moving objects, resolution and final drawing.
This offline export does not change service attachment coverage.

## Rail and chain signals offline

`@solarcloud7/clusterio-asset-library/rails/signals` is a standalone ES module
for daylight drawing. Build one table per pack revision, prototype name and
rail layer (0 ground, 1 elevated). Use the prototype's type, including for
renamed signals.

```js
import {signalPictures, signalSites, selectSignal} from "@solarcloud7/clusterio-asset-library/rails/signals";

const table = await signalPictures(prototype.type, prototype, layer, render);
const candidates = signalSites(ends);
// Match candidates from nearby rails to the signal before selecting a frame.
const passes = selectSignal(table, {x, y, direction, layer, turns, color});
```

`render({layers, index, columns, offset, role, renderLayer})` returns a
non-null JSON handle for each distinct draw. Use the zero-based frame index
and each sprite's own `line_length ?? columns` and shift. Add the tile offset
once, including its elevation. Save the table with the matching artwork.
Unsupported layouts throw `RangeError`. Shadow, light and glow layers are
excluded.

Supply two physical rail ends as `[dx, dy, heading, layer]` relative to the
rail centre in tiles. Translate the four candidate sites to world coordinates
and match position, direction (0–15) and layer. Pass one turn per linked rail.
Use `[]` for a confirmed detached signal, which draws only the housing.
Omit `turns` for unknown links and `color` for stale or missing observations.
Regular signals support red, yellow and green. Chain signals also support blue.
Missing evidence returns `undefined` so the application can fall back. The
application places the returned handle lists in their named render passes.

For scene records, `signalAlignment({x, y, direction, turns})` returns
`alignmentOffset0` (0–11 within the heading) and `alignmentIndex0` (0–191 in
the full table). Service sprite requests use the offset as `state.alignment`.
