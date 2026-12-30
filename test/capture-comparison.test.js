import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp, readFile, readdir, rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {PNG} from "pngjs";
import {compareRegion, publishComparisons, writeScores} from "../packages/capture/comparison.js";

test("a rectangular equipment cell excludes both neighboring columns on every row", () => {
  const background = Buffer.alloc(18), actual = Buffer.from([8,0,0, 0,0,3, 9,0,0, 8,0,0, 0,4,0, 9,0,0]);
  const region = {width: 3, height: 2, left: 1, right: 2, background};
  assert.deepEqual(compareRegion(background, actual, region), {measured: 2, changed: 1, peak: 4});
  for (const bounds of [{left: -1}, {right: 4}, {right: 1}, {left: 0.5}]) {
    assert.throws(() => compareRegion(background, actual, {...region, ...bounds}), /region/);
  }
});

test("the offline report preserves both passing and failing results and rejects an empty run", async t => {
  const root = await mkdtemp(join(tmpdir(), "scores-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const file = join(root, "scores.json"), rows = [{tick: 63, measured: 1, changed: 0, peak: 3}];
  assert.equal(await writeScores(file, rows), true);
  rows.push({tick: 64, measured: 1, changed: 1, peak: 4});
  assert.equal(await writeScores(file, rows), false);
  await assert.rejects(writeScores(file, []), /No comparisons/);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), rows);
});

test("RGB comparison counts missing and extra artwork, ignores background and enforces the region", () => {
  const actual = Buffer.from([255,0,0, 0,0,0, 0,0,0, 0,0,4, 0,3,0, 0,0,0]);
  const expected = Buffer.from([0,0,0, 0,0,0, 0,0,0, 0,0,0, 0,0,0, 9,0,0]);
  const options = {width: 3, height: 2, top: 1, background: Buffer.alloc(18), tolerance: 3};
  assert.deepEqual(compareRegion(expected, actual, options), {measured: 3, changed: 2, peak: 9});
  assert.throws(() => compareRegion(expected, actual.subarray(1), options), /dimensions/);
  assert.throws(() => compareRegion(expected, actual, {...options, top: 0.5}), /region/);
  assert.throws(() => compareRegion(options.background, options.background, options), /Empty/);
});

test("replaying an identical report keeps one folder and one copy of each render", async t => {
  const root = await mkdtemp(join(tmpdir(), "replay-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const png = PNG.sync.write(new PNG({width: 2, height: 2, fill: true}));
  const results = [95, 96].map(tick => ({tick, png, scene: "fixture", app: "demo", scores: {}}));
  const path = await publishComparisons(root, results);
  assert.equal(await publishComparisons(root, results), path);
  assert.equal((await readdir(path)).length, 2);
  assert.equal((await readdir(join(root, "reports"))).length, 1);
});
