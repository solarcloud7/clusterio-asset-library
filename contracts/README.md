# Asset service v1

The [JSON schema](asset-service.v1.json) describes requests and responses. The [public client types](../packages/asset-library/client/remote.d.ts) describe the corresponding Node interface. The [contract test](../test/contracts/service.test.js) validates live JSON, including incomplete results. See [service setup](../docs/service.md) for trust and storage requirements.

All paths below follow `/v1/`. Authenticate with a bearer token. JSON requests use `application/json`. Only archive uploads and PNG downloads carry binary data. A rejected request has an HTTP error status and a JSON `error`. A valid asset query can return gaps with HTTP 200.

Request and Answer name a definition in the schema. Path values follow the same rules: `{name}` is a `label`, `{sha1}` a `sha1`, `{category}` a `name`, and every other one a `digest`. The definitions `artworkQuery` and `archivePin` describe the decoded address, and every error has the form `error`. What the schema refuses, the service refuses too. The service also refuses what a schema can't express:

- a mod that is listed twice, also with other letter case
- a built-in mod with another version than the game
- startup settings of another version than the game
- built-in mods the installed game doesn't have, and pins that contradict a retained archive

| Method | Path | Request | Answer | Result |
|---|---|---|---|---|
| GET | `dashboard` | — | `dashboard` | Controller or administrator only. Recorded client inventory, missing versions, scoped selections, `exports` and `prepared` artwork for each version and pack, application counts and last resolution. See `DashboardSnapshot` in the public client types. |
| POST | `clients` | `account` | `downloads` | Controller or administrator only. Download a full client with `{version, edition, username, token}`. Returns at once. Progress is in `dashboard`. |
| GET | `selections` | — | `names` | Current assignment names |
| GET | `selections/{name}` | — | `selection` | Lightweight pointer, generation, phase, revision and definition identity when resolved |
| POST | `account` | `account` | `accountResult` | Test a Factorio account with factorio.com. The reply is `{ok, reason, refused}`. Only a denied username or token is `refused`. Nothing is stored |
| GET | `selections/{name}/status` | — | `status` | Fresh coverage report with required and optional gaps |
| POST | `selections/{name}` | `select` | `status` | Select `{spec, packId?, expected?}`. A supplied expected generation, or null for a new name, guards against stale updates |
| POST | `selections/{name}/retry` | `retry` | `status` | Retry `{generation}` after a repair or upload |
| DELETE | `selections/{name}?expected=…` | — | `selection` | Withdraw an assignment, optionally checking the generation |
| POST | `inspect` | `pack` | `inventory` | Verify inventory for a pack specification without launching Factorio |
| PUT | `archives/{sha1}?name=…&version=…` | `archivePin` | `archive` | Stream a pinned ZIP, returning the verified archive and manifest identities |
| GET | `sources` | — | `sources` | Retained mod and installation manifests, versions and PNG counts. A damaged one is left out and named in the log |
| GET | `sources/{id}/artwork?search=…&offset=…&limit=…` | `artworkQuery` | `artwork` | Relative PNG paths and descriptors in manifest order. Case-insensitive search, zero-based offset, default page size 100, maximum 200 |
| GET | `sources/{id}/originals/{sha256}?path=…&size=…` | — | PNG | Freshly verified original PNG from that manifest |
| PUT | `applications/{name}` | `declarations` | `application` | Install requirements |
| DELETE | `applications/{name}` | — | `application` | Withdraw requirements |
| POST | `revisions/{revision}/batch` | `batch` | `results` | One to 256 originals, icons, sprites or [pinned regions](../docs/selectors.md#preparing-selected-rectangles), in request order |
| POST | `revisions/{revision}/rail-profile` | — | `railProfile` | [Ground rail bodies](../docs/service.md#ground-rail-evidence). The first request can run a private measurement. No body is needed |
| POST | `revisions/{revision}/icon-menu` | `iconCategories` | `iconMenu` | Ordered groups, subgroups and prototype references for up to 256 categories. `?capped=true` checks artwork at the controller limits. No rendering or game launch |
| GET | `revisions/{revision}/icons/{category}` | — | `icons` | Names, types, input identities and gaps without rendering. `?capped=true` plans each icon at its limited size |
| GET | `revisions/{revision}/belts` | — | `belts` | Every kind of belt with its original sheets, the row of each direction, curve and end, and its animation |
| GET | `revisions/{revision}/pipes` | — | `pipes` | Every kind of pipe with a named picture for each combination of connected sides |
| GET | `revisions/{revision}/vehicles` | — | `vehicles` | Every kind of locomotive and wagon: its prototype, the input of `vehiclePicture`, and the original files of all its pictures. `gaps` of a row name the definitions that can't be drawn, and their unusable files are left out |
| POST | `revisions/{revision}/machines` | `machineQueries` | `machines` | One to 256 of `{type, name, options?}`. The answers of `machinePicture` in request order, each layer with its original sheet. An option it doesn't know is a gap |
| POST | `revisions/{revision}/trees` | `treeQueries` | `trees` | One to 256 of `{type: "tree", name, state?}`. Returns [static tree parts](../docs/selectors.md#nauvis-trees) in request order with the observed state and original sheet descriptors. |
| POST | `revisions/{revision}/plants` | `plantQueries` | `plants` | One to 256 of `{type: "plant", name, state?}`. Returns [plant inputs](../docs/selectors.md#plants) and growth parameters in request order for the shared renderer. |
| POST | `revisions/{revision}/natural` | `naturalQueries` | `natural` | One to 256 of `{type: "resource", name, state?}`. Returns [solid ore](../docs/selectors.md#solid-ore) and, with `?wells=true`, [fluid well](../docs/selectors.md#fluid-wells) pictures in request order with the observed state and original sheet descriptors. |
| GET | `revisions/{revision}/images/{sha256}` | — | PNG | Exact prepared PNG. Include `?original=…` for the verified source path of an original |
| GET | `events` | — | `change` | An answer that stays open and [says what changed](#changes) |
| GET | `stats` | — | `stats` | Administrative counters for this process |

A source ID identifies the complete file manifest. The count includes invalid or unsupported PNGs, which have null dimensions and cannot be downloaded. A download must match the exact relative path, encoded size and digest. The `x-asset-work` response header on each successful request contains a JSON object with `reads` (verified original reads), `definitionRuns`, `decodes` and `transforms` (crops, resizes, tints and composites). Counts cover operations started by this service request. Browser display and client transfers are separate. A missing header means measurement is unavailable.

A reader can list assignments, inspect status and read revision assets. An application credential adds declaration management for that name. A controller credential adds inspection, archive supply and assignment updates. It may change only its configured selection and the exports named `<selection>:<version>:<packId>`. The last two parts decide, so a selection can't have a name that ends like an export. Only controller and administrator credentials can browse the artwork of every retained source, including unassigned sources. An administrator can operate all assignments and declarations. Local installation paths, capture execution and cleanup are never network inputs.

| Status | Meaning | What to do |
|---|---|---|
| 400, 413, 415 | The service checked the request and refused it. `error` says what is wrong with it. | Change the request |
| 401, 403 | The credential is unknown, or isn't allowed to do this. | Check the token |
| 404 | The selection, revision, source, picture or address is unknown. | Ask for something else |
| 409 | The selection changed in the meantime. | Read the selection again |
| 500 | The service failed, such as on a damaged file. Its log says why. | Keep what you have and tell the administrator |
| 503 | The service can't do this right now, such as with a full disk, or it is stopping. | Keep what you have and try again |

An error the service doesn't know is always a fault, never a refused request. The log names the cause without tokens, addresses or folders, and repeats the same fault at most once a minute.

On the dashboard, a mounted client undergoing startup verification keeps `verification: "checking"`. The optional `startup` field distinguishes `"queued"` from `"active"`. These clients can supply individually verified files for previous exports. Only a `"verified"` client can run an export. A retry after a read error can also be `"checking"`, with a reason and no `startup` field.

## Changes

`GET events` answers with server-sent events (`text/event-stream`) over one open connection. Each message is one line of JSON after `data: `, in the form `change`. It says which parts changed and never contains them. Read a changed part from its own route.

```text
data: {"parts":["dashboard","selections","sources"]}

data: {"parts":["dashboard","selections"],"selections":["clusterio.default"]}

:

```

| Part | Read again |
|---|---|
| `dashboard` | `dashboard` |
| `selections` | The status or pointer of each selection in `selections`, or of every one when that list is missing. The list of names too |
| `sources` | `sources` |

- **The first message names every part.** So a first read, a lost connection and a missed message are handled in the same way: read what the message names.
- **Every credential can listen.** `dashboard` and `sources` are only announced to controller and administrator credentials, which can read them. An unknown part belongs to a newer service, so ignore it.
- **A line with `:` comes every two seconds.** Without any line for five seconds, the service is gone or frozen. Connect again.
- **Each credential can have 16 open connections.** Another one is refused with 503. The service closes the connection of a listener that doesn't read, and all of them when it stops.
- **Received bytes of a download** are announced about once a second, and other changes at once, with three exceptions. A file that was deleted, damaged or repaired outside the library, a picture that fails to render, and a damaged mod file that a new upload repaired are noticed within about 30 seconds, if somebody has asked for the status of the selection. Two values are never announced: the counters in `stats` and `lastConfirmedAt` of a selection.
- **A service up to version 0.9.0** answers 404. Ask it regularly instead.

## Requests and images

For `trees`, use the one-based `graphicsVariation`, `treeStageIndex` and `treeColorIndex` and the zero-based
`treeGrayStageIndex`. A plain dry or dead picture only needs its variation. Missing observations can be
omitted or null. A row can expose a valid trunk and a leaf rectangle with `tint: null` when the leaf
color is unknown. Check `gaps` before drawing. `excluded` lists intentionally omitted parts, including
normal maps, shadows and reflections. Request crops on the returned revision through `batch`.
Older services have no tree route. Their resource and original requests remain unchanged.

For `plants`, supply the same variation, leaf stage, palette and gray observations plus `ticksUntilGrown`.
The caller subtracts the observation tick from the observed maturity tick. Zero or less means mature.
Omitted or null observations can leave gaps. The response repeats the requested state and revision.
Each row contains `inputs`, `growth`, `complete`, `gaps` and `excluded`. Color cells and growth maps are
inputs to `renderPlant`. A complete row means all required selections and source rectangles are available.
Pass the whole row to the renderer with the same snapshot. It reads the original regions through
`batch` and uses `state.treeGrayStageIndex` to adjust the leaf pixels before applying the tint.
The service stores no clock or placement. An older service can lack this route.

The renderer requests native regions with `sourcePixels: true`. Such requests omit `size` and
the service echoes the flag on each returned layer. Its RGBA bytes must match the same rectangle
of the original decoded by the reader, including embedded profiles and 16-bit PNGs. Existing
region requests without the flag keep their color conversion and cache entries.

For `natural`, send the amount and one-based graphics variation of a single deposit in `state`.
The only state fields are `amount` and `graphicsVariation`. Both accept numbers or null and both may be omitted.
Missing, nonpositive, noninteger or out-of-range observations give per-row gaps. Unknown keys and malformed
requests return 400. The response repeats the revision and each row's type, name and state (empty object if omitted).
Only a verified layer without gaps is complete. A body can be usable while an effect is unresolved.
Fetch the original sheet or pass its path, digest and the selected rectangle to `batch` on that same revision.
The prototype's position randomization flag carries no world coordinates.

The current client sends `?wells=true` to accept both `stages.sheet` and `stages.layers[0]`. Without it,
the service preserves the original solids-only response, including `unsupported-fluid-stage` for wells.
Older services with the natural route ignore the flag and return the same gap. Each unresolved well animation
has a separate `unverified-effect-phase` gap at `stateless_visualisation[i].animation`. A body with any such
gaps remains incomplete, even when a consumer chooses to hide the effects.

Pin the returned `revision` once for a job. Use `generation` to distinguish changes to the assignment, including switching away and back. The service keeps older revisions readable. Use a fresh check immediately before a current-selection action.

```json
[
  {"kind": "icon", "category": "item", "name": "iron-plate", "digest": true},
  {"kind": "sprite", "type": "rail-signal", "name": "rail-signal",
   "state": {"direction": "east", "elevation": "elevated", "color": "green", "alignment": 0}},
  {"kind": "original", "path": "__base__/graphics/icons/iron-plate.png"}
]
```

Use a concrete `type` or a unique `category` match. The service reports missing and ambiguous names explicitly. A completed icon has an `image` and its component `layers`. `layersOnly` skips flattening. `digest` requests a visible-pixel identity for a completed icon. `capped: true` limits a completed icon to its category's [icon size limit](#icon-size-limits) and never enlarges it. Only icon queries accept it, including the ones in an application declaration. The result repeats `capped: true` and the selection reports `iconLimits: true`, because an older service ignores the option and returns the full image. Results follow the request order and repeat the revision, kind, name and type, so a client can reject an answer to another request. If only the digest fails, the icon keeps its `image` and has a gap with the role `digest`. A sprite returns individual layers. A missing layer leaves the others available and includes its order, role, path and reason when known.

Frame and variation numbers are zero-based. Direction can be a compass name or a Factorio direction from 0 through 15. For signals the service resolves the color and direction through the effective picture set and its alignment table. Supply an alignment index when the selected direction has multiple possible frames. A missing required state can leave a gap. See [selectors and offline rendering](../docs/selectors.md).

For machine sprites, `state.direction` selects north (0), east (4), south (8) or west (12). Folded ammo turrets with named eight-way pictures also accept northeast (2), southeast (6), southwest (10) and northwest (14). The `state.frame` field counts animation steps. Defaults are north and step zero. The service returns prepared layers in `machinePicture()` order with its default roles and options. A file gap identifies the texture path. A selection gap identifies the field in the prototype. Use the `machines` endpoint for [observed states and tint requirements](../docs/selectors.md#machine-bodies-offline), exclusions and original sheets.

A layer's `source` identifies the whole PNG. Its `region` is in source pixels. Sprite `shift` is the relative Factorio shift, `scale` the drawing scale, and `renderLayer` the declared render layer when available. Icon `left` and `top` are pixel offsets in the composition. Tint, crop and any icon resampling are already applied. Drawing order, world position and final presentation remain with the application.

An image descriptor contains `sha256`, `width`, `height` and encoded byte `size`. For an unchanged original the descriptor includes `original`. Echo that value as the image request's original path. The shared client does this automatically, checks bytes and dimensions, caches by content identity, and returns independent buffers.

## Icon size limits

Direct service clients receive native first-layer geometry (and `native: true` extends the square to retain overhanging layers) up to the 2,048 px compositor limit (`maxIconSide`). Original requests preserve the entire verified PNG, including mip levels. Capped service queries (`capped: true`), controller reads, and offline catalogs enforce the following maximum side per category (smaller icons are never enlarged):

| Category / Type | Maximum side | Notes |
| --- | ---: | --- |
| `item`, `fluid`, `recipe`, `virtual-signal`, `entity`, `quality`, `asteroid-chunk` | 64 px | Smaller mod icons keep their native size |
| `technology`, `achievement`, `space-location` (including `planet`) | 128 px | `space-location` prefers `starmap_icon` when present |
| `item-group` | 128 px | Navigation icon served on demand; not an offline inventory category |

Completed icons are 8-bit RGBA. Original requests keep the source's bit depth and dimensions. Both the service and offline reader enforce these limits via `packages/asset-library/reader/internal.js`.
