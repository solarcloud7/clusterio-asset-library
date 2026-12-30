// Local, opt-in replay. The supplied consumer checkouts are trusted executable code.
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {hash} from "node:crypto";
import {mkdtemp, readFile, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {PNG} from "pngjs";
import {openReference, project} from "../../packages/capture/index.js";
import {collectionRoot} from "../../packages/capture/collection.js";
import {compareRegion, publishComparisons} from "../../packages/capture/comparison.js";

const [atlas, tables, factograph, art] = process.argv.slice(2).map(p => resolve(p));
if (!art) throw new Error("Supply ATLAS STAGED_TABLES FACTOGRAPH ORIGINAL_ART_ROOT");
const root = collectionRoot();
const workflow = join(atlas, "tools/sprites/workflow");
const {captures} = await import(pathToFileURL(join(workflow, "belt-contract.mjs")));
assert.equal(captures.length, 2);
assert.equal(new Set(captures.map(c => c.request)).size, 2);
const references = [];
for (const {request, evidence} of captures) {
  const ref = await openReference(root, request, evidence);
  const {scene, original} = ref.request;
  assert.equal(original.game, "2.1.25");
  assert.equal(scene.pixelsPerTile, 64);
  assert.deepEqual(scene.frames, [63, 64, 95, 96, 97]);
  references.push(ref);
}

const decode = async path => PNG.sync.read(await readFile(path));
const json = async path => JSON.parse(await readFile(path));
function rgb(image, scene) {
  assert.equal(image.width, scene.width);
  assert.equal(image.height, scene.height);
  const buffer = Buffer.alloc(image.width * image.height * 3);
  for (let i = 0, j = 0; i < image.data.length; i += 4, j += 3) {
    for (let c = 0; c < 3; c++) buffer[j+c] = image.data[i+c];
  }
  return buffer;
}

// The blueprint renderer supplies a transparent, tightly cropped scene with a world-space origin.
function align(scene, offset, render, empty) {
  const projected = project(scene, offset);
  const x = projected.x + render.left, y = projected.y + render.top;
  const {width, height, data} = PNG.sync.read(render.png);
  assert.ok(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0
    && x + width <= scene.width && y + height <= scene.height, "Unaligned blueprint render");
  const output = {...empty, data: Buffer.from(empty.data)};
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const i = 4 * ((y + row) * scene.width + x + col), j = 4 * (row * width + col);
    const alpha = data[j+3] / 255;
    for (let c = 0; c < 3; c++) output.data[i+c] = Math.round(data[j+c] * alpha + empty.data[i+c] * (1 - alpha));
  }
  return output;
}

async function blueprintRenderer() {
  const {original, sources} = references[0].request;
  const factorioDataDir = join(art, original.inputKey);
  const manifestPath = join(factorioDataDir, "manifest.json");
  const pins = await json(join(factograph, "test/fixtures/rail-variation", original.game, "provenance.json"));
  assert.equal(hash("sha256", await readFile(manifestPath)), pins.manifestSha256);
  for (const ref of references) {
    assert.deepEqual(ref.request.original, original);
    assert.deepEqual(ref.request.sources, sources);
  }
  for (const [path, expected] of Object.entries(sources.textures)) {
    const file = path.replace(/^__([\w-]+)__\//, "$1/");
    assert.ok(!file.includes("..") && /^[\w/-]+\.png$/.test(file));
    assert.equal(hash("sha256", await readFile(join(factorioDataDir, file))), expected, path);
  }
  const {createNativeSceneRenderer} = await import(pathToFileURL(join(factograph, "src/native-scene.mjs")));
  return createNativeSceneRenderer({factorioDataDir, manifestPath, dumpPath: references[0].dumpPath, railProfilePath: false});
}

async function runAtlas(output) {
  const script = join(workflow, "shared-viewer.mjs");
  await promisify(execFile)(process.execPath, [script, tables, output, "strips", resolve("packages/capture/index.js"), root],
    {cwd: atlas, env: {...process.env, ATLAS_PROOF_OUTPUT: output}, timeout: 180000, windowsHide: true});
}

async function replay(output) {
  const renderer = await blueprintRenderer();
  let atlasError, rows;
  try { await runAtlas(output); } catch (error) { atlasError = error; }
  try { rows = await json(join(output, "strips.json")); }
  catch (error) { if (!atlasError || error.code !== "ENOENT") throw error; }
  const results = [];
  let index = 0;
  for (const ref of references) {
    const {folder, evidence, key} = ref;
    const {scene} = ref.request;
    const {width, height} = scene;
    const empty = await decode(join(folder, "empty.png"));
    const background = rgb(empty, scene);
    const previews = new Map();
    for (const {tick, blueprintOffset} of ref.observations.frames) {
      const game = rgb(await decode(join(folder, tick + ".png")), scene);
      const region = {width, height, background};
      const score = actual => compareRegion(game, actual, {...region, top: height / 2});
      const fields = {scene: scene.name, evidence, tick};
      if (rows) {
        // The Atlas browser already scored this region using the library. Keep its results.
        const {request, tick: observed, ...belts} = rows[index++];
        assert.equal(request, key);
        assert.equal(observed, tick);
        assert.ok(belts.measured > 0 && Number.isSafeInteger(belts.changed) && Number.isSafeInteger(belts.peak));
        const png = await readFile(join(output, "strip-" + key.slice(0, 8) + "-" + tick + ".png"));
        results.push({...fields, png, app: "Atlas", scores: {belts}, note: "Browser replay. Only the lower half contains Atlas entities"});
      }
      const blueprint = await readFile(join(folder, tick + ".bp"), "utf8");
      const id = hash("sha256", blueprint + JSON.stringify(blueprintOffset));
      if (!previews.has(id)) {
        const rendered = await renderer.render(blueprint);
        assert.equal(rendered.includeShadows, false);
        const full = align(scene, blueprintOffset, rendered, empty);
        previews.set(id, {png: PNG.sync.write(full), actual: rgb(full, scene), frame: rendered.beltFrame});
      }
      const {png, actual, frame} = previews.get(id);
      results.push({...fields, app: "Factograph", png,
        scores: {belts: score(actual), refineries: compareRegion(game, actual, {...region, bottom: height / 2})},
        note: "Static blueprint preview at frame " + frame + ". Tick identifies the game reference only"});
    }
  }
  const folder = await publishComparisons(root, results);
  console.log("Saved comparisons in", folder);
  for (const r of results) console.log(r.app, r.scene, r.tick, JSON.stringify(r.scores));
  if (atlasError) throw atlasError;
  assert.equal(rows.length, index);
  if (results.some(r => Object.values(r.scores).some(s => s.changed))) {
    throw new Error("Application pixels differ from the reference. Inspect the saved comparisons.");
  }
}

const output = await mkdtemp(join(tmpdir(), "capture-apps-"));
try { await replay(output); } finally { await rm(output, {recursive: true, force: true}); }
