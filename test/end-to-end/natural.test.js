import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import Ajv from "ajv";
import {PNG} from "pngjs";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {naturalPicture, plantPicture, renderPlant, treePicture} from "@solarcloud7/clusterio-asset-library/natural";
import {listen} from "../../packages/service/src/index.js";
import {archive, base, emitDump, image, sha} from "../fixtures/installation.mjs";
import {age, plant, plantGrid} from "../fixtures/plant.mjs";
import {deepTile} from "../fixtures/open-chat-relay.mjs";
import {loadServiceSchema, openInstallStack} from "../fixtures/service-stack.mjs";
import {connectService as connectOld} from "../contracts/released/client-0.9.0.js";
import {listen as listenOld} from "../contracts/released/service-0.9.0.js";

const filename = "__paint__/ore.png", pixels = image([1, 2, 3, 4, 5, 6], 3);
const sheet = {filename, size: 1, frame_count: 3, variation_count: 2};
const ore = {type: "resource", stages: {sheet}, stage_counts: [50, 10]};
const body = {filename, size: 1, frame_count: 3, line_length: 3};
const well = {type: "resource", category: "basic-fluid", infinite: true, stage_counts: [0],
  stages: {sheet: {...body, variation_count: 1}}, stateless_visualisation: [{animation: {frame_count: 32}}]};
const vent = {...well, stages: {layers: [body]}, stateless_visualisation: [{animation: {frame_count: 47}}, {animation: {frame_count: 64}}]};
const resource = {ore, well, vent, glowing: {...ore, stages_effect: {sheet}}, oil: {...ore, category: "basic-fluid"},
  clipped: {...vent, stages: {layers: [{...body, x: 1}]}},
  lost: {...ore, stages: {sheet: {...sheet, filename: "__paint__/missing.png"}}},
  damaged: {...ore, stages: {sheet: {...sheet, filename: "__paint__/bad.png"}}},
  beyond: {...ore, stages: {sheet: {...sheet, y: 2}}}};
const canopy = {filename, width: 1, height: 1, y: 1, frame_count: 3, shift: [0.5, -1], scale: 0.5};
const trunk = {filename, size: 1, x: 1};
const sapling = {type: "tree", colors: [[0, 180, 0], [240, 0, 0]],
  variations: [{trunk, leaves: canopy, shadow: {frame_count: 4}, normal: {filename, size: 1}}]};
const tree = {sapling, bare: {type: "tree", pictures: [trunk]},
  missing: {...sapling, variations: [{...sapling.variations[0], trunk: {...trunk, filename: "__paint__/absent.png"}}]},
  clipped: {...sapling, variations: [{...sapling.variations[0], leaves: {...canopy, x: 1}}]}};
const treeQuery = (stage, color = 1, gray = 0, name = "sapling") => ({type: "tree", name, state: {
  graphicsVariation: 1, treeStageIndex: stage, treeColorIndex: color, treeGrayStageIndex: gray,
}});
const query = (amount, graphicsVariation, name = "ore") => ({type: "resource", name, state: {amount, graphicsVariation}});
const region = ({layers: [{source, region}]}) => ({kind: "region", path: source.path, sha256: source.sha256, region});
const sprout = plant(filename);
const split = {...plant(filename, 3, 8), growth_ticks: 36000};
const lostMap = plant(filename), clippedMap = plant(filename);
lostMap.growth_variations[0].growth_warp.filename = "__paint__/lost.png";
clippedMap.growth_variations[0].harvest_alpha.x = 1;
const grid = plantGrid(filename);
const plants = {sprout, split, grid: grid.prototype, lostMap, clippedMap, scripted: {type: "plant", created_effect: {type: "script"}}};
const plantQuery = (ticks, name = "sprout") => ({type: "plant", name, state: age(ticks)});
const plantSheet = image([80, 212, 128, 128, 128, 255, 0, 48], 1);

async function setup(t, start = listen) {
  let runs = 0;
  const f = await openInstallStack(t, {
    start,
    run: (_, args, {cwd}) => {
      runs++;
      return emitDump(cwd, {resource, tree, plant: plants, item: {}, recipe: {}});
    },
  });
  async function select(version, data, files = {}) {
    const mod = {name: "paint", version};
    const bytes = await archive(11, {"ore.png": data, "bad.png": Buffer.from("invalid"), ...files}, mod, "paint_" + version);
    const pin = {...mod, sha1: hash("sha1", bytes)};
    await f.service.importMod(pin, [bytes]);
    await f.service.select("default", {game: f.game, mods: [base, pin]});
    return f.client.principal().snapshot();
  }
  return {service: f.service, directory: f.dir, url: f.http.url, select, snapshot: await select("1.0.0", pixels), work: () => {
    const {decodes, crops} = f.service.stats().processing;
    return {runs, decodes, crops};
  }};
}

test("the service binds the offline cells to one original and reuses it across requests", async t => {
  const {snapshot, work} = await setup(t);
  const queries = [query(50, 3), query(49, 2), query(1, 2)];
  const pictures = await snapshot.getNaturalPictures(queries);
  for (const [i, {layers: [{source, image, ...layer}], complete, gaps, state}] of pictures.entries()) {
    assert.deepEqual(state, queries[i].state);
    assert.deepEqual({complete, gaps, layers: [layer]}, naturalPicture(ore, state));
    assert.deepEqual(source, {path: filename, sha256: sha(pixels), width: 3, height: 2, size: pixels.length});
    assert.deepEqual(await image.toPNG(), pixels);
  }
  assert.deepEqual(work(), {runs: 1, decodes: 0, crops: 0});
  for (let pass = 0; pass < 2; pass++) {
    const crops = await snapshot.batch(pictures.map(region));
    const reds = await Promise.all(crops.map(async row => (await row.layers[0].image.toRGBA())[0]));
    assert.deepEqual(reds, [3, 5, 5]);
    assert.deepEqual(work(), {runs: 1, decodes: 1, crops: 2});
  }
});

test("well bodies match offline selection and share cached cells with ore even with unresolved effects", async t => {
  const {snapshot, work} = await setup(t);
  const queries = [query(1, 2, "well"), query(50, 2), query(200, 3, "vent"), query(500, 2, "vent")];
  for (let pass = 0; pass < 2; pass++) {
    const pictures = await snapshot.getNaturalPictures(queries);
    for (const [i, {name, state, layers: [{image, source, ...layer}], complete, gaps}] of pictures.entries()) {
      assert.deepEqual({type: "resource", name, state}, queries[i]);
      assert.deepEqual({layers: [layer], complete, gaps}, naturalPicture(resource[name], state));
      assert.equal(complete, name === "ore");
      assert.equal(source.sha256, sha(pixels));
      assert.deepEqual(await image.toPNG(), pixels);
    }
    const crops = await snapshot.batch(pictures.map(region));
    assert.deepEqual(await Promise.all(crops.map(async row => (await row.layers[0].image.toRGBA())[0])), [2, 2, 3, 2]);
    assert.deepEqual(work(), {runs: 1, decodes: 1, crops: 2});
  }
  const rows = await snapshot.getNaturalPictures([query(5, null, "well"), query(5, 3, "clipped")]);
  assert.ok(rows.every(r => !r.complete && !r.layers.length));
  assert.deepEqual(rows.map(r => r.gaps.find(g => g.part === "body").reason), ["missing-graphics-variation", "invalid-geometry"]);
  assert.deepEqual(rows.map(r => r.gaps.filter(g => g.reason === "unverified-effect-phase").length), [1, 2]);
});

test("the original natural route keeps mixed batches readable for clients that only accept stages.sheet", async t => {
  const {snapshot, url} = await setup(t);
  const queries = [query(1, 3, "vent"), query(50, 1), query(3, 1, "well")];
  const reply = await fetch(url + "/v1/revisions/" + snapshot.revision + "/natural", {
    method: "POST", headers: {authorization: "Bearer read", "content-type": "application/json"}, body: JSON.stringify(queries),
  });
  assert.equal(reply.status, 200);
  const {revision, rows} = await reply.json();
  assert.equal(revision, snapshot.revision);
  assert.deepEqual(rows.map(r => r.name), ["vent", "ore", "well"]);
  assert.equal(rows[1].complete, true);
  assert.equal(rows[1].layers[0].path, "stages.sheet");
  for (const row of [rows[0], rows[2]]) {
    assert.ok(!row.complete && !row.layers.length);
    assert.deepEqual(row.gaps, [{part: "body", field: "category", reason: "unsupported-fluid-stage"},
      {part: "effect", field: "stateless_visualisation", reason: "unsupported-effect"}]);
  }
});

test("a partial effect, an unknown observation or an unusable sheet cannot be complete", async t => {
  const {snapshot, service} = await setup(t);
  const queries = [query(50, 1, "glowing"), query(50), query(50, null), query(0, 1), query(50, 4),
    ...["oil", "lost", "damaged", "beyond", "absent", "toString"].map(name => query(50, 1, name))];
  const rows = await snapshot.getNaturalPictures(queries);
  assert.ok(rows.every(row => !row.complete && row.gaps.length));
  assert.deepEqual(rows.map(row => row.gaps[0].reason), ["unsupported-effect", "missing-graphics-variation",
    "missing-graphics-variation", "invalid-amount", "invalid-graphics-variation", "unsupported-fluid-stage",
    "missing-file", "missing-file", "invalid-geometry", "missing-prototype", "missing-prototype"]);
  assert.equal(rows[0].layers.length, 1);
  assert.ok(rows.slice(1).every(row => row.layers.length === 0));
  const schema = await loadServiceSchema();
  const valid = new Ajv({strictRequired: false}).addSchema(schema, "api").getSchema("api#/definitions/natural");
  const answer = await service.natural(snapshot.revision, [query(50, 1), query(1, 2, "vent"), ...queries]);
  assert.ok(valid(answer), JSON.stringify(valid.errors));
  answer.rows[1].complete = true;
  assert.equal(valid(answer), false);
});

test("a new revision cannot substitute its original for the selected one", async t => {
  const {snapshot, select} = await setup(t);
  const [before] = await snapshot.getNaturalPictures([query(5, 2)]);
  const next = await select("1.0.1", image([10, 20, 30, 40, 50, 60], 3));
  assert.notEqual(next.revision, snapshot.revision);
  const [after] = await next.getNaturalPictures([query(5, 2)]);
  const [stale, fresh] = await next.batch([region(before), region(after)]);
  assert.match(stale.gaps[0].reason, /identity mismatch/);
  assert.equal((await fresh.layers[0].image.toRGBA())[0], 50);
  const [pinned] = await snapshot.getNaturalPictures([query(5, 2)]);
  assert.deepEqual(region(pinned), region(before));
  assert.equal((await (await snapshot.batch([region(pinned)]))[0].layers[0].image.toRGBA())[0], 5);
});

test("requests split at 256 and preserve the states of repeated names", async t => {
  const {snapshot, service} = await setup(t);
  const queries = Array.from({length: 257}, (_, i) => query(10 + i, i % 3 + 1));
  const calls = t.mock.method(globalThis, "fetch");
  const rows = await snapshot.getNaturalPictures(queries);
  assert.equal(calls.mock.callCount(), 2);
  assert.deepEqual(rows.map(row => row.state), queries.map(q => q.state));
  assert.deepEqual(await snapshot.getNaturalPictures([]), []);
  await assert.rejects(snapshot.getNaturalPictures({}), {code: "INVALID_ARGUMENT"});
  await assert.rejects(snapshot.getNaturalPictures([query(NaN, 2)]), {code: "INVALID_ARGUMENT"});
  await assert.rejects(snapshot.getNaturalPictures([query(50, Infinity)]), {code: "INVALID_ARGUMENT"});
  for (const list of [[], queries, [{...query(2, 1), x: 42}], [query(1, "2")], [{...query(2, 1), state: {x: 1}}]]) {
    await assert.rejects(service.natural(snapshot.revision, list), {status: 400});
  }
});

test("client refuses tampered natural, tree, and plant responses without extra stacks", async t => {
  const {service, snapshot, select} = await setup(t);
  const naturalQueries = [query(50, 2), query(50)];
  const naturalAnswer = await service.natural(snapshot.revision, naturalQueries);
  const treeQueries = [treeQuery(1), treeQuery(1, 1, 14), treeQuery(1, null), treeQuery(1, 1, null),
    treeQuery(4), treeQuery(3, 1, 0, "bare")];
  const treeAnswer = await service.trees(snapshot.revision, treeQueries);
  const manyTrees = Array.from({length: 257}, (_, i) => treeQuery(1 + i % 4, 1, i % 16));
  assert.deepEqual((await snapshot.getTreePictures(manyTrees)).map(r => r.state), manyTrees.map(q => q.state));

  const plantSnapshot = await select("1.0.1", plantSheet);
  const manyPlants = Array.from({length: 257}, (_, i) => plantQuery(100 - i));
  assert.deepEqual((await plantSnapshot.getPlantPictures(manyPlants)).map(r => r.state), manyPlants.map(q => q.state));
  const plantQueries = [plantQuery(50), plantQuery(0), plantQuery(null), plantQuery(25, "lostMap"),
    {...plantQuery(50), state: {...age(50), treeColorIndex: null}}];
  const plantAnswer = await service.plants(plantSnapshot.revision, plantQueries);

  for (const change of [
    answer => { answer.rows.reverse(); },
    answer => { answer.revision = "a".repeat(64); },
    answer => { answer.rows[0].layers = []; },
    answer => { answer.rows[1].complete = true; },
    answer => { answer.rows[0].layers[0].region.top = 2; },
    answer => { answer.rows[0].layers[0].source.path = "__paint__/other.png"; },
    answer => { answer.rows[0].layers[0].path = "stages.layers[1]"; },
    answer => { delete answer.rows[0].layers[0].randomizeVisualPosition; },
    answer => { answer.rows[1].layers = answer.rows[0].layers; },
  ]) {
    const broken = structuredClone(naturalAnswer);
    change(broken);
    const {mock} = t.mock.method(globalThis, "fetch", async () => Response.json(broken));
    await assert.rejects(snapshot.getNaturalPictures(naturalQueries), {code: "INVALID_RESPONSE"});
    mock.restore();
  }

  for (const change of [
    answer => { answer.rows.reverse(); },
    answer => { answer.rows[0].layers.pop(); },
    answer => { answer.rows[0].layers.reverse(); },
    answer => { answer.rows[0].layers[1].path = "variations[0].normal"; },
    answer => { answer.rows[0].layers[1].tint = null; },
    answer => { answer.rows[0].layers[0].region.top = 2; },
    answer => { answer.rows[0].layers[0].source.path = "other"; },
    answer => { answer.rows[0].excluded = null; },
    answer => { answer.rows[0].excluded.push({path: "variations[0].leaves", reason: "leafless"}); },
    answer => { answer.rows[0].excluded.push({path: "unknown", reason: "paint"}); },
    answer => { answer.rows[0].layers = [{...answer.rows[0].layers[0], part: "trunk,leaves", path: "variations[0].trunk,leaves"}]; },
    answer => { answer.rows[2].gaps[0].field = {}; },
    answer => { answer.rows[2].layers[1].tint = [1, 1, 1, 1]; },
    answer => { Object.assign(answer.rows[3], {complete: true, gaps: [], layers: answer.rows[0].layers}); },
    answer => { answer.rows[4].excluded = []; },
    answer => { Object.assign(answer.rows[5], {complete: true, gaps: []}); },
  ]) {
    const broken = structuredClone(treeAnswer);
    change(broken);
    const {mock} = t.mock.method(globalThis, "fetch", async () => Response.json(broken));
    await assert.rejects(snapshot.getTreePictures(treeQueries), {code: "INVALID_RESPONSE"});
    mock.restore();
  }

  for (const change of [
    rows => { rows.reverse(); },
    rows => { rows[0].inputs.pop(); },
    rows => { rows[0].inputs[1] = rows[0].inputs[0]; },
    rows => { rows[0].inputs[1].path = "variations[0].shadow"; },
    rows => { rows[0].inputs[2].region.top = 8; },
    rows => { rows[0].inputs[3].source.path = "other"; },
    rows => { rows[0].inputs[4].source.sha256 = "a".repeat(64); },
    rows => { rows[0].inputs[6].source.height = 42; },
    rows => { for (const input of rows[1].inputs) input.source.sha256 = "a".repeat(64); },
    rows => { rows[0].inputs[4].shift[0] = 5; },
    rows => { rows[0].inputs[5].tint[0] = 0; },
    rows => { rows[0].inputs[2].tint[3] = 0; },
    rows => { rows[0].growth.ticksUntilGrown = 0; },
    rows => { rows[0].growth.growthTicks = 1; },
    rows => { rows[0].growth.progressExponent = 0; },
    rows => { rows[0].growth.progressExponent = 2; },
    rows => { rows[0].inputs = rows[1].inputs; },
    rows => { rows[0].excluded.push({path: "variations[0].leaves", reason: "leafless"}); },
    rows => { rows[0].excluded.push({path: "variations[0].leaves", reason: "unrecognized"}); },
    rows => { Object.assign(rows[2], {complete: true, gaps: []}); },
    rows => { Object.assign(rows[3], {complete: true, gaps: []}); },
    rows => { rows[4] = {...rows[0], state: rows[4].state}; },
  ]) {
    const broken = structuredClone(plantAnswer);
    change(broken.rows);
    const {mock} = t.mock.method(globalThis, "fetch", async () => Response.json(broken));
    await assert.rejects(plantSnapshot.getPlantPictures(plantQueries), {code: "INVALID_RESPONSE"});
    mock.restore();
  }
});

test("older services lack natural, tree, and plant pictures but still serve originals", async t => {
  const {snapshot} = await setup(t, listenOld);
  await assert.rejects(snapshot.getNaturalPictures([query(50, 2)]), {code: "INCOMPATIBLE_SERVICE"});
  await assert.rejects(snapshot.getTreePictures([treeQuery(1)]), {code: "INCOMPATIBLE_SERVICE"});
  await assert.rejects(snapshot.getPlantPictures([plantQuery(50)]), {code: "INCOMPATIBLE_SERVICE"});
  assert.deepEqual(await (await snapshot.getOriginal(filename)).toPNG(), pixels);
});

test("tree states bind to pinned originals in order and share crops across different colors", async t => {
  const {snapshot, work, service} = await setup(t);
  const queries = [treeQuery(1), treeQuery(1, 2, 15), treeQuery(2), treeQuery(3), treeQuery(4),
    treeQuery(1, null), treeQuery(2, 1, null), {type: "tree", name: "bare", state: {graphicsVariation: 1}}];
  for (let pass = 0; pass < 2; pass++) {
    const pictures = await snapshot.getTreePictures(queries);
    const crops = [];
    for (const [i, {layers, name, type, state, ...selection}] of pictures.entries()) {
      assert.deepEqual({name, type, state}, queries[i]);
      const offline = treePicture(tree[name], state);
      assert.deepEqual({...selection, layers: layers.map(({source, image, ...layer}) => {
        assert.deepEqual(source, {path: filename, sha256: sha(pixels), width: 3, height: 2, size: pixels.length});
        assert.equal(image.width, 3);
        crops.push({kind: "region", path: source.path, sha256: source.sha256, region: layer.region});
        return layer;
      })}, offline);
    }
    assert.deepEqual(pictures.map(p => p.complete), [true, true, true, true, true, false, false, true]);
    assert.deepEqual(pictures[4].layers.map(l => l.part), ["trunk"]);
    assert.equal(pictures[5].layers[1].tint, null);
    assert.equal(pictures[6].layers[1].tint, null);
    assert.notDeepEqual(pictures[0].layers[1].tint, pictures[1].layers[1].tint);
    if (pass === 0) assert.deepEqual(work(), {runs: 1, decodes: 0, crops: 0});
    const cells = await snapshot.batch(crops);
    assert.deepEqual(await Promise.all(cells.map(async cell => (await cell.layers[0].image.toRGBA())[0])),
      [2, 4, 2, 4, 2, 5, 2, 6, 2, 2, 4, 2, 5, 2]);
    assert.deepEqual(work(), {runs: 1, decodes: 1, crops: 4});
  }
  const schema = await loadServiceSchema();
  const valid = new Ajv({strictRequired: false}).addSchema(schema, "api").getSchema("api#/definitions/trees");
  const answer = await service.trees(snapshot.revision, queries);
  assert.ok(valid(answer), JSON.stringify(valid.errors));
  for (const change of [
    rows => { rows[0].layers[1].tint = null; },
    rows => { rows[0].layers.pop(); },
    rows => { rows[0].layers.reverse(); },
    rows => { rows[0].state.treeColorIndex = null; },
    rows => { rows[0].state.treeGrayStageIndex = 16; },
    rows => { rows[4].excluded = []; },
    rows => { rows[7].state.treeStageIndex = 2; },
  ]) {
    const broken = structuredClone(answer);
    change(broken.rows);
    assert.equal(valid(broken), false);
  }
});

test("a missing tree, invalid cell or absent original cannot make the other part disappear or report readiness", async t => {
  const {snapshot, service} = await setup(t);
  const queries = ["missing", "clipped", "none", "toString"].map(name => treeQuery(3, 1, 0, name));
  const rows = await snapshot.getTreePictures([...queries, {type: "tree", name: "sapling"}]);
  assert.deepEqual(rows.map(r => r.layers.map(l => l.part)), [["leaves"], ["trunk"], [], [], []]);
  assert.ok(rows.every(r => !r.complete));
  assert.deepEqual(rows.map(r => r.gaps[0].reason), ["missing-file", "invalid-geometry", "missing-prototype",
    "missing-prototype", "missing-graphics-variation"]);
  for (const q of [{...treeQuery(1), x: 1}, {...treeQuery(1), state: {position: 1}}, query(5, 1)]) {
    await assert.rejects(service.trees(snapshot.revision, [q]), {status: 400});
  }
  await assert.rejects(service.natural(snapshot.revision, [treeQuery(1)]), {status: 400});
  await assert.rejects(snapshot.getTreePictures([treeQuery(1, 1, Infinity)]), {code: "INVALID_ARGUMENT"});
  assert.deepEqual(await snapshot.getTreePictures([]), []);
});

test("never substitutes the current original for a pinned tree", async t => {
  const {snapshot, select} = await setup(t);
  const [before] = await snapshot.getTreePictures([treeQuery(2)]);
  const next = await select("1.0.1", image([10, 20, 30, 40, 50, 60], 3));
  const [after] = await next.getTreePictures([treeQuery(2)]);
  assert.notEqual(before.layers[0].source.sha256, after.layers[0].source.sha256);
  assert.match((await next.batch([region(before)]))[0].gaps[0].reason, /identity mismatch/);
  assert.deepEqual(await before.layers[0].image.toPNG(), pixels);
});

test("the same renderer uses offline and pinned plant cells and reuses every crop across ages", async t => {
  const {directory, select, work} = await setup(t);
  await writeFile(join(directory, "ore.png"), plantSheet);
  const sources = await AssetLibrary.openSources({paint: directory});
  t.after(() => sources.close());
  const snapshot = await select("1.0.1", plantSheet);
  const queries = [100, 50, 49, 1, 0, -1].map(ticks => plantQuery(ticks));
  const rows = await snapshot.getPlantPictures(queries);
  assert.deepEqual(work(), {runs: 2, decodes: 0, crops: 0});
  for (const [i, {revision, type, name, state, inputs, ...picture}] of rows.entries()) {
    assert.equal(revision, snapshot.revision);
    assert.deepEqual({type, name, state}, queries[i]);
    const offline = plantPicture(sprout, state);
    const cells = inputs.map(({source, ...input}) => {
      assert.deepEqual(source, {path: filename, sha256: sha(plantSheet), size: plantSheet.length, width: 1, height: 8});
      return input;
    });
    assert.deepEqual({state, inputs: cells, ...picture}, offline);
    const local = await renderPlant(offline, sources);
    const remote = await renderPlant(rows[i], snapshot);
    assert.ok(remote.complete);
    assert.deepEqual(remote, local);
    assert.deepEqual(work(), {runs: 2, decodes: 1, crops: 8});
  }
  assert.deepEqual(await renderPlant(rows[4], snapshot), await renderPlant(rows[5], snapshot));
  assert.notDeepEqual(await renderPlant(rows[1], snapshot), await renderPlant(rows[4], snapshot));
  assert.deepEqual(work(), {runs: 2, decodes: 1, crops: 8});
});

test("neighboring growth maps render byte-for-byte through the region cache, including partial coverage", async t => {
  const {directory, select, work} = await setup(t);
  const sheet = PNG.sync.write({width: grid.width, height: grid.height, data: Buffer.from(grid.data)});
  await writeFile(join(directory, "ore.png"), sheet);
  const sources = await AssetLibrary.openSources({paint: directory});
  t.after(() => sources.close());
  const snapshot = await select("1.0.1", sheet);
  const queries = [1, 2].flatMap(v => [100, 80, 50, 37, 10, 1, 0, -1].map(left => ({
    type: "plant", name: "grid", state: {...age(left, v), treeGrayStageIndex: 7, treeColorIndex: 2},
  })));
  queries.push({type: "plant", name: "grid", state: {...age(0, 2), treeGrayStageIndex: 15, treeColorIndex: 3}});
  const rows = await snapshot.getPlantPictures(queries);
  assert.deepEqual(rows.at(-1).inputs[1].tint.map(c => c * 255), [233, 231, 225, 255]);
  const expected = [];
  for (const [i, state] of [[0, {...rows[0].state, graphicsVariation: 2}], [7, {...rows[7].state, treeColorIndex: null}]]) {
    const stale = await renderPlant({...rows[i], state}, snapshot);
    assert.equal(stale.complete, false);
    assert.deepEqual(stale.layers, []);
  }
  assert.deepEqual(work(), {runs: 2, decodes: 0, crops: 0});
  for (const {state} of queries) {
    const result = await renderPlant(plantPicture(grid.prototype, state), sources);
    assert.ok(result.complete);
    expected.push(result);
  }
  assert.notDeepEqual(expected[2], expected[10]);
  assert.deepEqual(expected[6], expected[7]);
  for (let pass = 0; pass < 2; pass++) {
    for (const [i, row] of rows.entries()) assert.deepEqual(await renderPlant(row, snapshot), expected[i]);
    assert.deepEqual(work(), {runs: 2, decodes: 1, crops: 15});
  }
});

test("a split leaf stage changes just the selected sheet, including missing and leafless stages", async t => {
  const {directory, select, work} = await setup(t);
  const original = image([80, 32, 128, 128, 128, 255, 255, 48].flatMap(c => Array(8).fill(c)), 8);
  const second = image(Array.from({length: 16}, (_, i) => 100 + i), 8);
  await writeFile(join(directory, "ore.png"), original);
  await writeFile(join(directory, "stage-2.png"), second);
  const sources = await AssetLibrary.openSources({paint: directory});
  t.after(() => sources.close());
  const snapshot = await select("1.0.1", original, {"stage-2.png": second});
  const queries = [18000, 0].flatMap(left => [1, 2, 3, 4].map(treeStageIndex => ({
    type: "plant", name: "split", state: {...age(left, 8), treeStageIndex},
  })));
  const rows = await snapshot.getPlantPictures(queries);
  assert.deepEqual(work(), {runs: 2, decodes: 0, crops: 0});
  for (const row of rows) {
    const stage = row.state.treeStageIndex;
    const local = await renderPlant(plantPicture(split, row.state), sources);
    const remote = await renderPlant(row, snapshot);
    assert.deepEqual(remote, local);
    assert.equal(remote.complete, stage !== 3);
    const leaves = remote.layers.find(layer => layer.part === "leaves");
    if (stage === 3) assert.deepEqual(remote.gaps, [{part: "leaves", field: "variations[7].leaves", reason: "missing-file"}]);
    if (stage <= 2) assert.equal(leaves.rgba[0], stage === 1 ? 32 : 115);
    else assert.equal(leaves, undefined);
    assert.equal(remote.layers.find(layer => layer.part === "trunk").rgba[0], 80);
  }
  assert.deepEqual(work(), {runs: 2, decodes: 2, crops: 9});
});

test("plant rendering reads source channel values without changing existing region crops", async t => {
  const {directory, select, work} = await setup(t);
  const source = deepTile(8);
  await writeFile(join(directory, "ore.png"), source);
  const local = await AssetLibrary.openSources({paint: directory});
  t.after(() => local.close());
  const snapshot = await select("1.0.1", source);
  const rows = await snapshot.getPlantPictures([0, 18000].map(left => plantQuery(left, "split")));
  const trunk = {kind: "region", path: filename, sha256: sha(source), region: rows[0].inputs[0].region};
  const regular = async () => (await snapshot.batch([trunk]))[0].layers[0].image.toRGBA();
  const original = await regular();
  const mature = await renderPlant(plantPicture(split, rows[0].state), local);
  assert.notDeepEqual([...original], [...mature.layers[0].rgba]);
  for (let pass = 0; pass < 2; pass++) {
    for (const row of rows) {
      const expected = await renderPlant(plantPicture(split, row.state), local);
      assert.ok(expected.complete);
      assert.deepEqual(await renderPlant(row, snapshot), expected);
    }
    assert.deepEqual(await regular(), original);
    assert.deepEqual(work(), {runs: 2, decodes: 2, crops: 9});
  }
});

test("a complete set of nonempty cells can still leave a plant entirely invisible", async t => {
  const {directory, select, work} = await setup(t);
  // Both color cells fall below the juvenile cutoff. The mound is still
  // visible at planting, but fades to zero before the mature draw takes over.
  const data = Buffer.alloc(8 * 4, 255);
  data[3] = data[7] = 25;
  const source = PNG.sync.write({width: 1, height: 8, data});
  await writeFile(join(directory, "ore.png"), source);
  const local = await AssetLibrary.openSources({paint: directory});
  t.after(() => local.close());
  const snapshot = await select("1.0.1", source);
  const rows = await snapshot.getPlantPictures([36000, 1, 0].map(left => plantQuery(left, "split")));
  for (const row of rows) {
    assert.ok(row.complete);
    const rendered = await renderPlant(row, snapshot);
    assert.deepEqual(rendered, await renderPlant(plantPicture(split, row.state), local));
    const hidden = row.state.ticksUntilGrown === 1;
    assert.equal(rendered.complete, !hidden);
    assert.equal(rendered.layers.some(layer => layer.rgba[3] !== 0), !hidden);
    assert.deepEqual(rendered.gaps, hidden ? [{part: "plant", field: "layers", reason: "empty-artwork"}] : []);
  }
  assert.deepEqual(work(), {runs: 2, decodes: 1, crops: 8});
});

test("the service reports plant gaps and never treats a missing map as a finished plant", async t => {
  const {select, service} = await setup(t);
  const snapshot = await select("1.0.1", plantSheet);
  const queries = ["missing", "lostMap", "clippedMap", "scripted"].map(name => plantQuery(50, name));
  const rows = await snapshot.getPlantPictures([...queries, plantQuery(null), plantQuery(0, "lostMap")]);
  assert.deepEqual(rows.map(r => r.gaps[0]?.reason), ["missing-prototype", "missing-file", "invalid-geometry",
    "unverified-script-effect", "missing-growth-time", undefined]);
  const pictures = await Promise.all(rows.map(row => renderPlant(row, snapshot)));
  assert.deepEqual(pictures.map(p => p.complete), [false, false, false, false, false, true]);
  assert.deepEqual(pictures.map(p => p.layers.map(l => l.part)), [[], ["mound"], ["mound", "trunk"], [], [], ["trunk", "leaves"]]);
  for (const q of [{...plantQuery(50), x: 1}, {...plantQuery(50), state: {position: 1}}, treeQuery(1)]) {
    await assert.rejects(service.plants(snapshot.revision, [q]), {status: 400});
  }
  await assert.rejects(service.trees(snapshot.revision, [plantQuery(0)]), {status: 400});
  await assert.rejects(snapshot.getPlantPictures([plantQuery(Infinity)]), {code: "INVALID_ARGUMENT"});
  assert.deepEqual(await snapshot.getPlantPictures([]), []);
});

test("placement and raw clock values are rejected before any plant query leaves the client", async t => {
  const {select} = await setup(t);
  const snapshot = await select("1.0.1", plantSheet);
  const {mock} = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected request"));
  const query = plantQuery(50);
  for (const bad of [{...query, position: [1, 2]}, {...query, tick: 71},
    {...query, state: {...query.state, tickGrown: 121}}, {...query, state: {...query.state, x: 0}},
    {...query, state: null}, {...query, state: []}, treeQuery(1), null]) {
    await assert.rejects(snapshot.getPlantPictures([...Array(256).fill(query), bad]), {code: "INVALID_ARGUMENT"});
  }
  assert.equal(mock.callCount(), 0);
});

test("rendered plant cells stay on their own revision and old clients still read originals", async t => {
  const {select, url} = await setup(t);
  const first = await select("1.0.1", plantSheet);
  const legacy = connectOld({url, token: "read"});
  t.after(() => legacy.close());
  const released = await legacy.principal().snapshot();
  assert.equal(released.getPlantPictures, undefined);
  assert.equal(released.revision, first.revision);
  const [before] = await first.getPlantPictures([plantQuery(50)]);
  const next = await select("1.0.2", image([117, 212, 128, 128, 128, 255, 0, 48], 1));
  const [after] = await next.getPlantPictures([plantQuery(50)]);
  assert.notEqual(before.inputs[0].source.sha256, after.inputs[0].source.sha256);
  await assert.rejects(renderPlant(before, next), /revision/);
  await assert.rejects(renderPlant(before, () => assert.fail("unbound read")), /revision/);
  assert.equal((await renderPlant(after, next)).layers[1].rgba[0], 117);
  assert.equal((await renderPlant(before, first)).layers[1].rgba[0], 80);
  assert.deepEqual(await (await released.getOriginal(filename)).toPNG(), plantSheet);
});

test("the plant schema distinguishes growth inputs, maturity and leafless stages from missing sources", async t => {
  const {service, select} = await setup(t);
  const snapshot = await select("1.0.1", plantSheet);
  const schema = await loadServiceSchema();
  const valid = new Ajv({strictRequired: false}).addSchema(schema, "api").getSchema("api#/definitions/plants");
  const leafless = t => ({...plantQuery(t), state: {...age(t), treeStageIndex: 2, treeColorIndex: null}});
  const answer = await service.plants(snapshot.revision, [plantQuery(50), plantQuery(0), leafless(50), leafless(0),
    plantQuery(25, "lostMap"), plantQuery(0, "missing"), plantQuery(null)]);
  assert.ok(valid(answer), JSON.stringify(valid.errors));
  for (const change of [
    rows => { rows[0].inputs.pop(); },
    rows => { rows[0].inputs.reverse(); },
    rows => { rows[0].inputs[0].tint = null; },
    rows => { rows[0].growth = null; },
    rows => { rows[1].state.ticksUntilGrown = 2; },
    rows => { rows[1].state.treeColorIndex = null; },
    rows => { rows[2].excluded = []; },
    rows => { rows[3].inputs.push(rows[1].inputs[1]); },
    rows => { rows[4].gaps = []; },
    rows => { rows[5].complete = true; },
  ]) {
    const broken = structuredClone(answer);
    change(broken.rows);
    assert.equal(valid(broken), false);
  }
});
