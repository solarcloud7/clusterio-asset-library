# Clusterio Asset Library

Use the same Node 24 package inside Clusterio, against a standalone Factorio asset service, or completely offline in Node and browsers. This package contains no game assets or Factorio binaries.

```sh
npm install @solarcloud7/clusterio-asset-library
```

## Quickstart

### Live Service Client

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const client = AssetLibrary.connectService({url, token});
try {
  const snapshot = await client.forPack("clusterio.default").snapshot();
  const result = await snapshot.getLayers({
    type: "rail-signal", name: "rail-signal",
    state: {direction: "east", elevation: "elevated", color: "green", alignment: 0},
  });
  for (const layer of result.layers) {
    const png = await layer.image.toPNG();
    console.log(layer.role, layer.shift, layer.scale, layer.source.sha256, png.length);
  }
  await snapshot.assertCurrent();
} finally {
  await client.close();
}
```

### Offline Selectors & Verified Layer Renderer

```js
import {entityPicture} from "@solarcloud7/clusterio-asset-library/entities";
import {createLayerRenderer} from "@solarcloud7/clusterio-asset-library/offline";

const picture = entityPicture(prototype, {direction: 4});
const renderer = await createLayerRenderer({roots, cacheDirectory});
try {
  const rendered = await renderer.render(picture.layers, {pixelsPerTile: 64});
  if (!("error" in rendered)) console.log(rendered.width, rendered.height, rendered.cached);
} finally {
  await renderer.close();
}
```

### Clusterio Controller Compatibility

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const connection = await AssetLibrary.connect(context);
const snapshot = await connection.principal().snapshot();
const image = await snapshot.getIcon({category: "space-location", name: "nauvis"});
if (image) {
  const png = await image.toPNG();
  snapshot.assertCurrent();
}
await connection.close();
```

## Package Exports

All 13 entry points published by `@solarcloud7/clusterio-asset-library`:

| Subpath | Runtime | Purpose |
| --- | --- | --- |
| `.` | Node 24 | `AssetLibrary` (`connectService`, `connect`, `openSources`, `openCatalog`, `resolveDefinitions`, `buildFromGame`, `build`), `pixelDigestV1`, `errorCodes`, `packStates`, `serviceParts` |
| `./entities` | Browser & Node | Universal static idle entity selector (`entityPicture`, `entityDirections`, `pictureBounds`, `heatPipePictures`, `entityRuleVersion`) |
| `./machines` | Browser & Node | Machine bodies, pipe connections, tint requirements, force mask blending, and global `drawingOrder` (`machinePicture`, `machineDirections`, `blendForceMask`, `renderLayers`) |
| `./belts` | Browser & Node | Transport belt animation frames and neighbor-aware parts (`beltFrame`, `beltParts`, `beltRegion`) |
| `./pipes` | Browser & Node | Pipe connection picture selection and shared layer role constants (`pipePicture`, `pipePictures`, `pipeTypes`, `layerRoles`) |
| `./natural` | Browser & Node | Solid ore, fluid wells, Nauvis trees, and experimental plant rendering (`naturalPicture`, `treePicture`, `plantPicture`, `renderPlant`) |
| `./vehicles` | Browser & Node | Locomotives and wagons on level and ramp tracks (`vehiclePicture`, `rampWheels`, `vehicleCells`) |
| `./rails` | Browser & Node | Ground rail column selection from measured `railProfile()` data (`groundColumns`, `profileGap`, `uniformColumns`) |
| `./rails/elevated` | Browser & Node | Elevated rail decks, ramps, supports, fence rules, and support downsampling (`deckPictures`, `transitionPictures`, `selectDeck`, `selectTransition`, `sampleRailSupport`) |
| `./rails/signals` | Browser & Node | Rail and chain signal frame tables, attachment sites, and alignment indices (`signalPictures`, `signalSites`, `selectSignal`, `signalAlignment`) |
| `./offline` | Node 24 | Verified offline layer renderer (`createLayerRenderer`, `compositeLayer`), Factorio definition helpers (`resolveVerified`, `createVerified`, `withArchives`), and icon/texture primitives |
| `./testing` | Node 24 | Synthetic controller test kit with zero Clusterio, service, or Factorio dependencies (`createTestLibrary`) |
| `./provider` | Node 24 *(Deprecated)* | Legacy offline catalog provider helpers (`digest`, `validateIndex`, `readPublication`, `createReaders`); retained for backwards compatibility only |

## Limits and Requirements

- **Runtime:** Node 24+. Keep optional dependencies (`sharp`) installed when using `createLayerRenderer` or offline catalog builds; read-only clients and browser selectors do not require Sharp.
- **Original textures:** Verified up to 64 MiB, 16,384 px per side, and 67,108,864 pixels total. `toPNG()` returns original bytes without decoding; only `toRGBA()` inflates raw pixels.
- **Icons:** Capped snapshots and controller reads enforce category caps (64 px or 128 px); direct and native icon requests support up to 2,048 px per side. See [icon size limits](../../contracts/README.md#icon-size-limits).
- **Errors & states:** Service and controller errors carry stable `error.code` values (`errorCodes`), and controller packs expose `pack.status()` (`packStates`).

## Documentation

- [Selectors and Offline Rendering](../../docs/selectors.md) — detailed reference for `./entities`, `./offline`, `./machines`, `./belts`, `./pipes`, `./natural`, `./vehicles`, `./rails*`, native icons, and regions
- [Architecture](../../docs/architecture.md) — live service vs. offline modes, storage, definitions, and recovery
- [Service Client Guide](../../docs/consumers/service-client.md) — batches, SSE change events, sprites, and snapshots
- [Consumer Integration Guide](../../docs/consumers/integrating.md) — controller bridge, error codes, pack states, icon menus, and test kit
- [v1 Wire Contract](../../contracts/README.md) — HTTP endpoints, schemas, and icon size limits
