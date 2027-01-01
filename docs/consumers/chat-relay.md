# Controller icon consumers • Discord and bot icons

[Consumer guides](README.md) · [Add a consumer](integrating.md) · [Clusterio setup](../clusterio.md)

A controller consumer connects once through `AssetLibrary.connect(context)`. It resolves the effective pack ID and calls `connection.forPack(id)`. The [Clusterio Asset Library plugin](../clusterio.md) publishes only the controller default pack. A different instance assignment receives no art. The provider supplies Factorio artwork to the controller. The text fallback works without a publication.

A controller plugin's image reader and the [provider fixture](#shared-synthetic-fixture) define the behavior used here. New consumers can implement it through one package. Keep application state and approval policy in the consumer.

## When does a preview become an upload?

```mermaid
flowchart TD
  P["Consumer checks the effective pack against the default"] --> S["Pin one snapshot for this review"]
  S --> I["getInventory lists unique names, sources and digests"]
  I --> V{"Verified emoji for this artwork?"}
  V -->|Yes| R["Reuse its external ID"]
  V -->|No| A["Read selected pixels and compose the preview"]
  A --> D{"Approved for upload?"}
  D -->|No| N["Leave target unchanged"]
  D -->|Yes| C{"Same snapshot identity and matching artwork?"}
  C -->|Yes| U["Check freshness and upload"]
  C -->|No| F["Discard the selection and refresh"]
```

The library [looks up the requested name](integrating.md#select-an-image) in the pinned revision. Withdrawing a publication invalidates the snapshot. Missing or ambiguous artwork leaves the message with its localized label.

**Example • legendary iron plate.** The reader supplies `item/iron-plate` and `quality/legendary` separately. The consumer draws the badge in the lower left for a selected variant. It chooses the upload size and decides which synced emoji a message can use. The same base icon can appear in a plain item list.

| Task | Shared work | Consumer benefit |
| --- | --- | --- |
| List items, qualities, locations, technologies and achievements | `getInventory` requests names and digests in batches | Reuse cached digests on refresh. A first request can prepare every eligible icon. |
| Display a preview | A selected image supplies `toRGBA()` for compositing and `toPNG()` for display | Request 32 px previews for visible rows while retaining detail for uploads up to 128 px |
| Repack a sheet | `pixelDigestV1` describes the pixels and dimensions independently of coordinates | Unchanged artwork can reuse a verified mapping after a sheet moves |
| Miss an icon | Return no image | Keep the localized text |

## What changes for an operator?

1. Check the consumer's icon status view for the intended pack.
2. Review changed images and slot usage. A catalog refresh updates inventory without uploading or deleting external assets.
3. Approve the selection in the consumer. The controller verifies the current revision and actual composed image before an upload. If the catalog changes during review, choose **Refresh** and review the new selection.

Opening a preview or reading a message never starts an export. The [consumer contracts](#contract-tests-across-repositories) also verify that withdrawing a publication clears the artwork and invalidates stale plans. Reuse the [controller integration pattern](integrating.md#read-from-a-controller-plugin) and keep messaging permissions and approval policy in the consumer.

## When artwork changes

The [controller plugin](../clusterio.md) follows the default pack. The [independent service](../service.md) verifies retained files, resolves the definitions and prepares artwork on request. Clusterio's standard export is outside this path.

The client and plugin in this workspace support the existing synchronous controller guard. Direct service snapshots support long reads and require an asynchronous freshness check before a current-selection action. See the [service examples](service-client.md#icons-and-visual-digests) and [snapshot guards](../architecture/10-revisions.md#before-an-external-action).

The provider contract covers the calls routed through it. Whether every consumer view uses those calls depends on the caller. Separately, a manual Clusterio export or a consumer crop can repeat [work outside the service](../architecture/08-processing.md#where-work-can-repeat).

## Controller contract

Start with [one connection](integrating.md#read-from-a-controller-plugin). A consumer that already resolves the effective mod pack selects `connection.forPack(packId)`. A plugin starting with an instance ID can use `connection.forInstance(instanceId)` instead. Listen for changes with `pack.onChange(refresh)`. Rebuild the inventory after a change and unsubscribe on shutdown.

```js
export async function review(pack) {
  const snapshot = await pack.snapshot();
  const rows = await snapshot.getInventory([
    "item", "quality", "space-location", "technology", "achievement",
  ]);
  return {identity: snapshot.identity, rows};
}
```

| Step | Check |
| --- | --- |
| Inventory | The inventory includes unambiguous names with a concrete type, selected source and available visual digest. The service caches the visible digest by image identity. Use `listIcons` for discovery without preparing every result. |
| Preview | Read the exact row with `await snapshot.getIcon({type, name, source})`. Use `await image.toRGBA()` to composite a quality badge from the same snapshot. |
| Approval | Compare the reviewed identity to a new snapshot, verify the selected pixels and any overlay, then call `snapshot.assertCurrent()` immediately before the write. Drop stale work. |
| Refresh | An identical visual digest can preserve an existing verified mapping across repacks. New or altered artwork needs review. Refreshing alone makes no Discord changes. |

`pixelDigestV1({width, height, data})` includes the image dimensions and normalizes RGB only where alpha is zero. It leaves the input buffer untouched. The original file hashes still protect publication integrity. A digest of an individual tile cannot describe a finished composite.

## Shared synthetic fixture

Copy [chat-relay-v1.json](../../test/fixtures/chat-relay-v1.json) unchanged into public consumer tests. It contains only generated shapes and sample labels. The top-level `icons` array records real reader results with category, concrete type, name, dimensions and base64 `png`. Decode with `Buffer.from(row.png, "base64")`. Public tests need no private modules or credentials.

The [generator](../../test/fixtures/open-chat-relay.mjs) builds a temporary mod ZIP and uses the exporter with 128 px wide sheets capped at 256 px high. It covers aliases, a 56 px item, a 32 px quality badge, layered artwork, a 120 × 64 strip, asymmetric corners, transparency and item, fluid and virtual signals named `shared`. Regenerate and compare from the Clusterio Asset Library repository root with Node 24.

```sh
node test/fixtures/open-chat-relay.mjs
git diff -- test/fixtures/chat-relay-v1.json
pnpm test
```

A downstream consumer pins the published Asset Library package. To test an unpacked candidate against an external checkout instead, set `CHAT_RELAY_CHECKOUT` to that trusted checkout and run `pnpm run test:relay` from the Asset Library root. The check replaces the package link only in a temporary copy and verifies which library loads.

To test the pinned package in a consumer checkout, run its focused contract test with Node 24.

```sh
pnpm install --frozen-lockfile
pnpm exec vitest run test/lib/graphicsContract.test.ts
```

A two-plugin integration test uses the Asset Library plugin and fixture generator. Prepare both checkouts and build the plugin as described in [setup](../clusterio.md#setup). In PowerShell at the consumer root, set `GRAPHICS_CHECKOUT` to the absolute path of the Asset Library checkout.

```powershell
$env:GRAPHICS_CHECKOUT = 'C:\path\to\clusterio-asset-library'
pnpm run test:graphics
```

The command builds the consumer, regenerates and compares the fixture, runs the consumer contracts and validates both controller plugins over a virtual link. It checks publication withdrawal, pack deletion and independence from Clusterio’s icon files.

New integrations should use the [test kit](integrating.md#test-your-program), the [public types](../../packages/asset-library/index.d.ts) and [connection tests](../../test/connection.test.js). Use `{revision: "a2", seed: 41}` or `{packId: 43, seed: 42}` when calling `buildFixture(directory, options)` to vary iron plate pixels across revisions and packs. Use `{seed: 43}` to change pixels for the same revision.

## Contract tests across repositories

| Owner | Exercise and expected behavior |
| --- | --- |
| Asset Library | Build twice and repack across sheet boundaries. Preserve named pixels, dimensions and aliases. Reject damaged hashes, missing sheets and invalid schemas. Verify startup, interrupted transfers, stale opens, removal, same-revision replacement and failed rebuilds over virtual links. |
| Both | Delay pack A’s first read, switch revisions and then select B. Only current results may win. Finish a build after the initial scan and refresh without a restart. Repacking identical art must preserve bindings. |
| Consumer without a catalog | Test an absent, disabled or failed provider and missing tiles. Expect text, no borrowed images and zero external writes, even with a valid Clusterio sheet present. |
| Consumer image processing | Prepare 32, 56, 64 and 128 px tiles for 128 × 128 upload. Check all corners, alpha, lower-left quality placement, dimensions in new hashes and unchanged input buffers. Compare PNG and raw paths. |
| Consumer review | Select all items, locations and qualities. Preview achievements and technologies. CLI and dashboard must show matching pixels. Keep paths and sheet coordinates private. A changed image requires fresh approval. Mock external writes and verify one approved upload per distinct new image, none on preview or refresh. |

Use synthetic inputs for contract tests. The [other consumer guides](README.md) cover marker geometry, signal namespaces and destination icons.
