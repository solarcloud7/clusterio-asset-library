// Replay the two Atlas machine reports through the real service and HTTP reader.
// Only the game boundary is a fixture. Feed it the exact recorded definitions
// and source PNGs, without a game installation, a running cluster or Docker.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {hash} from "node:crypto";
import {channel} from "node:diagnostics_channel";
import {copyFile, mkdir, readFile, writeFile} from "node:fs/promises";
import {dirname, join, resolve} from "node:path";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {listen, openService} from "../../packages/service/src/index.js";
import {emitDump, game, installation, sha, zipFiles} from "../fixtures/installation.mjs";

const [mode, analysis, stock, modded, output, phase] = process.argv.slice(2);
assert.ok(["centered", "32"].includes(mode) && output, "Expected mode, analysis folder, two dumps and a new private output folder");
const json = async file => JSON.parse(await readFile(file));
const save = (name, value) => writeFile(join(output, name + ".json"), JSON.stringify(value), {flag: "wx"});
const report = i => json(join(analysis, String(i), mode === "centered" ? "centered-release.json" : "centered.json"));
const names = ["stock", "modded"];

async function acquire(service) {
  const cleanup = [], f = await installation({after: fn => cleanup.push(fn)});
  try {
    const builtins = ["base", "space-age", "recycler"].map(name => ({name, version: game}));
    for (const mod of builtins) {
      const directory = join(f.client, "data", mod.name);
      await mkdir(directory, {recursive: true});
      await writeFile(join(directory, "info.json"), JSON.stringify(mod));
    }
    const pin = {name: "maraxsis", version: "1.0.0"};
    const extra = [["info.json", Buffer.from(JSON.stringify(pin))], ["data.lua", Buffer.from("-- replay")]];
    const seen = new Map();
    for (const i of [0, 1]) {
      const input = await report(i);
      for (const row of input.results.filter(row => row.shared)) {
        for (const [index, {filename}] of row.layers.entries()) {
          if (!visible(row.colors[index])) continue;
          const id = input.textures[filename];
          if (seen.has(filename)) { assert.equal(id, seen.get(filename)); continue; }
          const [, name, path] = /^__([a-z-]+)__\/(.+)$/.exec(filename);
          assert.ok(path.split("/").every(p => /^[\w .-]+$/.test(p) && !/^\.+$/.test(p)));
          const bytes = await readFile(join(analysis, String(i), sha(filename) + ".png"));
          assert.equal(sha(bytes), id);
          seen.set(filename, id);
          if (name === pin.name) extra.push([path, bytes]);
          else {
            assert.ok(builtins.some(mod => mod.name === name));
            const file = join(f.client, "data", name, path);
            await mkdir(dirname(file), {recursive: true});
            await writeFile(file, bytes);
          }
        }
      }
    }
    await service.importInstallation({directory: f.client, executable: f.executable, game});
    const bytes = await zipFiles(extra.map(([file, data]) => ["maraxsis_1.0.0/" + file, data]));
    pin.sha1 = hash("sha1", bytes);
    await service.importMod(pin, [bytes]);
    for (const i of [0, 1]) {
      const selection = await service.select(names[i], {game, mods: i ? [...builtins, pin] : builtins});
      assert.ok(selection.revision, JSON.stringify(selection));
    }
    assert.equal(service.stats().processing.decodes, 0);
  } finally { for (const fn of cleanup) await fn(); }
}

const visible = color => !color.omit && color.multiply[3] !== 0;
async function replay(i, client, tag, write) {
  const input = await report(i), rows = input.results.filter(r => r.shared);
  const snapshot = await client.forPack(names[i]).snapshot();
  const selected = await snapshot.getMachines(rows.map(({name, type, options}) => ({name, type, options})));
  const step = mode === "centered" ? 2 : 1;
  const requests = [], poses = [], parts = [];
  for (const [j, row] of rows.entries()) {
    const pose = {key: row.key, layers: []};
    poses.push(pose);
    const answer = selected[j];
    const wanted = row.layers.filter((_, index) => visible(row.colors[index]));
    // The archived sample only retained visible files. Require every visible
    // layer and permit missing files solely for recorded invisible layers.
    for (const gap of answer.gaps) {
      assert.equal(gap.reason, "missing-file");
      assert.ok(row.layers.some((layer, k) => gap.path === layer.path && !visible(row.colors[k])));
    }
    const layers = answer.layers.filter(l => wanted.some(v => v.path === l.path));
    assert.deepEqual(layers.map(l => l.path), wanted.map(l => l.path));
    for (const l of layers) {
      const index = row.layers.findIndex(v => v.path === l.path);
      assert.deepEqual(row.colors[index].multiply, [1, 1, 1, 1]);
      const {source, image, ...geometry} = l;
      for (const k of ["filename", "region", "x", "y", "width", "height"]) assert.deepEqual(geometry[k], row.layers[index][k]);
      assert.equal(source.sha256, input.textures[l.filename]);
      const x = Math.floor(l.x / step), y = Math.floor(l.y / step);
      const width = Math.floor((l.x + l.width) / step) - x, height = Math.floor((l.y + l.height) / step) - y;
      requests.push({kind: "region", path: source.path, sha256: source.sha256, region: l.region, size: {width, height}});
      const part = {index, x, y, width, height, sourceSha256: source.sha256};
      pose.layers.push(part);
      parts.push(part);
    }
  }
  const results = await snapshot.batch(requests), delivered = new Map();
  for (const [k, result] of results.entries()) {
    assert.deepEqual(result.gaps, []);
    const {image} = result.layers[0], part = parts[k];
    assert.equal(image.width, part.width);
    assert.equal(image.height, part.height);
    const file = "png/" + image.sha256 + ".png";
    Object.assign(part, {sha256: image.sha256, file});
    if (delivered.has(image.sha256)) continue;
    const bytes = await image.toPNG();
    assert.equal(sha(bytes), image.sha256);
    delivered.set(image.sha256, true);
    if (write) await writeFile(join(output, file), bytes, {flag: "wx"}).catch(async error => {
      if (error.code !== "EEXIST") throw error;
      assert.equal(sha(await readFile(join(output, file))), image.sha256);
    });
  }
  await snapshot.assertCurrent();
  const result = {mode, pack: input.pack, revision: snapshot.revision, dump: input.dump, poses};
  if (write) await save(names[i], result);
  else assert.deepEqual(result, await json(join(output, names[i] + ".json")));
  return {tag, poses: poses.length, requests: parts.length, distinct: new Set(requests.map(q => JSON.stringify(q))).size,
    files: delivered.size, downloads: client.stats().downloads};
}
async function run() {
  const events = [], summaries = [];
  channel("factorio-asset-library.decode").subscribe(e => events.push({action: "decode", ...e}));
  channel("factorio-asset-library.operation").subscribe(e => events.push(e));
  const service = await openService({directory: resolve(output, "store"), pixelCacheBytes: 0,
    run: async (_, args, {cwd}) => {
      assert.equal(phase, "cold");
      const {mods} = await json(join(cwd, "mods/mod-list.json"));
      const i = Number(mods.some(m => m.name === "maraxsis" && m.enabled));
      const file = i ? modded : stock;
      assert.equal(sha(await readFile(file)), (await report(i)).dump);
      await emitDump(cwd);
      await copyFile(file, join(cwd, "script-output/data-raw-dump.json"));
    }});
  const http = await listen(service, {readToken: "offline"});
  try {
    if (phase === "cold") await acquire(service);
    for (const i of phase === "cold" ? [0, 1, 0, 1] : [1, 0]) {
      const write = phase === "cold" && summaries.length < 2;
      const client = AssetLibrary.connectService({url: http.url, token: "offline"});
      try {
        const before = service.stats().processing;
        const result = await replay(i, client, names[i] + (write ? "-cold" : "-reuse"), write);
        const counts = service.stats().processing;
        const work = Object.fromEntries(Object.keys(counts).map(k => [k, counts[k] - before[k]]));
        const trace = events.splice(0);
        const summary = {...result, work, pid: process.pid};
        console.log(JSON.stringify(summary));
        summaries.push({...summary, trace});
        const expected = !write ? 0 : i ? 3 : mode === "centered" ? 75 : 130;
        assert.equal(result.distinct, i ? 133 : 130);
        assert.equal(work.crops, mode === "centered" ? expected : 0);
        assert.equal(work.resizes, mode === "32" ? expected : 0);
        assert.equal(work.encodes, expected);
        assert.equal(work.decodes, write ? i ? 3 : mode === "centered" ? 66 : 121 : 0);
        assert.equal(new Set(trace.filter(e => e.action === "decode").map(e => e.sha256)).size, work.decodes);
      } finally { await client.close(); }
    }
    await save(phase, summaries);
  } finally { await http.close(); await service.close(); }
}

if (phase) await run();
else {
  await mkdir(output);
  await mkdir(join(output, "png"));
  for (const step of ["cold", "restart"]) execFileSync(process.execPath, [...process.argv.slice(1), step], {stdio: "inherit"});
  const cold = await json(join(output, "cold.json")), restart = await json(join(output, "restart.json"));
  assert.notEqual(cold[0].pid, restart[0].pid);
  const keys = (row, action) => row.trace.filter(e => e.action === action).map(e => e.key);
  const stockKeys = keys(cold[0], "render"), allKeys = [...stockKeys, ...keys(cold[1], "render")];
  assert.equal(allKeys.length, new Set(allKeys).size);
  assert.deepEqual(new Set(keys(cold[1], "hit")), new Set(stockKeys));
  for (const [row, expected] of [[cold[2], stockKeys], [cold[3], allKeys], [restart[0], allKeys], [restart[1], stockKeys]]) {
    assert.deepEqual(new Set(keys(row, "hit")), new Set(expected));
    assert.deepEqual(keys(row, "render"), []);
  }
}
