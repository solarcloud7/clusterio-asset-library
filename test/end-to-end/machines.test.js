import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {machinePicture, pictureBounds} from "@solarcloud7/clusterio-asset-library/machines";
import {emitDump, image} from "../fixtures/installation.mjs";
import {prototypes} from "../fixtures/lifecycle.mjs";
import {openStack} from "../fixtures/service-stack.mjs";

const sheet = "__base__/tank.png";
// Each frame is one pixel, whose red says which one it is: two bodies, then a cover for each side.
const pixels = image([1, 2, 10, 20, 30, 40]);
const covers = Object.fromEntries(["north", "east", "south", "west"].map((side, i) => [side, {filename: sheet, size: 1, x: i + 2}]));
const tank = extra => ({type: "storage-tank", pictures: {picture: {sheets: [{filename: sheet, size: 1, frames: 2}]}}, fluid_box: {pipe_covers: covers, ...extra,
  pipe_connections: [{direction: 0, position: [-1, -1]}, {direction: 4, position: [1, 1]}]}});
const tanks = {tank: tank(), reservoir: {...tank(), window_bounding_box: [[0, 0], [1, 1]],
  pictures: {...tank().pictures, window_background: {filename: sheet, size: 1, x: 3}, flow_sprite: {filename: sheet, size: 1, x: 4}}},
  cross: {...tank(), window_bounding_box: [[0, 0], [0, 0]], pictures: {...tank().pictures,
    window_background: {filename: "__core__/graphics/empty.png", width: 1, height: 1}}},
  link: {...tank(), fluid_box: {pipe_connections: [{direction: 0, position: [0, 0]}, {connection_type: "linked", linked_connection_id: 0}]}},
  lost: tank({pipe_covers: {...covers, north: {filename: "__base__/gone.png", size: 1}}}),
  beyond: tank({pipe_covers: {...covers, north: {filename: sheet, size: 1, x: 6}}})};
const idlePump = glass => ({type: "pump", animations: {filename: sheet, size: 1, scale: 0.5, shift: [1 / 128, 1 / 128]},
  glass_pictures: {filename: glass, size: 1, x: 1}, fluid_animation: {filename: sheet, size: 1, x: 2}});
const pumps = {dry: idlePump(sheet), broken: idlePump("__base__/missing.png"),
  shifted: {...idlePump(sheet), animations: {filename: sheet, width: 6, height: 1, scale: 0.5, shift: [-1.5 / 64, 0.5 / 64]}}};

async function setup(t) {
  const reactor = filename => ({type: "reactor", picture: {filename: sheet, size: 1},
    heat_buffer: {minimum_glow_temperature: 50, connections: [{position: [0, 0], direction: 0}, {position: [0, 0], direction: 4}]},
    connection_patches_disconnected: {sheet: {filename, size: 1, x: 2, variation_count: 2}}});
  const mixer = {type: "assembling-machine", graphics_set: {animation: {filename: sheet, size: 1},
    working_visualisations: [{always_draw: true, apply_recipe_tint: "secondary", animation: {filename: sheet, size: 1, x: 1}}]}};
  return openStack(t, {
    prepare: f => writeFile(join(f.client, "data/base/tank.png"), pixels),
    run: (binary, args, {cwd}) => emitDump(cwd,
      {...prototypes(), "storage-tank": tanks, pump: pumps, "assembling-machine": {mixer},
        reactor: {tower: reactor(sheet), broken: reactor("__base__/gone.png")}}),
  });
}

const redAt = async (picture, {left, top}) => (await picture.toRGBA())[(top * picture.width + left) * 4];
const key = i => "fluid_box.pipe_connections[" + i + "]";
const query = (name, options) => ({type: "storage-tank", name, options});

test("a client can sort covers using just the existing layer fields and the tank's position", async t => {
  const {snapshot} = await setup(t);
  const [picture] = await snapshot.getMachines([query("tank", {connections: {[key(0)]: "open", [key(1)]: "open"}})]);
  assert.deepEqual(picture.gaps, []);
  assert.deepEqual(picture.layers.map(({shift, depth, secondaryDrawOrder}) => [shift, depth, secondaryDrawOrder]), [
    [[-1, -2], 0, -64], [[0, 0], 0, 0], [[2, 1], 0, 64],
  ]);
  // The released comparator adds depth to y before comparing x and secondary order.
  const parts = picture.layers.map(({region, depth, secondaryDrawOrder}) => ({id: region.left, y: 10 + depth, x: 5, secondaryDrawOrder}));
  parts.push({id: "behind", y: 9, x: 6, secondaryDrawOrder: 100}, {id: "front", y: 11, x: 4, secondaryDrawOrder: -100});
  parts.reverse().sort((a, b) => a.y - b.y || a.x - b.x || a.secondaryDrawOrder - b.secondaryDrawOrder);
  assert.deepEqual(parts.map(p => p.id), ["behind", 2, 0, 3, "front"]);
});

test("one snapshot returns cold patches in order and reports missing sheets beside the body", async t => {
  const {snapshot} = await setup(t);
  const heat = {temperature: 15, connected: false};
  const [cold, unknown, hot, broken] = await snapshot.getMachines([
    {type: "reactor", name: "tower", options: {heat}}, {type: "reactor", name: "tower"},
    {type: "reactor", name: "tower", options: {heat: {...heat, temperature: 50}}},
    {type: "reactor", name: "broken", options: {heat}},
  ]);
  assert.deepEqual([...cold.gaps, ...unknown.gaps], []);
  assert.deepEqual(await Promise.all(cold.layers.map(({image, region}) => redAt(image, region))), [10, 20, 1]);
  assert.deepEqual(hot.gaps, [{path: "heat", reason: "unsupported-connection"}]);
  // Each port loses its own region of the sheet.
  const missing = {path: "connection_patches_disconnected.sheet", reason: "missing-file"};
  assert.deepEqual(broken.gaps, [missing, missing]);
  for (const {layers} of [unknown, hot, broken]) assert.deepEqual(layers.map(layer => layer.path), ["picture"]);
});

test("one snapshot distinguishes no recipe from an assigned or unknown recipe without preparing images", async t => {
  const {service, snapshot} = await setup(t);
  const answers = await snapshot.getMachines([false, true, undefined].map(recipeAssigned =>
    ({type: "assembling-machine", name: "mixer", options: {recipeAssigned}})));
  assert.deepEqual(answers.flatMap(row => row.gaps), []);
  assert.deepEqual(answers.map(row => row.layers.map(l => l.recipeTint)), [
    [undefined], [undefined, "secondary"], [undefined, "secondary"],
  ]);
  assert.deepEqual(answers[0].excluded, [{path: "graphics_set.working_visualisations[0]", reason: "no-recipe"}]);
  const {decodes, crops, encodes} = service.stats().processing;
  assert.deepEqual([decodes, crops, encodes], [0, 0, 0]);
});

test("the service gives the same answers as the library offline, with the pixels of each layer", async t => {
  const {service, snapshot} = await setup(t), queries = [];
  for (const direction of [0, 4, 8, 12]) for (const first of ["connected", "open", undefined]) {
    queries.push(query("tank", {direction, roles: ["body"], connections: {...first && {[key(0)]: first}, [key(1)]: "open"}}));
  }
  queries.push(query("tank"), query("tank", {flipped: true, connections: {}}), query("tank", {side: 4}));
  const connections = {[key(0)]: "connected", [key(1)]: "connected"};
  for (const fluidEmpty of [true, false, undefined]) queries.push(query("reservoir", {direction: 4, connections, fluidEmpty}));
  const answers = await snapshot.getMachines(queries);
  for (const [i, {type, name, layers, ...picture}] of answers.entries()) {
    const offline = JSON.parse(JSON.stringify(machinePicture(tanks[name], queries[i].options)));
    assert.deepEqual({layers: layers.map(({source, image, ...layer}) => layer), ...picture}, offline);
  }
  // Facing east, the tank shows its second body. Its open connections lead east and south.
  const {layers} = answers[4], found = await Promise.all(layers.map(({image, region}) => redAt(image, region)));
  assert.deepEqual(found, [20, 2, 30]);
  assert.deepEqual(await layers[0].image.toPNG(), pixels, "The sheet is the game's own file");
  const reservoirs = answers.slice(-3);
  assert.deepEqual(reservoirs.map(a => a.gaps.length), [0, 2, 2]);
  assert.deepEqual(reservoirs.map(a => a.layers.map(l => l.region.left)), [[3, 1], [1], [1]]);
  assert.deepEqual(await Promise.all(reservoirs[0].layers.map(({image, region}) => redAt(image, region))), [20, 2]);
  const {decodes, crops, encodes} = service.stats().processing;
  assert.deepEqual([decodes, crops, encodes], [0, 0, 0]);
});

test("dry pumps and windowless tanks keep their observations and original sheets through the service", async t => {
  const {service, snapshot} = await setup(t);
  const connections = {[key(0)]: "open", [key(1)]: "open"}, dry = {active: false, fluidEmpty: true, connections: {}};
  const queries = [{type: "pump", name: "dry", options: dry}, {type: "pump", name: "dry", options: {...dry, fluidEmpty: false}},
    query("cross", {fluidEmpty: true, connections}), query("link", {fluidEmpty: true, connections}),
    query("link", {fluidEmpty: true, connections: {[key(0)]: "open"}}), query("link", {connections})];
  const result = await snapshot.getMachines(queries);
  for (const [i, {type, name, layers, ...info}] of result.entries()) {
    const offline = machinePicture((type === "pump" ? pumps : tanks)[name], queries[i].options);
    assert.deepEqual({...info, layers: layers.map(({source, image, ...l}) => l)}, JSON.parse(JSON.stringify(offline)));
  }
  assert.deepEqual(result.map(r => r.gaps.map(g => g.reason)),
    [[], ["unsupported-fluid"], [], [], ["unknown-connection"], ["unsupported-fluid"]]);
  assert.deepEqual(await Promise.all(result[0].layers.map(({image, region}) => redAt(image, region))), [1, 2]);
  assert.deepEqual(result[2].layers.map(l => l.region.left), [2, 0, 3]);
  assert.deepEqual(result[3].connections.map(c => c.path), [key(0)]);
  const [lost] = await snapshot.getMachines([{type: "pump", name: "broken", options: dry}]);
  assert.deepEqual(lost.gaps, [{path: "glass_pictures", reason: "missing-file"}]);
  assert.deepEqual(lost.layers.map(l => l.path), ["animations"]);
  assert.equal(service.stats().processing.crops, 0);
});

test("adjacent native pump regions reuse a column of the same original frame", async t => {
  const {snapshot, service} = await setup(t);
  const options = {active: false, fluidEmpty: true, connections: {}};
  const [row] = await snapshot.getMachines([{type: "pump", name: "shifted", options}]);
  assert.deepEqual(row.gaps, []);
  assert.deepEqual(row.layers.map(l => l.path), ["animations", "animations", "glass_pictures"]);
  const parts = row.layers.slice(0, 2);
  assert.deepEqual(parts.map(l => [l.x, l.y, l.width]), [[-5, 0, 3], [-2, 0, 4]]);
  const requests = parts.map(({source: {path, sha256}, region}) => ({kind: "region", path, sha256, region, sourcePixels: true}));
  for (let i = 0; i < 2; i++) {
    const prepared = await snapshot.batch(requests);
    const reds = await Promise.all(prepared.map(async r => [...await r.layers[0].image.toRGBA()].filter((v, i) => i % 4 === 0)));
    assert.deepEqual(reds, [[1, 2, 10], [10, 20, 30, 40]]);
  }
  assert.equal(service.stats().processing.crops, 2);
});

test("a missing file or frame and an unknown machine are gaps beside what works", async t => {
  const {snapshot} = await setup(t), connections = {[key(0)]: "open", [key(1)]: "open"};
  const [lost, beyond, none, type] = await snapshot.getMachines([query("lost", {connections}), query("beyond", {connections}), query("none"), {type: "toString", name: "name"}]);
  for (const [picture, reason] of [[lost, "missing-file"], [beyond, "invalid-geometry"]]) {
    assert.deepEqual(picture.gaps, [{path: "fluid_box.pipe_covers.north", reason}]);
    assert.deepEqual(await Promise.all(picture.layers.map(({image, region}) => redAt(image, region))), [1, 20]);
    // The space of the cover that is left out isn't counted.
    assert.deepEqual(picture.bounds, pictureBounds(picture.layers));
    assert.notDeepEqual(picture.bounds, machinePicture(tanks[picture.name], {connections}).bounds);
  }
  assert.deepEqual([none.layers, none.bounds, none.gaps], [[], null, [{path: "storage-tank.none", reason: "missing-prototype"}]]);
  assert.equal(type.gaps[0].reason, "missing-prototype");
});

test("any number of machines is asked for in groups, and keeps its order", async t => {
  const {snapshot} = await setup(t), queries = Array.from({length: 300}, (_, i) => query(i % 2 ? "tank" : "lost", {direction: i % 4 * 4, connections: {}}));
  const calls = t.mock.method(globalThis, "fetch"), answers = await snapshot.getMachines(queries);
  assert.equal(calls.mock.callCount(), 2);
  assert.deepEqual(answers.map(({name, connections: [{side}]}) => [name, side]), queries.map(({name}, i) => [name, ["north", "east", "south", "west"][i % 4]]));
  assert.deepEqual(await snapshot.getMachines([]), []);
  await assert.rejects(snapshot.getMachines({}), {code: "INVALID_ARGUMENT"});
});

test("one request takes 1 to 256 machines, and lets others have their turn", async t => {
  const {service, snapshot: {revision}} = await setup(t), many = count => Array.from({length: count}, () => query("tank"));
  for (const queries of [[], many(257), {}, null]) await assert.rejects(service.machines(revision, queries), {status: 400, message: "Invalid batch size"});
  for (const wrong of [{type: "storage-tank"}, {...query("tank"), name: "n".repeat(513)}, query("tank", [])]) {
    await assert.rejects(service.machines(revision, [wrong]), {status: 400});
  }
  let turns = 0, done = false;
  (function other() { turns++; if (!done) setImmediate(other); })();
  assert.equal((await service.machines(revision, many(256))).rows.length, 256);
  done = true;
  assert.ok(turns >= 256);
});

test("an older service and an answer to another question are told apart", async t => {
  const {snapshot} = await setup(t), real = fetch;
  for (const [change, expected] of [
    [() => Response.json({error: "Unknown service request"}, {status: 404}), {code: "INCOMPATIBLE_SERVICE"}],
    [() => Response.json({error: "Unknown revision"}, {status: 404}), {status: 404}],
    [body => Response.json({...body, revision: "a".repeat(64)}), {status: 409}], [body => Response.json({...body, rows: []}), {status: 409}],
    [body => Response.json({...body, rows: [{...body.rows[0], name: "other"}]}), {status: 409}],
  ]) {
    const {mock} = t.mock.method(globalThis, "fetch", async (...request) => change(await (await real(...request)).json()));
    await assert.rejects(snapshot.getMachines([query("tank")]), expected);
    mock.restore();
  }
});
