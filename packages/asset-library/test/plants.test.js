import assert from "node:assert/strict";
import {hash} from "node:crypto";
import test from "node:test";
import {runInNewContext} from "node:vm";
import {plantPicture, renderPlant, treePicture, naturalPicture} from "@solarcloud7/clusterio-asset-library/natural";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";
import {age, plant, plantCell, plantGrid, plantPixels} from "../../../test/fixtures/plant.mjs";

test("growth uses the same spatial cell throughout a plant's life, including split leaf sheets", () => {
  for (const [frames, duration] of [[3, 36000], [1, 18000]]) {
    const p = plant(undefined, frames, 8);
    p.growth_ticks = duration;
    for (let v = 1; v <= 8; v++) for (let stage = 1; stage <= frames; stage++) {
      for (const left of [duration, duration / 2, 100, 50, 1, 0, -10]) {
        const selected = plantPicture(p, {...age(left, v), treeStageIndex: stage});
        assert.deepEqual(selected.gaps, []);
        assert.ok(selected.complete);
        assert.equal(selected.growth.growthTicks, duration);
        const {inputs} = selected;
        assert.equal(inputs.length, left > 0 ? 8 : 2);
        for (const input of inputs) {
          assert.equal(input.region.left, input.part === "mound" ? 0 : v - 1);
          assert.equal(input.scale, 0.5);
          assert.deepEqual(input.shift, input.part === "mound" ? [0, 0] : [0.25, -1]);
          assert.doesNotMatch(input.path, /shadow|reflection|normal/);
        }
        const leaf = inputs.find(s => s.part === "leaves");
        assert.equal(leaf.filename, stage === 1 ? "__paint__/plant.png" : "__paint__/stage-" + stage + ".png");
        assert.deepEqual(leaf.tint, [1, 1, 1, 1]);
      }
    }
  }
});

test("only the caller supplies observed plant state, never default to mature", async () => {
  const p = plant();
  assert.equal(plantPicture(undefined, age(0)).gaps[0].reason, "unsupported-type");
  for (const state of [{}, {...age(0), graphicsVariation: null}, age(undefined), age(NaN), age(1.5), age(101),
    {...age(1), x: 5}, {...age(1), treeColorIndex: 0}, {...age(1), treeGrayStageIndex: 16}]) {
    const result = plantPicture(p, state);
    assert.ok(!result.complete && result.gaps.length);
    if (state.ticksUntilGrown == null) {
      const drawn = await renderPlant(result, () => assert.fail("unobserved age must not read artwork"));
      assert.ok(!drawn.complete);
      assert.deepEqual(drawn.layers, []);
    }
  }
  assert.equal(treePicture(p, age(0)).complete, false);
  assert.equal(naturalPicture(p, age(0)).complete, false);
  assert.equal(machinePicture(p).gaps[0].reason, "unsupported-growth-stage");
});

test("a plant created with a script effect cannot silently turn into an empty or mature body", async () => {
  for (const pictures of [undefined, {filename: "__core__/blank.png", size: 1}]) {
    const selection = plantPicture({type: "plant", growth_ticks: 100, pictures,
      created_effect: {type: "direct", action_delivery: {source_effects: [{type: "script", effect_id: "attached"}]}}}, age(0));
    assert.ok(!selection.complete);
    assert.equal(selection.gaps[0].reason, "unverified-script-effect");
    const result = await renderPlant(selection, () => assert.fail("placeholder read"));
    assert.deepEqual(result.layers, []);
    assert.equal(result.complete, false);
  }
});

test("a juvenile reads each original once and paints only color parts, with a separate mound transform", async () => {
  const bytes = plantPixels(), before = bytes.slice();
  const picture = plantPicture(plant(), age(50));
  const calls = [];
  const rendered = await renderPlant(picture, {async getTexture(name) {
    calls.push(name);
    return {width: 1, height: 8, async toRGBA() { calls.push("decode"); return bytes; }};
  }});
  assert.deepEqual(calls, ["__paint__/plant.png", "decode"]);
  assert.ok(rendered.complete);
  assert.deepEqual(rendered.gaps, []);
  assert.deepEqual(rendered.layers.map(l => [l.part, l.width, l.height, l.shift, l.scale]), [
    ["mound", 1, 1, [0, 0], 0.5], ["trunk", 1, 1, [0.15, -0.6], 0.5], ["leaves", 1, 1, [0.15, -0.6], 0.5],
  ]);
  assert.deepEqual(rendered.layers.map(l => [...l.rgba]), [[49, 30, 7, 254], [80, 42, 18, 255], [0, 0, 0, 0]]);
  const other = await renderPlant(picture, async ({region: {top}}) => new Uint8ClampedArray(bytes.buffer, 4 * top, 4));
  assert.deepEqual(other, rendered);
  rendered.layers[0].rgba.fill(0);
  rendered.layers[0].shift[0] = 12;
  assert.deepEqual(picture.inputs[0].shift, [0, 0]);
  assert.deepEqual(bytes, before);
});

test("a cache in another JavaScript context can supply unsigned RGBA views without copying", async () => {
  const picture = plantPicture(plant(), age(50)), bytes = plantPixels();
  const read = sheet => ({region: {top}}) => sheet.subarray(top * 4, top * 4 + 4);
  const local = await renderPlant(picture, read(bytes));
  assert.ok(local.complete);
  const [raw, clamped, signed] = runInNewContext(
    "[new Uint8Array(buffer), new Uint8ClampedArray(buffer), new Int8Array(buffer)]", {buffer: bytes.buffer});
  for (const sheet of [raw, clamped]) {
    assert.deepEqual(await renderPlant(picture, read(sheet)), local);
  }
  const invalid = await renderPlant(picture, read(signed));
  assert.equal(invalid.complete, false);
  assert.equal(invalid.gaps[0].reason, "invalid-geometry");
});

test("the mound starts fading at the midpoint and keeps its premultiplied color through the last tick", async () => {
  const bytes = plantPixels();
  for (const [left, opacity] of [[100, 255], [51, 255], [50, 254], [40, 204], [37, 188], [30, 152], [10, 51], [1, 5]]) {
    const picture = plantPicture(plant(), age(left));
    const result = await renderPlant(picture, ({region: {top}}) => bytes.subarray(top * 4, top * 4 + 4));
    const soil = result.layers[0];
    assert.equal(soil.part, "mound");
    assert.equal(soil.rgba[3], opacity);
    assert.equal(Math.floor(soil.rgba[0] * opacity / 255), Math.round(48 * opacity / 255));
  }
});

test("mound fade uses the fraction remaining across both growth durations", async () => {
  const bytes = plantPixels();
  for (const growth_ticks of [18000, 36000]) {
    const prototype = {...plant(), growth_ticks};
    for (let step = 1; step <= 15; step++) {
      const picture = plantPicture(prototype, age(step * growth_ticks / 30));
      const {layers: [soil]} = await renderPlant(picture, ({region: {top}}) => bytes.subarray(top * 4, top * 4 + 4));
      const alpha = step * 17 - ([8, 9, 15].includes(step) ? 1 : 0);
      assert.equal(soil.rgba[3], alpha, `step ${step} of 15 at ${growth_ticks} ticks`);
    }
  }
});

test("soil opacity and the 16-bit reveal use the same clock with separate quantization", async () => {
  const p = {...plant(), growth_ticks: 36000};
  for (const [ticks, expected] of [[8468, 119], [8470, 120], [15456, 218], [15457, 219]]) {
    const picture = plantPicture(p, age(ticks));
    const [mound] = (await renderPlant(picture, () => Uint8Array.of(255, 255, 255, 255))).layers;
    assert.equal(mound.rgba[3], expected, "remaining ticks " + ticks);
  }
  for (const [ticks, red, expected] of [[1800, 12, 177], [360, 2, 200]]) {
    const picture = plantPicture(p, age(ticks));
    const {layers} = await renderPlant(picture, ({part}) =>
      Uint8Array.of(part.endsWith("_alpha") ? red : 255, 0, 0, 255));
    assert.deepEqual(layers.slice(1).map(l => l.rgba[3]), [expected, expected]);
  }
});

test("maturity and later use the same tinted, straight-alpha pixels even without growth assets", async () => {
  const p = plant(), bytes = plantPixels();
  delete p.growth_variations;
  delete p.growth_mounds;
  bytes[7] = 97;
  for (const t of [0, -1, -1_000_000]) {
    const picture = plantPicture(p, {...age(t), treeColorIndex: 2});
    const reads = [];
    const rendered = await renderPlant(picture, ({part, region: {top}}) => {
      reads.push(part);
      return bytes.subarray(4 * top, 4 * top + 4);
    });
    assert.ok(rendered.complete);
    assert.deepEqual(reads, ["trunk", "leaves"]);
    assert.deepEqual(rendered.layers.map(l => [...l.rgba]), [[80, 42, 18, 255], [0, 212, 0, 97]]);
  }
  assert.equal(plantPicture(p, age(1)).complete, false);
});

test("gray foliage mixes the premultiplied channels before tint and preserves its opacity", async () => {
  const p = plant(), bytes = plantPixels();
  p.colors = [[220, 255, 255]];
  bytes[7] = 97;
  const picture = plantPicture(p, {...age(0), treeGrayStageIndex: 7});
  assert.deepEqual(picture.inputs[1].tint, [229 / 255, 1, 228 / 255, 1]);
  const result = await renderPlant(picture, ({region: {top}}) => bytes.subarray(top * 4, top * 4 + 4));
  assert.deepEqual([...result.layers[0].rgba], [80, 42, 18, 255]);
  assert.deepEqual([...result.layers[1].rgba], [148, 166, 64, 97]);
});

test("juvenile and mature foliage desaturate even with a white palette entry", async () => {
  for (const left of [50, 0]) {
    for (const [gray, expected] of [[0, [200, 120, 40]], [1, [193, 118, 43]], [7, [149, 106, 63]], [15, [90, 90, 90]]]) {
      const state = {...age(left), treeGrayStageIndex: gray};
      const picture = plantPicture(plant(), state);
      state.treeGrayStageIndex = 0;
      const result = await renderPlant(picture, ({part}) =>
        part.endsWith("_alpha") ? Uint8Array.of(255, 0, 0, 0) : Uint8Array.of(200, 120, 40, 255));
      assert.ok(result.complete);
      assert.deepEqual([...result.layers.at(-1).rgba], [...expected, 255]);
      assert.deepEqual([...result.layers.at(-2).rgba], [200, 120, 40, 255]);
    }
  }
});

test("the last gray stage reaches the same tint from both sides of red", async () => {
  const p = plant();
  p.colors = [[233, 224, 218], [233, 218, 224]];
  for (const left of [50, 0]) {
    for (const color of [1, 2]) {
      const picture = plantPicture(p, {...age(left), treeColorIndex: color, treeGrayStageIndex: 15});
      const leaf = picture.inputs.find(i => i.part === "leaves");
      assert.deepEqual(leaf.tint.map(c => c * 255), [233, 231, 225, 255]);
      const result = await renderPlant(picture, ({part}) =>
        part.endsWith("_alpha") ? Uint8Array.of(255, 0, 0, 0) : Uint8Array.of(200, 120, 40, 255));
      assert.ok(result.complete);
      assert.deepEqual([...result.layers.at(-1).rgba], [82, 82, 79, 255]);
    }
  }
});

test("a gray leaf rounds half bytes after converting both its stage and its palette", async () => {
  const p = plant();
  p.colors.push([220, 255, 255]);
  for (const [rgb, gray, color, channel, value] of [
    [[118, 0, 32], 1, 1, 1, 2],
    [[18, 0, 32], 3, 1, 1, 2],
    [[124, 151, 119], 7, 1, 1, 126],
    [[145, 169, 116], 7, 3, 0, 115],
  ]) {
    const picture = plantPicture(p, {...age(0), treeGrayStageIndex: gray, treeColorIndex: color});
    const result = await renderPlant(picture, () => Uint8Array.of(...rgb, 255));
    assert.equal(result.layers[1].rgba[channel], value);
  }
});

test("a missing source or malformed crop never makes growth ready or supplies a mature substitute", async () => {
  const picture = plantPicture(plant(), age(50));
  const bytes = plantPixels();
  for (const input of picture.inputs) {
    const result = await renderPlant(picture, other => other === input ? undefined :
      bytes.subarray(4 * other.region.top, 4 * other.region.top + 4));
    assert.equal(result.complete, false);
    assert.deepEqual(result.gaps, [{part: input.part, field: input.path, reason: "missing-file"}]);
    const parts = result.layers.map(l => l.part);
    if (["growth_warp", "trunk_warp", "trunk"].includes(input.part)) assert.deepEqual(parts, ["mound"]);
    if (input.part.startsWith("harvest")) assert.ok(!parts.includes("leaves"));
    if (input.part === "trunk_alpha") assert.ok(!parts.includes("trunk"));
  }
  for (const reader of [() => new Uint8Array(3), () => new Float32Array(4), () => new Uint16Array(2),
    () => new DataView(new ArrayBuffer(4)),
    {getTexture: () => ({width: 1, height: 1, toRGBA: () => new Uint8Array(4)})}]) {
    const result = await renderPlant(picture, reader);
    assert.ok(!result.complete && result.gaps.some(g => g.reason === "invalid-geometry"));
  }
  const missing = await renderPlant(picture, {getTexture: () => undefined});
  assert.equal(missing.layers.length, 0);
  assert.equal(missing.gaps.length, picture.inputs.length);
});

test("incomplete observations and unverified effects remain explicit through rendering", async () => {
  const p = plant();
  for (const [change, reason] of [
    [p => { p.variations = []; }, "unsupported-layout"],
    [p => { p.pictures = []; }, "unsupported-layout"],
    [p => { p.variations[0] = null; }, "missing-part"],
    [p => { p.growth_ticks = 0; }, "invalid-growth"],
    [p => { delete p.variations[0].shadow; }, "unsupported-layout"],
    [p => { p.variations[0].trunk.line_length = 2; }, "unsupported-layout"],
    [p => { delete p.variations[0].trunk; }, "missing-part"],
    [p => { p.growth_variations[0].trunk_alpha.shift = [1, 1]; }, "invalid-geometry"],
    [p => { p.growth_variations[0].progress_exponent = 0; }, "invalid-growth"],
    [p => { p.growth_variations[0].progress_exponent = 2; }, "unsupported-growth"],
    [p => { p.variations[0].leaves.flags = ["shadow"]; }, "unsupported-effect"],
    [p => { p.variations[0].trunk.flags = ["no-crop"]; }, "unsupported-effect"],
    [p => { p.growth_variations[0].harvest_warp.flags = ["linear-minification"]; }, "unsupported-effect"],
    [p => { p.variations[0].leaves.mipmap_count = 1; }, "unsupported-effect"],
    [p => { p.variations[0].leaves.filenames = []; }, "missing-part"],
    [p => { p.variations[0].overlay = {}; }, "unsupported-effect"],
    [p => { p.stateless_visualisation = [{}]; }, "unsupported-effect"],
    [p => { p.growth_mounds.push({...p.growth_mounds[0], x: 4}); }, "unsupported-layout"],
  ]) {
    const bad = structuredClone(p);
    change(bad);
    const selection = plantPicture(bad, age(75));
    assert.equal(selection.gaps[0].reason, reason);
    const drawn = await renderPlant(selection, () => Uint8Array.of(64, 64, 64, 255));
    assert.ok(!drawn.complete);
    assert.deepEqual(drawn.gaps, selection.gaps);
  }
  for (const field of ["treeColorIndex", "treeStageIndex", "treeGrayStageIndex"]) {
    const result = plantPicture(p, {...age(50), [field]: null});
    assert.ok(!result.complete && result.gaps.some(g => g.field === field));
    assert.ok(result.inputs.some(i => i.part === "trunk"));
    assert.ok(!result.inputs.some(i => i.part === "leaves"));
  }
});

test("the leafless stage has no harvest or palette dependency", async () => {
  const p = plant(undefined, 3);
  delete p.colors;
  delete p.growth_variations[0].harvest_warp;
  const result = plantPicture(p, {...age(50), treeStageIndex: 4, treeColorIndex: null, treeGrayStageIndex: null});
  assert.ok(result.complete);
  assert.deepEqual(result.inputs.map(i => i.part), ["mound", "trunk", "growth_warp", "trunk_warp", "trunk_alpha"]);
  assert.ok(result.excluded.some(e => e.reason === "leafless"));
  const drawn = await renderPlant(result, () => Uint8Array.of(200, 200, 200, 255));
  assert.ok(drawn.complete);
  assert.deepEqual(drawn.layers.map(l => l.part), ["mound", "trunk"]);
});

test("losing the signed growth deadline during serialization never selects a mature fallback", async () => {
  const picture = plantPicture(plant(), age(50));
  for (const growth of [null, {...picture.growth, ticksUntilGrown: null},
    {...picture.growth, growthTicks: 0}, {...picture.growth, progressExponent: 2}]) {
    const result = await renderPlant({...picture, growth}, () => assert.fail("invalid growth read"));
    assert.deepEqual(result, {complete: false, layers: [],
      gaps: [{part: "plant", field: "growth", reason: "invalid-growth"}]});
  }
});

test("a blank sprite or a truncated list of inputs cannot produce a ready picture", async () => {
  for (const t of [50, 0]) {
    const picture = plantPicture(plant(), age(t));
    const blank = await renderPlant(picture, () => new Uint8Array(4));
    assert.equal(blank.complete, false);
    assert.equal(blank.gaps[0].reason, "empty-artwork");
    for (const part of t ? ["mound", "trunk", "leaves"] : ["trunk", "leaves"]) {
      const missing = await renderPlant(picture, input => Uint8Array.of(110, 40, 70, input.part === part ? 0 : 255));
      assert.equal(missing.complete, false, "a visible companion layer cannot make a blank " + part + " ready");
      assert.ok(missing.gaps.some(g => g.part === part && g.reason === "empty-artwork"));
    }
    for (const removed of picture.inputs) {
      const inputs = picture.inputs.filter(input => input !== removed);
      const broken = await renderPlant({...picture, inputs}, () => Uint8Array.of(240, 100, 90, 255));
      assert.equal(broken.complete, false, removed.part);
      assert.ok(broken.gaps.some(g => g.part === removed.part));
    }
  }
});

test("a stale recipe cannot silently substitute a different growth tick or a leafless stage", async () => {
  const picture = plantPicture(plant(), age(0));
  const read = () => assert.fail("a contradictory picture should not read textures");
  for (const [state, reason] of [[undefined, "missing-growth-time"], [age(1), "invalid-growth-time"],
    [age(undefined), "missing-growth-time"], [{...age(0), treeStageIndex: null}, "missing-tree-stage"],
    [{...age(0), treeStageIndex: 2}, "invalid-tree-stage"]]) {
    const result = await renderPlant({...picture, state}, read);
    assert.equal(result.complete, false);
    assert.equal(result.gaps[0].reason, reason);
    assert.deepEqual(result.layers, []);
  }
  const blank = plant();
  delete blank.variations[0].trunk;
  const selected = plantPicture(blank, {...age(0), treeStageIndex: null});
  assert.equal(selected.inputs.length, 0);
  assert.deepEqual(await renderPlant(selected, read), {complete: false, layers: [], gaps: selected.gaps});
});

test("a stored plant needs its selected spatial variation and an observed leaf color", async () => {
  const p = plant(undefined, 1, 2);
  const read = () => assert.fail("a stale selection must not read textures");
  for (const ticks of [0, 50]) {
    const picture = plantPicture(p, age(ticks, 2));
    for (const [change, reason] of [
      [{graphicsVariation: null}, "missing-graphics-variation"],
      [{graphicsVariation: 1}, "invalid-graphics-variation"],
      [{treeColorIndex: undefined}, "missing-tree-color"],
      [{treeColorIndex: 0}, "invalid-tree-color"],
    ]) {
      const result = await renderPlant({...picture, state: {...picture.state, ...change}}, read);
      assert.equal(result.complete, false);
      assert.equal(result.gaps[0].reason, reason);
      assert.deepEqual(result.layers, []);
    }
    const mixed = structuredClone(picture);
    mixed.inputs.at(-1).path = plantPicture(p, age(ticks, 1)).inputs.at(-1).path;
    assert.equal((await renderPlant(mixed, read)).gaps[0].reason, "invalid-graphics-variation");
  }
});

test("losing the gray stage cannot turn a leaf tint into a complete rendering", async () => {
  const picture = plantPicture(plant(), age(0));
  for (const gray of [undefined, null, -1, 16, 0.5]) {
    const state = {...picture.state, treeGrayStageIndex: gray};
    const result = await renderPlant({...picture, state}, () => assert.fail("unexpected source read"));
    assert.deepEqual(result, {complete: false, layers: [], gaps: [{
      part: "leaves", field: "treeGrayStageIndex", reason: gray == null ? "missing-gray-stage" : "invalid-gray-stage",
    }]});
  }
});

test("a juvenile recipe with a mature deadline or reordered inputs cannot draw an adult substitute", async () => {
  const picture = plantPicture(plant(), age(50));
  for (const bad of [{...picture, growth: {...picture.growth, ticksUntilGrown: 0}},
    {...picture, inputs: [...picture.inputs].reverse()}]) {
    const result = await renderPlant(bad, () => assert.fail("inconsistent recipe read"));
    assert.deepEqual(result, {complete: false, layers: [],
      gaps: [{part: "plant", field: "inputs", reason: "unsupported-layout"}]});
  }
});

function gradientPlant(size = 10, shift = [0, 0]) {
  const p = plant();
  for (const sprite of [p.variations[0].trunk, p.variations[0].leaves, ...Object.values(p.growth_variations[0])]) {
    if (typeof sprite === "object") Object.assign(sprite, {size: Array.isArray(size) ? size : [size, size], shift});
  }
  return p;
}

test("trunk and leaves warp in their own visible four-pixel blocks, including transparent padding", async () => {
  const picture = plantPicture(gradientPlant(100), age(50));
  const drawn = await renderPlant(picture, ({part, region: {width, height}}) => {
    if (part === "growth_warp") return plantCell(width, height, () => [128, 0, 0]);
    if (part === "trunk_warp") return plantCell(width, height, () => [255, 255, 0]);
    if (part === "harvest_warp") return plantCell(width, height, () => [128, 128, 0]);
    if (part === "trunk" || part === "leaves") {
      const start = part === "trunk" ? 20 : 21;
      return plantCell(width, height, (x, y) =>
        [x, y, 0, x >= start && x < start + 48 && y >= start && y < start + 56 ? 255 : 0]);
    }
    return new Uint8Array(width * height * 4).fill(255);
  });
  const [, trunk, leaves] = drawn.layers;
  const i = (30 * 60 + 17) * 4;
  assert.deepEqual([...trunk.rgba.slice(i, i + 4)], [37, 41, 0, 255]);
  assert.deepEqual([...leaves.rgba.slice(i, i + 4)], [38, 40, 0, 255]);
  assert.equal(trunk.rgba[i - 6 * 4 + 3], 0, "a warp cannot paint outside the trimmed quad");
});

test("hidden stem geometry still determines where foliage reads the trunk warp", async () => {
  const picture = plantPicture(gradientPlant(100), age(50));
  async function sample(left) {
    const result = await renderPlant(picture, ({part, region: {width, height}}) => {
      if (part === "trunk") return plantCell(width, height, x => [1, 2, 3, x >= left && x < left + 32 ? 255 : 0]);
      if (part === "growth_warp") return plantCell(width, height, () => [128, 0, 0]);
      if (part === "trunk_warp") return plantCell(width, height, x => [x < 50 ? 0 : 255, 128, 0]);
      if (part === "harvest_warp") return plantCell(width, height, () => [127, 128, 0]);
      // Solid halves separate stem geometry from the leaf filter's choice of mip.
      if (part === "leaves") return plantCell(width, height, x => [x < 50 ? 32 : 192, 0, 0]);
      return plantCell(width, height, () => [part === "trunk_alpha" ? 0 : 255, 0, 0]);
    });
    const [, trunk, leaves] = result.layers;
    assert.ok(trunk.rgba.every(value => !value));
    return leaves.rgba[(30 * 60 + 30) * 4];
  }
  assert.equal(await sample(8), 32);
  assert.equal(await sample(60), 192);
});

test("trunk and leaf visibility sample the red threshold independently of the other map channels", async () => {
  const picture = plantPicture(plant(), age(50));
  for (const [r, expected] of [[124, 0], [125, 5], [126, 105], [127, 205], [128, 255]]) {
    const result = await renderPlant(picture, ({part}) => {
      if (part.endsWith("_alpha")) return Uint8Array.of(r, 255 - r, 255, 0);
      if (part.endsWith("_warp")) return Uint8Array.of(127, 128, 0, 0);
      return Uint8Array.of(128, 0, 0, 255);
    });
    assert.ok(result.complete);
    assert.deepEqual(result.layers.slice(1).map(l => l.rgba[3]), [expected, expected]);
  }
});

test("the source cutoff precedes an absolute alpha loss on both juvenile color parts", async () => {
  const p = plant();
  for (const [alpha, mask, shown] of [
    [25, 255, 0], [26, 255, 26], [121, 26, 121], [255, 23, 2],
    [106, 24, 0], [164, 24, 11], [200, 24, 47], [255, 24, 102], [164, 25, 111],
  ]) {
    const read = ({part}) => part.endsWith("_alpha") ?
      Uint8Array.of(mask, 0, 0, 255) : Uint8Array.of(255, 255, 255, alpha);
    const juvenile = await renderPlant(plantPicture(p, age(10)), read);
    const mature = await renderPlant(plantPicture(p, age(0)), read);
    assert.deepEqual(juvenile.layers.slice(1).map(l => l.rgba[3]), [shown, shown]);
    assert.deepEqual(mature.layers.map(l => l.rgba[3]), [alpha, alpha]);
  }
});

test("elapsed growth is unpacked before rounding a partially revealed color", async () => {
  const picture = plantPicture(plant(), age(10));
  // Both premultiplied values land just below a half-byte. Rounding
  // the remaining time directly would round both channels up.
  for (const [red, alpha, visible, front] of [[51, 66, 13, 2], [79, 252, 199, 61]]) {
    const {layers} = await renderPlant(picture, ({part}) => part.endsWith("_alpha") ?
      Uint8Array.of(25, 0, 0, 255) : Uint8Array.of(red, 0, 0, alpha));
    for (const {rgba} of layers.slice(1)) {
      assert.equal(rgba[3], visible);
      assert.equal(Math.floor(rgba[0] * visible / 255), front);
    }
  }
});

test("minification averages two or four source texels per axis and never colors pixels from transparent RGB", async () => {
  const p = gradientPlant(80);
  const read = ({part, region: {width, height}}) => {
    if (part === "growth_warp") return plantCell(width, height, () => [128, 0, 0]);
    if (part.endsWith("_warp")) return plantCell(width, height, () => [127, 128, 0]);
    if (part === "trunk") return plantCell(width, height, x => [(x & 1) * 255, (x >> 1 & 1) * 255, (x >> 2 & 1) * 255]);
    if (part === "leaves") return plantCell(width, height, x => x % 2 ? [22, 99, 32, 255] : [255, 0, 255, 0]);
    return new Uint8Array(width * height * 4).fill(255);
  };
  for (const [left, averaged] of [[50, 0], [59, 0], [60, 1], [80, 1], [85, 2], [100, 2]]) {
    const [, stem, leaves] = (await renderPlant(plantPicture(p, age(left)), read)).layers;
    const i = (Math.floor(stem.height / 2) * stem.width + Math.floor(stem.width / 2)) * 4;
    for (let c = 0; c < 3; c++) {
      if (c < averaged) assert.equal(stem.rgba[i + c], 128);
      else assert.ok([0, 255].includes(stem.rgba[i + c]));
    }
    if (averaged) {
      assert.equal(leaves.rgba[i + 3], 128);
      assert.equal(Math.floor(leaves.rgba[i] * 128 / 255), 11);
      assert.equal(Math.floor(leaves.rgba[i + 2] * 128 / 255), 16);
    }
  }
});

test("the mip filter accumulates in source order before rounding a half-byte", async () => {
  const p = plantPicture(gradientPlant(40), {...age(65), treeStageIndex: 2});
  const result = await renderPlant(p, ({part, region: {width, height}}) => {
    if (part === "trunk") return plantCell(width, height, (x, y) => [170 + x % 2, 170 + y % 2, 133 - y % 2]);
    if (part === "growth_warp") return plantCell(width, height, () => [128, 0, 0]);
    if (part === "trunk_warp") return plantCell(width, height, () => [127, 128, 0]);
    return new Uint8Array(width * height * 4).fill(255);
  });
  const stem = result.layers[1], center = 4 * (9 * stem.width + 9);
  assert.deepEqual([...stem.rgba.subarray(center, center + 4)], [171, 170, 132, 255]);
});

test("a warp uses independent four-pixel blocks at native and reduced resolution", async () => {
  const p = gradientPlant([640, 560]);
  // Each row of blocks spans one more red value. Two corners fix the
  // endpoints and the remaining samples exercise the interior weights.
  const warp = plantCell(640, 560, (x, y) => {
    const range = (y >> 2) + 1, min = (255 - range) >> 1, block = x >> 2;
    let value = min + (37 * block + 13 * (block >> 3)) % (range + 1);
    if (y % 4 === 0 && x % 4 === 0) value = min;
    if (y % 4 === 0 && x % 4 === 3) value = min + range;
    return [value, 128, 0];
  });
  const paired = warp.slice();
  for (let i = 0; i < paired.length; i += 4) paired[i + 1] = 255 - paired[i];
  const read = map => ({part, region: {width, height}}) => {
    if (part === "trunk") return plantCell(width, height);
    if (part === "trunk_warp") return map;
    if (part === "growth_warp") return plantCell(width, height, () => [128, 0, 0]);
    return new Uint8Array(width * height * 4).fill(255);
  };
  // The opaque color ramp encodes source X and Y, with the high bits
  // in blue. Cover thresholds, a carry, the padded edges and all three levels.
  for (const [ticks, map, points] of [
    [50, warp, [[85, 62, 134, 103, 32], [181, 129, 49, 215, 96], [166, 153, 41, 255, 96],
      [71, 202, 155, 81, 48], [157, 258, 218, 174, 48], [300, 326, 47, 31, 192]]],
    [70, warp, [[85, 62, 234, 154, 32], [100, 119, 50, 41, 112], [162, 183, 162, 202, 112],
      [244, 199, 127, 241, 176], [71, 202, 126, 250, 48],
      [255, 197, 58, 238, 176], [59, 223, 45, 45, 64]]],
    [90, paired, [[32, 8, 178, 54, 32], [106, 20, 65, 138, 160], [45, 44, 242, 234, 32],
      [105, 46, 85, 33, 176], [36, 56, 65, 178, 32]]],
  ]) {
    const before = map.slice();
    const picture = plantPicture(p, {...age(ticks), treeStageIndex: 2});
    const [, stem] = (await renderPlant(picture, read(map))).layers;
    for (const [x, y, r, g, b] of points) {
      const i = 4 * (stem.width * y + x);
      assert.deepEqual([...stem.rgba.subarray(i, i + 4)], [r, g, b, 255], [ticks, x, y].join(","));
    }
    assert.deepEqual(map, before, "rendering must not re-encode cached input pixels in place");
  }
});

test("the sampling footprint changes just above half and quarter size", async () => {
  const p = gradientPlant([640, 560]);
  p.growth_ticks = 100000;
  const read = ({part, region: {width, height}}) => {
    if (part === "trunk") return plantCell(width, height, x => [255 * (x & 1), 255 * (x >> 1 & 1), 0]);
    if (part === "growth_warp") return plantCell(width, height, () => [128, 0, 0]);
    if (part === "trunk_warp") return plantCell(width, height, () => [127, 128, 0]);
    return new Uint8Array(width * height * 4).fill(255);
  };
  for (const [ticks, channel, reduced] of [[59610, 0, true], [59600, 0, false], [84805, 1, true], [84800, 1, false]]) {
    const picture = plantPicture(p, {...age(ticks), treeStageIndex: 2});
    const [, stem] = (await renderPlant(picture, read)).layers;
    const center = ((stem.height >> 1) * stem.width + (stem.width >> 1)) * 4;
    assert.equal(stem.rgba[center + channel] === 128, reduced, "remaining ticks " + ticks);
  }
});

test("leaves snap their color footprint to texels while their reveal map uses continuous coordinates", async () => {
  const picture = plantPicture(gradientPlant([640, 560]), age(37));
  const stripes = plantCell(640, 560, x => [(x & 1) * 255, (x >> 1 & 1) * 255, (x >> 2 & 1) * 255]);
  function draw(stripedParts) {
    return renderPlant(picture, ({part, region: {width, height}}) => {
      if (part === "growth_warp") return plantCell(width, height, () => [128, 0, 0]);
      if (part.endsWith("_warp")) return plantCell(width, height, () => [127, 128, 0]);
      if (stripedParts.includes(part)) return stripes;
      return new Uint8Array(width * height * 4).fill(255);
    });
  }
  const [, stem, leaves] = (await draw(["trunk", "leaves"])).layers;
  const reds = (layer, y) => [72, 74, 76, 80, 84, 92, 96, 98].map(x => layer.rgba[4 * (y * layer.width + x)]);
  assert.deepEqual(reds(leaves, 204), [0, 255, 128, 255, 128, 128, 255, 0]);
  assert.deepEqual(reds(leaves, 184), Array(8).fill(128));
  assert.ok(reds(stem, 184).every(r => r === 0 || r === 255));
  const revealed = (await draw(["harvest_alpha"])).layers[2];
  for (const row of [184, 204]) assert.deepEqual(reds(revealed, row), [0, 255, 255, 255, 0, 255, 255, 0]);
});

async function rampStem(ticks, bend, red, green) {
  const p = gradientPlant([640, 560]);
  const picture = plantPicture(p, {...age(ticks), treeStageIndex: 2});
  const result = await renderPlant(picture, ({part, region: {width, height}}) => {
    if (part === "trunk") return plantCell(width, height);
    if (part === "growth_warp") return plantCell(width, height, () => [128, bend, 0]);
    if (part === "trunk_warp") return plantCell(width, height, () => [red, green, 0]);
    return new Uint8Array(width * height * 4).fill(255);
  });
  assert.ok(result.complete);
  return result.layers[1];
}

test("the initial green bend preserves the outer texel on a saturated axis during minification", async () => {
  const stem = await rampStem(70, 32, 127, 128);
  assert.deepEqual([stem.width, stem.height], [256, 224]);
  // Native samples of a coordinate ramp. Red encodes the column, green
  // the row and blue distinguishes the 256-texel bands of the source.
  for (const [x, y, r, g, b] of [
    [70, 90, 166, 69, 32], [85, 115, 230, 174, 32], [125, 100, 142, 110, 96], [163, 161, 50, 114, 176],
    [0, 100, 2, 110, 32], [220, 100, 127, 110, 160], [80, 217, 206, 47, 64], [220, 217, 127, 47, 192],
  ]) {
    const i = 4 * (y * stem.width + x);
    assert.deepEqual([...stem.rgba.subarray(i, i + 4)], [r, g, b, 255], [x, y].join(","));
  }
});

test("midpoint and late stems reproduce every coordinate of opposite constant translations", async () => {
  // The observed source indices advance five texels every three output
  // pixels at midpoint, then five every four at 70 percent grown.
  for (const [ticks, bend, value, w, h, columns, rows] of [
    [50, 32, 0, 384, 336, [-109, -107, -106], [96, 98, 99]],
    [30, 0, 255, 512, 448, [30, 31, 32, 34], [-26, -25, -23, -22]],
  ]) {
    const stem = await rampStem(ticks, bend, value, value);
    assert.deepEqual([stem.width, stem.height], [w, h]);
    function sample(position, pattern, last) {
      const index = 5 * Math.floor(position / pattern.length) + pattern[position % pattern.length];
      return Math.max(0, Math.min(index, last));
    }
    const expected = plantCell(w, h, (x, y) => {
      const u = sample(x, columns, 639), v = sample(y, rows, 559);
      return [u % 256, v % 256, 32 + (u >> 8) * 64 + (v >> 8) * 16];
    });
    assert.equal(stem.rgba.findIndex((byte, i) => byte !== expected[i]), -1, "first differing RGBA byte at " + ticks);
  }
});

test("fractional growth rounds the two edges independently and retains the continuous sampling step", async () => {
  const stem = await rampStem(37, 0, 255, 255);
  assert.deepEqual([stem.width, stem.height], [468, 408]);
  assert.deepEqual(stem.shift, [0, 0]);
  assert.equal(stem.rgba[0], 51);
  assert.equal(stem.rgba[4], 52);
  assert.equal(stem.rgba.at(-1), 255);
});

test("a centered odd-width growth cell includes each pixel center exactly once", async () => {
  const p = gradientPlant(10);
  for (const ticks of [80, 60, 40, 20]) {
    const picture = plantPicture(p, {...age(ticks), treeStageIndex: 2});
    const drawn = await renderPlant(picture, ({region: r}) => new Uint8Array(4 * r.width * r.height).fill(255));
    const [, stem] = drawn.layers;
    assert.equal(stem.width, 11 - ticks / 10);
    assert.equal(stem.height, stem.width);
    assert.ok(stem.rgba.every(byte => byte === 255), "an edge of the opaque source became transparent");
  }
});

test("growth changes the color footprint and anchor together, with the mound fixed on the ground", async () => {
  for (const [ticks, extent] of [[100, 1], [80, 3], [50, 6], [10, 10], [1, 10], [0, 10]]) {
    const picture = plantPicture(gradientPlant(10, [0.25, -1]), age(ticks));
    const drawn = await renderPlant(picture, ({region: r}) => new Uint8Array(r.width * r.height * 4).fill(255));
    assert.equal(drawn.complete, true);
    for (const layer of drawn.layers) {
      assert.equal(layer.width, layer.part === "mound" ? 1 : extent);
      assert.equal(layer.height, layer.width);
      assert.equal(layer.scale, 0.5);
      if (layer.part === "mound") assert.deepEqual(layer.shift, [0, 0]);
      else {
        assert.ok(Math.abs(layer.shift[0] - extent / 40) < 1e-6);
        assert.ok(Math.abs(layer.shift[1] + extent / 10) < 1e-6);
      }
    }
    assert.ok(picture.inputs.every(i => i.part === "mound" || i.region.width === 10));
  }
});

test("growth and trunk warps move the stem and leaves together, harvest moves only the leaves", async () => {
  const picture = plantPicture(gradientPlant(), age(50));
  assert.ok(picture.complete);
  async function draw(warp) {
    const result = await renderPlant(picture, ({part, region: {width, height}}) => {
      if (part.endsWith("_warp")) {
        return plantCell(width, height, () => [part === warp ? 255 : 128, part === "growth_warp" ? 0 : 128, 0]);
      }
      if (part.endsWith("_alpha")) return plantCell(width, height, () => [255, 255, 255]);
      return plantCell(width, height, (x, y) => [x * 24, y < 5 ? 32 : 128, 0]);
    });
    assert.ok(result.complete);
    const [, stem, leaves] = result.layers;
    for (const layer of [stem, leaves]) {
      if (warp && (warp !== "harvest_warp" || layer === leaves)) {
        assert.equal(layer.rgba[4 * (layer.width - 1)], 216, "a warp at the edge stays on the last column");
      }
      assert.equal(layer.rgba.at(-3), 128, "sampling does not cross a row boundary");
    }
    return [stem.rgba[0], leaves.rgba[0]];
  }
  const neutral = await draw();
  assert.ok(neutral.every(red => red < 12));
  for (const map of ["growth_warp", "trunk_warp"]) {
    const [stem, leaf] = await draw(map);
    assert.ok(stem > 40 && leaf > 40);
  }
  const [stem, leaf] = await draw("harvest_warp");
  assert.equal(stem, neutral[0]);
  assert.ok(leaf > 40);
});

test("plant grid observations match the browser golden SHA-256 digest", async () => {
  const {prototype, width, height, data} = plantGrid("__paint__/grid.png");
  const observations = [100, 76, 50, 37, 1, 0].map(t => ({...age(t, 2), treeColorIndex: 2, treeGrayStageIndex: 7}));
  observations.push({...age(37, 2), treeColorIndex: 3, treeGrayStageIndex: 15});
  const sources = {getTexture: () => ({width, height, toRGBA: () => data})};
  const flat = [];
  for (const state of observations) {
    const actual = await renderPlant(plantPicture(prototype, state), sources);
    assert.ok(actual.complete);
    assert.deepEqual(actual.gaps, []);
    for (const l of actual.layers) flat.push(l.width, l.height, ...l.rgba);
  }
  assert.equal(hash("sha256", Buffer.from(flat)), "180ee62b32b085e1279fdc37e706bc82fdc6c5889f72eb41b97332d3e9791956");
});
