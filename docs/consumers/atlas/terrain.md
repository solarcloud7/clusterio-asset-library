# Terrain artwork for Atlas and other renderers

[Atlas artwork](../atlas.md) · [Shared client](../../architecture/09-shared-client.md) · [Image preparation and reuse](../../architecture/08-processing.md)

## Artwork inputs

A renderer supplies the material, variation and observed neighbors. The pack revision identifies the effective prototypes and verified source images. Keep world coordinates and placement in the renderer. Source rectangles use pixels measured from the top left of the original sheet.

```mermaid
flowchart LR
    P["Pinned pack and original sheets"] --> S["Proposed transition selector"]
    F["Material, variation and neighbor facts"] --> S
    S --> L["Ordered layer descriptions"]
    L --> B["Batch of verified regions"]
    P --> B
    B --> R["Images or gaps"]
```

## Transition selection

The transition selector is a proposal. The [region request](../../../contracts/README.md) is available independently. A caller that already knows the rectangles can request them directly.

For example, a grass edge next to water may need a base picture and a transition mask. A shared selector would apply the prototype rules to the supplied facts and return the source path, SHA-256 digest and rectangle for each layer, plus the order and offsets needed to draw them. If the neighbor is unknown, report the missing input instead of assuming water. A renderer can still use a verified base picture when the transition is unresolved.

## Verified regions

Use [`snapshot.batch`](../../../packages/asset-library/README.md#preparing-selected-rectangles) on the same revision that supplied the source identities. Send one `kind: "region"` query per distinct rectangle.

| Field | Meaning |
| --- | --- |
| `path`, `sha256` | Original texture path and digest in the pinned pack |
| `region` | Integer `left`, `top`, `width` and `height` within that sheet |
| Optional `size` | Exact output width and height. Neither may exceed the corresponding source dimension. Omit for native pixels. |

Check each result's `gaps` before using its image. A changed digest or an out-of-bounds rectangle cannot supply the requested pixels. The caller applies offsets, masks and draw order. The service can reuse a crop across renderers and revisions when the source content and operation match. A native request for the entire sheet returns the original bytes.
