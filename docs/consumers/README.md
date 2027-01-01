# Clusterio Asset Library consumer guides

Start with the image your application needs. A gateway button needs one planet icon. A moving train needs the correct frame from a texture. Both can use the Asset Library without knowing how to unpack a Factorio mod.

[Architecture](../architecture.md) · [Selectors & Offline Rendering](../selectors.md) · [v1 Wire Contract](../../contracts/README.md) · [Add a consumer](integrating.md)

## Service integrations

[Use one service client](service-client.md) for named icons, native originals and prepared layers. A renderer supplies the scene state. The service selects frames, reports missing layers and shares the pixel work. The examples below also cover the offline and controller interfaces.

## Which path fits?

[One package](../../packages/asset-library/README.md) provides both paths. Use a pack to look up an icon by name. Use a source or offline selector to read full textures and layer rectangles for a renderer. Both expose the same image methods (`width`, `height`, `source`, `toPNG()`, `toRGBA()`).

**Who manages the spritesheets?** An offline tool opens a catalog directory or uses `createLayerRenderer` and decides when to reload. The controller bridge tracks the service selection and invalidates stale approvals. See [how to choose a reader](integrating.md#choose-a-reader).

The examples measure the encoded PNG returned by `toPNG()`. The same 64 × 64 icon uses 16,384 bytes in RGBA and the 256 × 64 strip uses 65,536. PNG sizes vary with artwork and compression.

- [See which files cross the network](../clusterio.md) when the controller synchronizes a selection.
- [Compare four lookups](integrating.md#select-an-image) to see how a category match differs from a concrete prototype lookup.

| Consumer role | Where it runs | What it reuses | What stays in the application |
| --- | --- | --- | --- |
| [Icon consumer](chat-relay.md) | Controller | Named icons, inventory and visual digests | Permissions, badges, review and external emoji IDs |
| [Map renderer](atlas.md) | Offline tools and map viewer | Verified textures, shared picture selectors and layer ordering | Scene facts, connectivity, sheet packing, camera and drawing |
| [Direct service client](service-client.md) | Any Node 24 application | Batched icons, sprites, regions, SSE updates and verified originals | Presentation, scene state, authorization and layout |

The [published package](https://www.npmjs.com/package/@solarcloud7/clusterio-asset-library) supplies the readers and selectors used in these guides. See [Selectors and Offline Rendering](../selectors.md) for `./entities`, `./offline`, machines, belts, pipes, natural artwork, vehicles, and rails.

## What changes when a mod moves an icon?

Suppose a mod moves its iron plate artwork into a different file while preserving its contents.

1. The service follows the filename in the newly resolved prototypes. The same source bytes and layer geometry reuse the cached render.
2. A bot and a dashboard still ask for `item/iron-plate`. Neither stores a filename or sheet coordinate.
3. If the decoded pixels and dimensions match, the visual digest stays the same. A consumer can reuse a verified mapping. If the image changed, it can flag the new artwork for review.

## What does sharing save?

| Work each consumer would otherwise repeat | Shared behavior | Benefit to the next consumer |
| --- | --- | --- |
| Parse built-in paths and search versioned ZIPs | `openSources` reads only the configured roots | The same prototype filename works with extracted files or archives. |
| Interpret layered icons and crop mip strips | `AssetLibrary.buildFromGame` composes each distinct render once | A dashboard and a bot can start with the same pixels. |
| Track sheet positions in application data | The reader resolves names and checks the index and sheets | Repacking can move an icon without breaking a saved name. |
| Decode every PNG to detect changes | `getInventory` requests visual digests for all eligible icons | The service reuses saved digests. Use `listIcons` for discovery without preparing pixels. |
| Handle a changed pack during an async request | The controller revokes stale readers | A consumer can drop late results and keep the localized label. |

For a minimal integration, [read an icon from a generated fixture](integrating.md#try-a-lookup-without-factorio). For a cluster, [configure the controller integration](../clusterio.md#setup).
