import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {channel} from "node:diagnostics_channel";
import {rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {listen, openService} from "../../packages/service/src/index.js";
import {archive, base, emitDump, image, installation, sha} from "../fixtures/installation.mjs";
import {scenario, settings, signal} from "../fixtures/lifecycle.mjs";

const path = "__paint__/graphics/sheet.png";
const region = {left: 0, top: 0, width: 4, height: 2};
const pixels = image([1, 2, 3, 4, 5, 6, 7, 8], 4);
const original = {kind: "region", path, sha256: sha(pixels), region};
const half = {...original, region: {...region, width: 2}};

async function setup(t) {
  const f = await installation(t), directory = join(f.dir, "store");
  const open = async () => {
    const service = await openService({directory, pixelCacheBytes: 0, run: (_, args, {cwd}) => emitDump(cwd)});
    const http = await listen(service, {readToken: "read"});
    const client = AssetLibrary.connectService({url: http.url, token: "read"});
    const close = async () => { await client.close(); await http.close(); await service.close(); };
    return {service, client, close, work: () => service.stats().processing};
  };
  let active = await open();
  t.after(() => active.close());
  await active.service.importInstallation({directory: f.client, executable: f.executable, game: f.game});
  async function select(version, sheet = pixels) {
    const mod = {name: "paint", version};
    const bytes = await archive(11, {"graphics/sheet.png": sheet}, mod, "paint_" + version);
    const pin = {...mod, sha1: hash("sha1", bytes)};
    await active.service.importMod(pin, [bytes]);
    await active.service.select("default", {game: f.game, mods: [base, pin]});
    return active.client.principal().snapshot();
  }
  return {directory, select, current: () => active.client.principal().snapshot(), work: () => active.work(),
    async restart() { await active.close(); active = await open(); }};
}

test("a native sheet passes through, two regions share one decode across requests, revisions and restarts", async t => {
  const f = await setup(t), a = await f.select("1.0.0");
  const events = [], observe = event => events.push(event);
  const operations = channel("factorio-asset-library.operation");
  operations.subscribe(observe);
  t.after(() => operations.unsubscribe(observe));
  const [whole] = await a.batch([original]);
  assert.deepEqual(await whole.layers[0].image.toPNG(), pixels);
  assert.equal(f.work().decodes, 0);
  const requests = [half, {...half, region: {...half.region, left: 2}}, half];
  const read = async snapshot => Promise.all((await snapshot.batch(requests)).map(row => row.layers[0].image.toPNG()));
  const other = await f.current();
  const [first, second] = await Promise.all([read(a), read(other)]);
  assert.deepEqual(first, second);
  assert.deepEqual(first[0], first[2]);
  assert.notDeepEqual(first[0], first[1]);
  const b = await f.select("1.0.1");
  assert.notEqual(a.revision, b.revision);
  assert.deepEqual(await read(b), first);
  assert.equal(f.work().decodes, 1);
  assert.equal(f.work().crops, 2);
  await f.restart();
  assert.deepEqual(await read(await f.current()), first);
  assert.equal(f.work().decodes + f.work().encodes, 0);
  const renders = events.filter(e => e.action === "render").map(e => e.key);
  assert.equal(renders.length, 2);
  assert.deepEqual(new Set(events.filter(e => e.action === "hit").map(e => e.key)), new Set(renders));
});

test("rectangular reductions reuse exact dimensions and stay independent of native frames", async t => {
  const f = await setup(t), a = await f.select("1.0.0");
  const queries = [2, 3, 2].map(width => ({...original, size: {width, height: 1}}));
  const read = async snapshot => (await snapshot.batch(queries)).map(row => row.layers[0].image);
  const first = await read(a);
  assert.deepEqual(first.map(i => [i.width, i.height]), [[2, 1], [3, 1], [2, 1]]);
  assert.deepEqual(await first[0].toPNG(), await first[2].toPNG());
  const hashes = images => images.map(i => i.sha256);
  assert.deepEqual(hashes(await read(await f.select("1.0.1"))), hashes(first));
  assert.equal(f.work().resizes, 2);
  assert.equal(f.work().decodes, 1);
  await f.restart();
  assert.deepEqual(hashes(await read(await f.current())), hashes(first));
  assert.equal(f.work().decodes + f.work().encodes, 0);
});

test("region requests bind the source to the revision and repair only damaged prepared bytes", async t => {
  const f = await setup(t), a = await f.select("1.0.0");
  const [row] = await a.batch([half]);
  const id = row.layers[0].image.sha256;
  const file = join(f.directory, "prepared", id.slice(0, 2), id + ".png");
  for (const damage of [() => writeFile(file, "broken"), () => rm(file)]) {
    const count = f.work().crops;
    await damage();
    assert.equal((await a.batch([half]))[0].layers[0].image.sha256, id);
    assert.equal(f.work().crops, count + 1);
  }
  const changed = image([88, 2, 3, 4, 5, 6, 7, 8], 4);
  const b = await f.select("1.0.2", changed);
  const [stale, outside, valid] = await b.batch([{...half}, {...half, sha256: sha(changed),
    region: {...half.region, left: 3}}, {...half, sha256: sha(changed)}]);
  assert.match(stale.gaps[0].reason, /identity mismatch/);
  assert.match(outside.gaps[0].reason, /outside original/);
  assert.equal(stale.layers.length + outside.layers.length, 0);
  assert.notEqual(valid.layers[0].image.sha256, id);
  assert.equal((await a.batch([half]))[0].layers[0].image.sha256, id);
  for (const invalid of [{sha256: ""}, {region: null}, {tint: [0, 0, 0, 0]}, {size: {width: 3, height: 1}}]) {
    await assert.rejects(a.batch([{...half, ...invalid}]));
  }
  await rm(join(f.directory, "objects", half.sha256.slice(0, 2), half.sha256));
  const [missing] = await a.batch([half]);
  assert.equal(missing.layers.length, 0);
  assert.match(missing.gaps[0].reason, /Missing or damaged original/);
});

test("a region and a sprite share one crop when only placement changes between revisions", async t => {
  const f = await scenario(t), service = await openService(f.options);
  t.after(() => service.close());
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  const a = await service.select("default", f.spec);
  const [sprite] = await service.batch(a.revision, [signal]);
  const body = sprite.layers[1], before = service.stats().processing;
  const b = await service.select("default", {...f.spec, settings: settings(2)});
  assert.notEqual(a.revision, b.revision);
  const [shifted, piece] = await service.batch(b.revision, [signal, {kind: "region", path: body.source.path,
    sha256: body.source.sha256, region: body.region}]);
  assert.notDeepEqual(shifted.layers[1].shift, body.shift);
  assert.equal(piece.layers[0].image.sha256, body.image.sha256);
  assert.equal(shifted.layers[1].image.sha256, body.image.sha256);
  assert.equal(service.stats().processing.encodes, before.encodes);
});
