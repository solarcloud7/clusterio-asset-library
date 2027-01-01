import assert from "node:assert/strict";
import {mkdir, mkdtemp, readdir, readFile, rm, unlink, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {PNG} from "pngjs";
import sharp from "sharp";
import yazl from "yazl";
import {AssetLibrary} from "../index.js";
import {entityPicture} from "../entities/index.js";
import {verifyRenderedImage} from "../offline/cache.js";
import {compositeLayer, createLayerRenderer} from "../offline/index.js";

function makePng(width, height, rgba) {
  const png = new PNG({width, height});
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = typeof rgba === "function" ? rgba(x, y) : rgba;
      const i = (y * width + x) * 4;
      png.data[i] = c[0]; png.data[i + 1] = c[1]; png.data[i + 2] = c[2]; png.data[i + 3] = c[3];
    }
  }
  return PNG.sync.write(png);
}

async function writeZip(zipPath, entries) {
  const zip = new yazl.ZipFile();
  for (const [name, buf] of entries) zip.addBuffer(buf, name);
  zip.end();
  const chunks = [];
  for await (const chunk of zip.outputStream) chunks.push(chunk);
  await writeFile(zipPath, Buffer.concat(chunks));
}

const pixelAt = (buf, w, x, y) => [...buf.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];

test("verifyRenderedImage validates rectangular dimensions and rejects empty buffers when disallowed", () => {
  const rect = Buffer.alloc(2 * 3 * 4);
  rect[3] = 255;
  rect[7] = 128;
  assert.deepEqual(verifyRenderedImage({width: 2, height: 3, data: rect}, {width: 2, height: 3}), {opaquePixels: 2});
  assert.throws(() => verifyRenderedImage({width: 2, height: 3, data: rect}, {width: 3, height: 2}));
  assert.throws(() => verifyRenderedImage({width: 2, height: 3, data: Buffer.alloc(24)}, {width: 2, height: 3}, {allowEmpty: false}));
});

test("compositeLayer handles straight-alpha, additive blend, tinting, clipping, and validation", () => {
  const dst = Buffer.alloc(4 * 4 * 4);
  const src = Buffer.from([200, 100, 50, 255, 200, 100, 50, 255, 200, 100, 50, 255, 200, 100, 50, 255]);
  compositeLayer(dst, 4, 4, src, 2, 2, -1, 0, [0.5, 1, 1, 1], "normal");
  assert.deepEqual(pixelAt(dst, 4, 0, 0), [100, 100, 50, 255]);
  assert.deepEqual(pixelAt(dst, 4, 1, 0), [0, 0, 0, 0]);

  compositeLayer(dst, 4, 4, src, 2, 2, 0, 0, [1, 1, 1, 1], "additive");
  assert.deepEqual(pixelAt(dst, 4, 0, 0), [255, 200, 100, 255]);

  // Additive blend on transparent destination preserves straight-alpha color without darkening.
  const transparentDst = Buffer.from([0, 0, 0, 0]);
  compositeLayer(transparentDst, 1, 1, Buffer.from([200, 100, 50, 128]), 1, 1, 0, 0, [1, 1, 1, 1], "additive");
  assert.deepEqual([...transparentDst], [200, 100, 50, 128]);

  // Additive blend on semi-transparent destination weights destination RGB by its alpha.
  const faintDst = Buffer.from([200, 0, 0, 26]);
  compositeLayer(faintDst, 1, 1, Buffer.from([100, 0, 0, 255]), 1, 1, 0, 0, [1, 1, 1, 1], "additive");
  assert.deepEqual([...faintDst], [120, 0, 0, 255]);

  const semiDst = Buffer.from([0, 0, 200, 128]);
  compositeLayer(semiDst, 1, 1, Buffer.from([200, 0, 0, 128]), 1, 1, 0, 0);
  assert.ok(semiDst[0] > 120 && semiDst[2] > 60 && semiDst[3] > 185);

  assert.throws(() => compositeLayer(dst, 4, 4, src, 2, 2, 0, 0, [NaN, 1, 1, 1]), RangeError);
  assert.throws(() => compositeLayer(dst, 4, 4, src, 2, 2, 0, 0, [1, 1, 1, 1], "multiplicative"), RangeError);
});

test("createLayerRenderer renders layers, skips unresolved color masks, downsamples 64->32, and caches byte-identical PNGs", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "asset-lib-layer-render-"));
  t.after(() => rm(tmp, {recursive: true, force: true}));
  const baseDir = join(tmp, "base"), cacheDir = join(tmp, "cache");
  await mkdir(join(baseDir, "graphics"), {recursive: true});
  await writeFile(join(baseDir, "graphics", "body.png"), makePng(64, 64, [200, 60, 40, 255]));
  await writeFile(join(baseDir, "graphics", "glow.png"), makePng(32, 32, [20, 80, 100, 255]));

  const selected = entityPicture({
    type: "solar-panel",
    name: "solar-panel",
    picture: {
      layers: [
        {filename: "__base__/graphics/body.png", width: 64, height: 64, scale: 0.5},
        {filename: "__base__/graphics/glow.png", width: 32, height: 32, scale: 0.5, blend_mode: "additive", draw_as_glow: true},
        // Runtime-tinted overlay mask must be reported in unresolvedColors rather than failing tintAsOverlay.
        {filename: "__base__/graphics/body.png", width: 64, height: 64, scale: 0.5, apply_runtime_tint: true, tint_as_overlay: true},
      ],
    },
  });

  const r1 = await createLayerRenderer({roots: {base: baseDir}, cacheDirectory: cacheDir, cacheVersion: 1});
  t.after(() => r1.close());
  const cold = await r1.render(selected.layers, {sourcePixelsPerTile: 64, pixelsPerTile: 32});
  assert.equal("error" in cold, false);
  assert.equal(cold.cached, false);
  assert.equal(cold.width, 32);
  assert.equal(cold.height, 32);
  assert.equal(cold.opaquePixels, 32 * 32);
  assert.deepEqual(cold.unresolvedColors, [{path: "picture.layers[2]", color: "runtimeTint"}]);
  assert.deepEqual(r1.stats, {hits: 0, misses: 1, rendered: 1});
  assert.ok(pixelAt(cold.data, 32, 16, 16)[0] > 210);

  // Cached object on disk is a real verifiable PNG.
  const objects = await readdir(join(cacheDir, "objects"));
  assert.equal(objects.length, 1);
  assert.ok(objects[0].endsWith(".png"));

  const r2 = await createLayerRenderer({roots: {base: baseDir}, cacheDirectory: cacheDir, cacheVersion: 1});
  t.after(() => r2.close());
  const warm = await r2.render(selected.layers, {sourcePixelsPerTile: 64, pixelsPerTile: 32});
  assert.equal("error" in warm, false);
  assert.equal(warm.cached, true);
  assert.deepEqual(warm.data, cold.data);
  assert.deepEqual(r2.stats, {hits: 1, misses: 0, rendered: 0});
});

test("disk cache rejects corrupt/truncated entries, invalidates on .zip override, file mutation, and file deletion", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "asset-lib-layer-cache-"));
  t.after(() => rm(tmp, {recursive: true, force: true}));
  const baseDir = join(tmp, "base"), cacheDir = join(tmp, "cache");
  await mkdir(join(baseDir, "graphics"), {recursive: true});
  const texPath = join(baseDir, "graphics", "box.png");
  await writeFile(texPath, makePng(32, 32, [10, 200, 30, 255]));
  const layers = [{path: "picture", filename: "__base__/graphics/box.png", region: {left: 0, top: 0, width: 32, height: 32}, x: -16, y: -16, width: 32, height: 32}];

  const r1 = await createLayerRenderer({roots: {base: baseDir}, cacheDirectory: cacheDir});
  t.after(() => r1.close());
  const initial = await r1.render(layers);
  assert.equal("error" in initial, false);
  assert.deepEqual(pixelAt(initial.data, 32, 16, 16), [10, 200, 30, 255]);

  // Corrupt cached PNG object and recipe pointer -> must reject and re-render cleanly.
  const [objFile] = await readdir(join(cacheDir, "objects"));
  const objPath = join(cacheDir, "objects", objFile);
  await writeFile(objPath, (await readFile(objPath)).subarray(0, 20));
  const rCorrupt = await createLayerRenderer({roots: {base: baseDir}, cacheDirectory: cacheDir});
  t.after(() => rCorrupt.close());
  const repaired = await rCorrupt.render(layers);
  assert.equal("error" in repaired, false);
  assert.equal(repaired.cached, false);
  assert.deepEqual(repaired.data, initial.data);

  const [recipeFile] = await readdir(join(cacheDir, "recipes"));
  await writeFile(join(cacheDir, "recipes", recipeFile), "corrupt-recipe");
  const repairedRecipe = await rCorrupt.render(layers);
  assert.equal("error" in repairedRecipe, false);
  assert.equal(repairedRecipe.cached, false);

  // Override directory root with mod .zip -> must invalidate and handle multiple cold .zip reads cleanly.
  const zipPath = join(tmp, "base_2.0.0.zip");
  await writeZip(zipPath, [
    ["base_2.0.0/graphics/box.png", makePng(32, 32, [40, 50, 240, 255])],
    ["base_2.0.0/graphics/box2.png", makePng(32, 32, [90, 180, 70, 255])],
  ]);
  const rZip = await createLayerRenderer({roots: {base: zipPath}, cacheDirectory: cacheDir});
  t.after(() => rZip.close());
  const fromZip1 = await rZip.render(layers);
  const fromZip2 = await rZip.render([{...layers[0], filename: "__base__/graphics/box2.png"}]);
  const fromZipWarm = await rZip.render(layers);
  assert.equal("error" in fromZip1, false);
  assert.equal("error" in fromZip2, false);
  assert.equal(fromZip1.cached, false);
  assert.equal(fromZip2.cached, false);
  assert.equal(fromZipWarm.cached, true);
  assert.deepEqual(pixelAt(fromZip1.data, 32, 16, 16), [40, 50, 240, 255]);
  assert.deepEqual(pixelAt(fromZip2.data, 32, 16, 16), [90, 180, 70, 255]);

  // Mutate loose file on disk -> immediate invalidation.
  await writeFile(texPath, makePng(32, 32, [220, 20, 180, 255]));
  const mutated = await r1.render(layers);
  assert.equal("error" in mutated, false);
  assert.equal(mutated.cached, false);
  assert.deepEqual(pixelAt(mutated.data, 32, 16, 16), [220, 20, 180, 255]);

  // Delete loose file -> fails cleanly with missing-texture.
  await unlink(texPath);
  const deleted = await r1.render(layers);
  assert.equal("error" in deleted && deleted.error, "missing-texture:__base__/graphics/box.png");
});

test("rejects empty transparent renders, invalid regions, corrupt PNGs, and writes zero cache files on failure", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "asset-lib-layer-fail-"));
  t.after(() => rm(tmp, {recursive: true, force: true}));
  const baseDir = join(tmp, "base"), cacheDir = join(tmp, "cache");
  await mkdir(join(baseDir, "graphics"), {recursive: true});
  await writeFile(join(baseDir, "graphics", "blank.png"), makePng(32, 32, [0, 0, 0, 0]));
  await writeFile(join(baseDir, "graphics", "corrupt.png"), Buffer.from("not-a-png"));

  const r = await createLayerRenderer({roots: {base: baseDir}, cacheDirectory: cacheDir});
  t.after(() => r.close());

  const blankLayer = [{path: "blank", filename: "__base__/graphics/blank.png", region: {left: 0, top: 0, width: 32, height: 32}, x: -16, y: -16, width: 32, height: 32}];
  const emptyFail = await r.render(blankLayer);
  assert.equal("error" in emptyFail && emptyFail.error, "empty-transparent-image");
  assert.equal((await readdir(join(cacheDir, "objects"))).length, 0);

  const badRegion = await r.render([{...blankLayer[0], region: {left: 20, top: 0, width: 32, height: 32}}]);
  assert.equal("error" in badRegion && badRegion.error, "invalid-region:__base__/graphics/blank.png");

  // Corrupt source PNG must throw rather than being silently swallowed as missing-texture.
  await assert.rejects(
    r.render([{...blankLayer[0], filename: "__base__/graphics/corrupt.png"}]),
    /Invalid texture header/,
  );

  const emptyOk = await r.render(blankLayer, {allowEmpty: true});
  assert.equal("error" in emptyOk, false);
  assert.equal(emptyOk.opaquePixels, 0);

  // Custom sources adapter without disk cache.
  const img = {width: 4, height: 4, async toRGBA() { return Buffer.alloc(64, 255); }};
  const rCustom = await createLayerRenderer({sources: {getTexture: async () => img}});
  t.after(() => rCustom.close());
  const custom = await rCustom.render([{path: "p", filename: "__base__/a.png", region: {left: 0, top: 0, width: 4, height: 4}, x: -2, y: -2, width: 4, height: 4}]);
  assert.equal("error" in custom, false);
  assert.equal(custom.opaquePixels, 16);
});

test("deduplicates getSourceDigest per render across layers sharing a sheet", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "asset-lib-layer-dedup-"));
  t.after(() => rm(tmp, {recursive: true, force: true}));
  const cacheDir = join(tmp, "cache");
  const digestCalls = new Map();
  const img = {width: 8, height: 8, async toRGBA() { return Buffer.alloc(8 * 8 * 4, 255); }};
  const r = await createLayerRenderer({
    sources: {getTexture: async () => img},
    cacheDirectory: cacheDir,
    getSourceDigest: async filename => {
      digestCalls.set(filename, (digestCalls.get(filename) ?? 0) + 1);
      return "a".repeat(64);
    },
  });
  t.after(() => r.close());

  const shared = "__base__/graphics/sheet.png";
  const layers = [
    {path: "a", filename: shared, region: {left: 0, top: 0, width: 4, height: 4}, x: -4, y: -4, width: 4, height: 4},
    {path: "b", filename: shared, region: {left: 4, top: 0, width: 4, height: 4}, x: 0, y: -4, width: 4, height: 4},
    {path: "c", filename: shared, region: {left: 0, top: 4, width: 4, height: 4}, x: -4, y: 0, width: 4, height: 4},
  ];
  const cold = await r.render(layers);
  assert.equal("error" in cold, false);
  assert.equal(cold.cached, false);
  assert.equal(digestCalls.get(shared), 1);

  const warm = await r.render(layers);
  assert.equal("error" in warm, false);
  assert.equal(warm.cached, true);
  assert.equal(digestCalls.get(shared), 2);
});

test("warm repeated renders hit cache on directory and .zip roots and invalidate on loose-file mutation or deletion", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "asset-lib-layer-warm-"));
  t.after(() => rm(tmp, {recursive: true, force: true}));
  const baseDir = join(tmp, "base"), cacheDir = join(tmp, "cache");
  await mkdir(join(baseDir, "graphics"), {recursive: true});
  const texPath = join(baseDir, "graphics", "tile.png");
  await writeFile(texPath, makePng(16, 16, [15, 160, 220, 255]));

  const layer = {path: "p", filename: "__base__/graphics/tile.png", region: {left: 0, top: 0, width: 16, height: 16}, x: -8, y: -8, width: 16, height: 16};
  const rDir = await createLayerRenderer({roots: {base: baseDir}, cacheDirectory: cacheDir});
  t.after(() => rDir.close());

  const c1 = await rDir.render([layer]);
  const c2 = await rDir.render([layer]);
  const c3 = await rDir.render([layer]);
  assert.equal("error" in c1 || "error" in c2 || "error" in c3, false);
  assert.deepEqual([c1.cached, c2.cached, c3.cached], [false, true, true]);
  assert.deepEqual(rDir.stats, {hits: 2, misses: 1, rendered: 1});

  // Mutate loose file on disk -> stat-validated digest cache must invalidate immediately.
  await writeFile(texPath, makePng(16, 16, [240, 30, 50, 255]));
  const mutated = await rDir.render([layer]);
  assert.equal("error" in mutated, false);
  assert.equal(mutated.cached, false);
  assert.deepEqual(pixelAt(mutated.data, 16, 8, 8), [240, 30, 50, 255]);

  // Delete loose file -> digest cache drops entry and render reports missing-texture.
  await unlink(texPath);
  const deleted = await rDir.render([layer]);
  assert.equal("error" in deleted && deleted.error, "missing-texture:__base__/graphics/tile.png");

  // Warm repeated + concurrent renders against a .zip root reuse memoized entry digests.
  const zipPath = join(tmp, "base_2.1.25.zip");
  await writeZip(zipPath, [["base_2.1.25/graphics/tile.png", makePng(16, 16, [70, 210, 90, 255])]]);
  const rZip = await createLayerRenderer({roots: {base: zipPath}, cacheDirectory: cacheDir});
  t.after(() => rZip.close());
  const z1 = await rZip.render([layer]);
  const [z2, z3] = await Promise.all([rZip.render([layer]), rZip.render([layer])]);
  assert.equal("error" in z1 || "error" in z2 || "error" in z3, false);
  assert.deepEqual([z1.cached, z2.cached, z3.cached], [false, true, true]);
  assert.deepEqual(pixelAt(z2.data, 16, 8, 8), [70, 210, 90, 255]);
});

test("validates maxDecodedBytes and evicts decoded textures using LRU order", async t => {
  const mkImg = () => ({width: 8, height: 8, async toRGBA() { return Buffer.alloc(8 * 8 * 4, 255); }});
  const dummySources = {getTexture: async () => mkImg()};

  for (const bad of [-1, 1.5, NaN, Infinity, "64"]) {
    await assert.rejects(
      createLayerRenderer({sources: dummySources, maxDecodedBytes: /** @type {any} */ (bad)}),
      RangeError,
    );
  }

  // maxDecodedBytes: 0 disables decoded texture caching.
  const zeroReads = [];
  const rZero = await createLayerRenderer({
    sources: {getTexture: async f => { zeroReads.push(f); return mkImg(); }},
    maxDecodedBytes: 0,
  });
  t.after(() => rZero.close());
  const makeLayer = f => ({path: f, filename: f, region: {left: 0, top: 0, width: 8, height: 8}, x: -4, y: -4, width: 8, height: 8});
  await rZero.render([makeLayer("__base__/a.png")]);
  await rZero.render([makeLayer("__base__/a.png")]);
  assert.deepEqual(zeroReads, ["__base__/a.png", "__base__/a.png"]);

  // Each 8x8 RGBA texture is 256 bytes; budget 512 holds 2 textures and evicts LRU.
  const lruReads = [];
  const rLru = await createLayerRenderer({
    sources: {getTexture: async f => { lruReads.push(f); return mkImg(); }},
    maxDecodedBytes: 512,
  });
  t.after(() => rLru.close());
  await rLru.render([makeLayer("__base__/a.png")]); // cache: [a]
  await rLru.render([makeLayer("__base__/b.png")]); // cache: [a, b]
  await rLru.render([makeLayer("__base__/a.png")]); // hit a -> LRU order: [b, a]
  await rLru.render([makeLayer("__base__/c.png")]); // evicts b -> cache: [a, c]
  await rLru.render([makeLayer("__base__/a.png")]); // hit a (would have missed under FIFO)
  await rLru.render([makeLayer("__base__/b.png")]); // miss b (was evicted)
  assert.deepEqual(lruReads, ["__base__/a.png", "__base__/b.png", "__base__/c.png", "__base__/b.png"]);

  // Concurrent loads of the same texture deduplicate in flight and keep cache accounting accurate.
  let concurrentLoads = 0;
  const rConcurrent = await createLayerRenderer({
    sources: {
      async getTexture() {
        concurrentLoads++;
        await new Promise(resolve => setTimeout(resolve, 10));
        return mkImg();
      },
    },
    maxDecodedBytes: 256,
  });
  t.after(() => rConcurrent.close());
  const [cr1, cr2] = await Promise.all([
    rConcurrent.render([makeLayer("__base__/shared.png")]),
    rConcurrent.render([makeLayer("__base__/shared.png")]),
  ]);
  assert.equal("error" in cr1 || "error" in cr2, false);
  assert.equal(concurrentLoads, 1);
});

test("roots and openSources produce byte-identical output on iCCP, 16-bit, and palette+tRNS PNGs", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "asset-lib-layer-parity-"));
  t.after(() => rm(tmp, {recursive: true, force: true}));
  const baseDir = join(tmp, "base");
  await mkdir(join(baseDir, "graphics"), {recursive: true});

  const deepPixels = new Uint16Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) {
    deepPixels.set([12000 + i * 2000, 40000 - i * 1000, 20000 + i * 500, 65535], i * 4);
  }
  const png16 = await sharp(Buffer.from(deepPixels.buffer), {raw: {width: 4, height: 4, channels: 4}})
    .toColourspace("rgb16").png().toBuffer();
  assert.equal(png16[24], 16);

  const pngIccp = await sharp(png16).toColourspace("srgb").withIccProfile("p3").png().toBuffer();
  assert.ok(pngIccp.includes("iCCP"));

  const paletteData = Buffer.from([
    215, 91, 31, 0,
    76, 125, 71, 14,
    13, 57, 23, 150,
    250, 215, 70, 255,
  ]);
  const pngTrns = await sharp(paletteData, {raw: {width: 2, height: 2, channels: 4}})
    .png({palette: true}).toBuffer();
  assert.equal(pngTrns[25], 3);
  assert.ok(pngTrns.includes("tRNS"));

  await writeFile(join(baseDir, "graphics", "iccp.png"), pngIccp);
  await writeFile(join(baseDir, "graphics", "deep16.png"), png16);
  await writeFile(join(baseDir, "graphics", "trns.png"), pngTrns);

  const roots = {base: baseDir};
  const sources = await AssetLibrary.openSources(roots);
  t.after(() => sources.close());
  const rRoots = await createLayerRenderer({roots});
  const rSources = await createLayerRenderer({sources});
  t.after(() => Promise.all([rRoots.close(), rSources.close()]));

  for (const [name, size] of [["iccp.png", 4], ["deep16.png", 4], ["trns.png", 2]]) {
    const layer = [{
      path: name,
      filename: `__base__/graphics/${name}`,
      region: {left: 0, top: 0, width: size, height: size},
      x: -size / 2,
      y: -size / 2,
      width: size,
      height: size,
    }];
    const fromRoots = await rRoots.render(layer);
    const fromSources = await rSources.render(layer);
    assert.equal("error" in fromRoots, false, name);
    assert.equal("error" in fromSources, false, name);
    assert.deepEqual(fromRoots.data, fromSources.data, `${name} pixel parity mismatch`);
  }
});
