import assert from "node:assert/strict";
import {mkdir, readFile, rm} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {PNG} from "pngjs";
import {AssetLibrary, pixelDigestV1} from "@solarcloud7/clusterio-asset-library";
import {deepTile} from "../fixtures/open-chat-relay.mjs";
import {open, openController} from "./setup.mjs";

test("the service matches every visible icon in the vendored v1 icon contract", async t => {
  const fixture = JSON.parse(await readFile(new URL("../fixtures/chat-relay-v1.json", import.meta.url)));
  const {path, categories, bytes, sample, service, http, connection, ...f} = await open(t);
  await service.importMod(sample, [bytes]);
  await rm(path);
  await service.select("default", {game: f.game, mods: [f.mods[0], sample]});
  const snapshot = await connection.principal().snapshot();
  const inventory = await snapshot.getInventory(Object.keys(categories));
  assert.equal(inventory.length, fixture.icons.length);
  assert.equal(http.stats.downloads, 0);
  for (const {type, name, png, width, height, category} of fixture.icons) {
    const digest = pixelDigestV1(PNG.sync.read(Buffer.from(png, "base64")));
    const image = await snapshot.getIcon({category, name});
    assert.equal(image.width, width, name);
    assert.equal(image.height, height, name);
    const actual = pixelDigestV1({width, height, data: await image.toRGBA()});
    assert.equal(actual, digest, type + "/" + name);
    assert.equal(inventory.find(row => row.type === type && row.name === name).digest, digest, name);
  }
  assert.equal(http.stats.downloads, 11); // the two plate aliases share one transfer
  const before = service.stats().processing;
  assert.deepEqual(await snapshot.getInventory(Object.keys(categories)), inventory);
  assert.equal(service.stats().processing.decodes, before.decodes);
  assert.equal(service.stats().processing.encodes, before.encodes);
  assert.equal(service.stats().processing.visualDigests, before.visualDigests);
});

// Validate the generic capped-icon provider contract (square 1..128 px, exact visual digest).
async function readCappedIcon(snapshot, {type, name, source, digest}) {
  const asset = await snapshot.getIcon({type, name, source});
  if (!asset || asset.source !== source || !Number.isInteger(asset.width)
    || asset.width < 1 || asset.width > 128 || asset.width !== asset.height) return;
  const data = await asset.toRGBA();
  snapshot.assertCurrent();
  if (!Buffer.isBuffer(data) || data.length !== asset.width * asset.height * 4) return;
  return pixelDigestV1({width: asset.width, height: asset.height, data}) === digest ? asset : undefined;
}

test("controller snapshots enforce capped icon sizes while direct clients keep full-size images", async t => {
  const f = await open(t, {large: true});
  const {categories, service} = f;
  const {connection} = await openController(t, f);
  const snapshot = await connection.principal().snapshot();
  const inventory = await snapshot.getInventory(Object.keys(categories));
  const sizes = {};
  for (const row of inventory) {
    const image = await readCappedIcon(snapshot, row);
    assert.ok(image, "Capped icon contract rejects " + row.type + "/" + row.name);
    sizes[row.type + "/" + row.name] = image.width;
  }
  const expected = {"item/large-plate": 64, "technology/automation": 128, "technology/badged": 128,
    "planet/vulcanus": 128, "item/deep-64": 64, "item/deep-256": 64, "item/overscaled": 64,
    "item/shared": 56, "quality/legendary": 32, "space-location/orbit": 64, "technology/mining-productivity": 128};
  for (const [name, size] of Object.entries(expected)) assert.equal(sizes[name], size, name);
  assert.equal((await snapshot.getIcon({category: "space-location", name: "vulcanus"})).width, 128);
  assert.equal((await snapshot.getSignalIcon({name: "large-plate"})).width, 64);

  // An emoji approved from the old catalog stays approved.
  const target = {directory: join(f.dir, "catalog"), packId: 1, revision: "old"};
  await mkdir(target.directory);
  await AssetLibrary.build({...target, roots: {sample: f.path}, prototypes: f.prototypes,
    defines: {prototypes: categories}});
  const old = await (await AssetLibrary.openCatalog(target)).getInventory(Object.keys(categories));
  assert.deepEqual(inventory, old);

  const direct = await f.connection.forPack("clusterio.default").snapshot();
  const full = await direct.getInventory(Object.keys(categories));
  for (const [type, name, size] of [["item", "large-plate", 256], ["technology", "automation", 256],
    ["technology", "badged", 256], ["planet", "vulcanus", 512], ["item", "shared", 56], ["item", "deep-64", 64],
    ["item", "deep-256", 256], ["item", "barrel", 256]]) {
    const image = await direct.getIcon({type, name});
    assert.equal(image.width, size, name);
    const digest = pixelDigestV1({width: size, height: size, data: await image.toRGBA()});
    assert.equal(full.find(row => row.type === type && row.name === name).digest, digest, name);
  }
  assert.equal(full.some(row => row.name === "overscaled"), false);
  const original = await direct.getOriginal("__sample__/deep-64.png");
  assert.deepEqual(await original.toPNG(), deepTile(64));
  const {processing} = service.stats();
  assert.deepEqual(await snapshot.getInventory(Object.keys(categories)), inventory);
  for (const kind of ["decodes", "resizes", "composites", "encodes", "visualDigests"]) {
    assert.equal(service.stats().processing[kind], processing[kind], kind);
  }
});

test("technology badges use the technology canvas in the service and offline catalog", async t => {
  const f = await open(t, {large: true});
  const query = {type: "technology", name: "modified-research"};
  const tech = f.prototypes.technology;
  // Reuse two generated textures. Neither the prototype name nor the bitmap dimensions select the units.
  tech[query.name] = {icons: [
    {...tech.automation, icon_size: 256},
    {...tech["mining-productivity"], icon_size: 128, scale: 0.5, shift: [50, 50], floating: true},
  ]};
  const {connection} = await openController(t, f);
  const snapshot = await connection.principal().snapshot();
  const direct = await f.connection.forPack("clusterio.default").snapshot();
  for (const [reader, side, start] of [[snapshot, 128, 82], [direct, 256, 164]]) {
    const image = await reader.getIcon(query);
    assert.equal(image.width, side);
    const rgba = await image.toRGBA();
    const base = await (await reader.getIcon({...query, name: "automation"})).toRGBA();
    const red = (x, y, data = rgba) => data[4 * (y * side + x)];
    assert.equal(red(start - 1, start + 8), red(start - 1, start + 8, base));
    assert.equal(red(start + 8, start - 1), red(start + 8, start - 1, base));
    assert.equal(red(start + 8, start + 8), 100, "the shifted overlay is visible");
  }
  const strip = {...query, name: "strip"};
  const [small, full] = await direct.batch([true, false].map(capped => ({...strip, kind: "icon", capped})));
  assert.deepEqual(small.layers.map(l => [l.region.left, l.region.width]), [[256, 128], [128, 64]]);
  assert.deepEqual(full.layers.map(l => [l.region.left, l.region.width]), [[0, 256], [0, 128]]);
  assert.equal(small.nativeSize, 256);
  assert.equal((await small.image.toRGBA())[0], 255);
  assert.equal((await full.image.toRGBA())[0], 140);
  const target = {directory: join(f.dir, "catalog"), packId: 1, revision: "badges"};
  await mkdir(target.directory);
  await AssetLibrary.build({...target, roots: {sample: f.path}, prototypes: f.prototypes, defines: {prototypes: f.categories}});
  const offline = await AssetLibrary.openCatalog(target);
  assert.deepEqual(await offline.getInventory(["technology"]), await snapshot.getInventory(["technology"]));
});

test("a native icon pads only visible overhang and never rescales the artwork", async t => {
  const f = await open(t, {large: true});
  const tech = f.prototypes.technology;
  const [base, badge] = tech.strip.icons;
  tech.reversed = {icons: [base, {...badge, shift: {x: -50, y: -50}}]};
  tech.invisible = {icons: [base, {...badge, tint: [1, 1, 1, 0]}]};
  tech.distant = {icons: [base, {...badge, shift: [10000, 0]}]};
  const {connection} = await openController(t, f);
  const snapshot = await connection.principal().snapshot();
  const query = {type: "technology", name: "strip"};
  const direct = await f.connection.forPack("clusterio.default").snapshot();
  const [a, b] = await Promise.all([snapshot.getNativeIcon(query), direct.getNativeIcon(query)]);
  assert.equal(f.service.stats().processing.alphaBounds, 1);
  assert.equal(a.width, 272); // Badge starts at 164 and its last visible row is 107.
  assert.equal(a.height, a.width);
  assert.equal(a.digest, b.digest);
  const whole = PNG.sync.read(await a.toPNG());
  assert.equal(pixelDigestV1(whole), a.digest);
  const [result] = await direct.batch([{...query, kind: "icon", native: true}]);
  assert.equal(result.image.sha256, b.sha256);
  assert.equal(result.size, 272);
  assert.deepEqual(result.layers.map(l => [l.left, l.top, l.side]), [[6, 0, 256], [170, 164, 128]]);
  const center = new PNG({width: 256, height: 256});
  PNG.bitblt(whole, center, 6, 0, 256, 256, 0, 0);
  assert.deepEqual(center.data, await (await direct.getIcon(query)).toRGBA());
  assert.equal(whole.data[(271 * 272 + 265) * 4 + 3], 160, "last visible pixel survives");
  assert.equal((await snapshot.getIcon(query)).width, 128);
  const native = name => snapshot.getNativeIcon({...query, name});
  const reversed = await native("reversed");
  assert.equal(reversed.width, 292);
  assert.equal((await reversed.toRGBA())[0], 100);
  assert.equal(f.service.stats().processing.alphaBounds, 1, "new placement reuses the same extent");
  assert.equal((await native("invisible")).width, 256);
  assert.equal(await native("distant"), undefined, "no clipped image at the safety limit");
  assert.equal((await snapshot.getIcon({...query, name: "distant"})).width, 128);
  await assert.rejects(direct.batch([{...query, kind: "icon", native: true, capped: true}]), {code: "REQUEST_REFUSED"});
});

test("a controller snapshot requests one native icon with its own digest and retains capped reads", async t => {
  const f = await open(t, {large: true});
  const {connection, fields} = await openController(t, f);
  const snapshot = await connection.principal().snapshot();
  const query = {category: "technology", name: "badged"};
  assert.equal(f.service.stats().processing.decodes, 0);
  const native = await snapshot.getNativeIcon(query);
  assert.equal(native.width, 256);
  assert.equal(native.height, 256);
  assert.equal(f.service.stats().processing.visualDigests, 1);
  assert.equal(f.http.stats.downloads, 0);
  assert.equal(pixelDigestV1(PNG.sync.read(await native.toPNG())), native.digest);
  const direct = await f.connection.forPack("clusterio.default").snapshot();
  assert.deepEqual(await native.toRGBA(), await (await direct.getIcon(query)).toRGBA());
  const inventory = await snapshot.getInventory(["technology"]);
  const row = inventory.find(r => r.name === query.name);
  assert.notEqual(row.digest, native.digest);
  assert.equal((await readCappedIcon(snapshot, row)).width, 128);
  const before = f.service.stats().processing;
  assert.equal((await snapshot.getNativeIcon({type: row.type, name: row.name})).digest, native.digest);
  assert.deepEqual(await snapshot.getInventory(["technology"]), inventory);
  for (const key of ["decodes", "resizes", "composites", "encodes", "visualDigests"]) {
    assert.equal(f.service.stats().processing[key], before[key], key);
  }
  assert.equal((await snapshot.getNativeIcon({type: "item", name: "shared"})).width, 56);
  assert.equal(await snapshot.getNativeIcon({type: "item", name: "overscaled"}), undefined);
  assert.equal(await snapshot.getNativeIcon({...query, name: "missing"}), undefined);
  fields["controller.default_mod_pack_id"] = 2;
  await assert.rejects(snapshot.getNativeIcon(query), {code: "STALE"});
  assert.throws(() => snapshot.assertCurrent(), {code: "STALE"});
});

test("an older service cannot silently supply an uncorrected native image or withdraw the catalog", async t => {
  const {connection} = await openController(t, await open(t, {large: true}));
  const snapshot = await connection.principal().snapshot();
  const real = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const response = await real(url, options);
    if (!String(url).endsWith("/batch")) return response;
    return Response.json((await response.json()).map(({nativeSize, native, ...row}) => row));
  });
  const query = {type: "technology", name: "badged"};
  await assert.rejects(snapshot.getNativeIcon(query), {code: "INCOMPATIBLE_SERVICE"});
  snapshot.assertCurrent();
  assert.equal((await snapshot.getIcon(query)).width, 128);
});

test("a read that is cut off by a new service address asks for a new snapshot", async t => {
  const {connection, fields, rebuild} = await openController(t, await open(t));
  const plate = {type: "item", name: "iron-plate"};
  const snapshot = await connection.principal().snapshot(), image = await snapshot.getIcon(plate);
  // Nothing answers from now on, so both reads are pending when the plugin closes its session.
  let asked = 0;
  t.mock.method(globalThis, "fetch", (url, {signal}) => new Promise((_, reject) => {
    asked++;
    signal.addEventListener("abort", () => reject(signal.reason));
  }));
  const pending = [snapshot.getIcon({type: "item", name: "shared"}), snapshot.getNativeIcon(plate), image.toPNG()]
    .map(read => assert.rejects(read, {code: "STALE"}));
  await t.waitFor(() => assert.equal(asked, 3));
  fields["asset_library.service_url"] = "http://127.0.0.1:1";
  void rebuild();
  await Promise.all(pending);
});

test("a consumer learns why there is no artwork, and a listener hears of it with the new state", async t => {
  const f = await open(t);
  const {connection, fields, rebuild} = await openController(t, f);
  const pack = connection.principal();
  const seen = [];
  pack.onChange(async () => { seen.push(await pack.status()); });
  assert.deepEqual(await pack.status(), {packId: 1, state: "resolved", available: true, reason: undefined});
  const other = await connection.forPack(2).status();
  assert.equal(other.state, "unavailable");
  assert.ok(other.reason);

  const real = globalThis.fetch;
  let answer;
  t.mock.method(globalThis, "fetch", (...args) => answer ? answer() : real(...args));
  const reach = state => t.waitFor(async () => {
    const status = await pack.status();
    assert.equal(status.state, state);
    return status;
  }, {timeout: 5000});
  // Published artwork outlives an outage.
  answer = async () => { throw new TypeError("fetch failed", {cause: Object.assign(Error("Synthetic"), {code: "ECONNREFUSED"})}); };
  await rebuild();
  assert.equal((await reach("waiting")).available, true);
  assert.deepEqual(seen, []);
  for (const [state, reply] of [
    ["failed", async () => Response.json({error: "Synthetic refusal"}, {status: 403})],
    ["incompatible", async () => Response.json({name: "clusterio.default", phase: "unselected"})],
  ]) {
    answer = reply;
    await rebuild();
    const {available, reason} = await reach(state);
    assert.equal(available, false);
    assert.ok(reason, state);
    assert.deepEqual(await pack.getInventory(["item"]), []);
    assert.equal(seen.at(-1).available, false);
    assert.equal(seen.at(-1).state, state);
    answer = undefined;
    await rebuild();
    assert.equal((await reach("resolved")).available, true);
    await t.waitFor(() => assert.deepEqual([seen.at(-1).state, seen.at(-1).available], ["resolved", true]));
  }
  fields["asset_library.game_version"] = "2.1.24";
  await rebuild();
  const waiting = await reach("acquiring");
  assert.equal(waiting.available, false);
  assert.match(waiting.reason, /2\.1\.24/);
  assert.equal(seen.at(-1).available, false);
});
