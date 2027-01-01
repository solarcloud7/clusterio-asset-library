import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {
  deckLayers, deckPictures, elevatedRuleVersion, fenceSections, rampFenceEnd, sampleRailSupport, selectDeck,
  selectTransition, transitionDirection, transitionLayers, transitionPictures,
} from "@solarcloud7/clusterio-asset-library/rails/elevated";

const straight = "elevated-straight-rail";
const clear = () => false;
const both = [true, true];
const first = (front, back) => ({mode: "first-draw", earlier: [front, back]});
const curveA = "elevated-curved-rail-a", curveB = "elevated-curved-rail-b";
const nearby = (...tracks) => (...query) => tracks.some(track => track.every((v, i) => v === query[i]));

test("first draw uses earlier connections and the full neighbourhood independently", () => {
  const line = first(true, false);
  assert.deepEqual(fenceSections(straight, 0, [false, true], clear, first(false, false)), [[], []]);
  assert.deepEqual(fenceSections(straight, 0, both, clear, line), [["end"], ["end"]]);
  assert.deepEqual(fenceSections(straight, 0, both, clear), [["body"], ["body"]]);
  assert.deepEqual(fenceSections(straight, 0, both, clear, {mode: "settled"}), [["body"], ["body"]]);
  for (const type of [curveA, "elevated-half-diagonal-rail"]) {
    assert.deepEqual(fenceSections(type, 2, both, clear, first(false, true)),
      [["end", "body"], ["end", "body"]]);
  }
  assert.deepEqual(fenceSections(curveA, 6, both, nearby([curveA, 0, 0, 4]), line), [[], ["body", "end"]]);
  assert.deepEqual(fenceSections(straight, 4, both, nearby([straight, 0, 2, 4]), first(false, true)), [["end"], []]);
  assert.deepEqual(fenceSections(curveB, 0, [true, false], nearby([straight, 2, 2, 0]), first(false, false)),
    [["end", "short"], ["end", "end"]]);
});

test("first draw keeps crossing clearance and turnout geometry on extended tracks", () => {
  for (const d of [0, 4]) for (const distance of [-2, 0, 2]) {
    const has = nearby([straight, d ? distance : 0, d ? 0 : distance, 4 - d]);
    const drawn = first(d === 0, d === 4);
    assert.deepEqual(fenceSections(straight, d, both, has, drawn),
      distance > 0 ? [["short"], ["short"]] : [[], []]);
    const cap = distance > 0 ? "short" : "shortOpposite";
    assert.deepEqual(fenceSections(straight, d, both, has), distance ? [[cap], [cap]] : [[], []]);
  }
  const through = nearby([straight, 2, 0, 0]);
  assert.deepEqual(fenceSections(curveB, 0, [false, false], through, first(false, false)),
    [[], ["end", "end"]]);
  assert.deepEqual(fenceSections(curveB, 0, [false, false], through), [[], ["end", "end"]]);
  const branch = nearby([curveA, 0, 5, 0], [curveB, -2, 0, 0]);
  assert.deepEqual(fenceSections(straight, 0, both, branch, first(true, false)), [["short"], ["end"]]);
  assert.deepEqual(fenceSections(straight, 0, both, branch), [["short"], ["body"]]);
});

test("one prepared deck serves both modes without changing a saved strip", () => {
  const part = {end: [[0], [1]], body: [[2], [3]]};
  const deck = {layers: [[4], [5], [6], [7]], sides: [[part], [part]]};
  const settled = selectDeck(deck, straight, 0, both, clear);
  const preview = selectDeck(deck, straight, 0, both, clear, first(true, false));
  assert.deepEqual(preview, {...settled, fence: [0, 0], foreground: [1, 1]});
  assert.deepEqual(selectDeck(deck, straight, 0, both, clear), settled);
  assert.deepEqual(settled.fence, [2, 2]);
  assert.equal(selectDeck(deck, straight, 0, both, () => undefined, first(true, false)), undefined);
});

test("missing or contradictory first-draw evidence cannot silently select settled art", () => {
  const connected = [true, false];
  const ramp = {type: "rail-ramp", fences: {2: {}, 4: {}}};
  for (const invalid of [null, {}, {mode: "other"}, {mode: "first-draw"}, first(true, undefined),
    first(1, false), first(false, true), {mode: "first-draw", earlier: [true, false, true]}]) {
    assert.equal(fenceSections(straight, 0, connected, clear, invalid), undefined);
    assert.equal(selectTransition(ramp, connected, invalid), undefined);
    assert.equal(rampFenceEnd(connected, invalid), undefined);
  }
  for (const unknown of [undefined, [true, null], [false]]) {
    assert.equal(fenceSections(straight, 0, unknown, clear, first(false, false)), undefined);
    assert.equal(selectTransition(ramp, unknown, first(false, false)), undefined);
  }
  assert.deepEqual(selectTransition({type: "rail-support", object: [1]}, undefined, {mode: "first-draw"}),
    {object: [1]});
});

test("offline module, unknown links and settled ends on a parallel track", async () => {
  const source = await readFile(new URL("../rails/elevated.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\b(import|require|Buffer|process|globalThis|fetch)\b|node:/);
  assert.equal(elevatedRuleVersion, 1);
  assert.equal(selectDeck({}, straight, 0, [true, undefined], clear), undefined);
  assert.equal(selectDeck({}, straight, 0, [true, true], () => undefined), undefined);
  assert.equal(fenceSections(straight, 1, [true, true], clear), undefined);
  assert.deepEqual(fenceSections(straight, 0, [true, true],
    (type, x, y, d) => type === straight && x === 2 && y === 0 && d === 0), [["body"], []]);
  assert.deepEqual(fenceSections(straight, 0, [true, false], clear), [["end"], ["end"]]);
  assert.deepEqual(fenceSections(straight, 0, [false, true], clear), [["opposite"], ["opposite"]]);
});

test("renamed curved deck takes two spatial columns and interleaves its upper strips", () => {
  const sheet = id => ({northeast: {id}});
  const side = id => ({
    fence: sheet(id), fence_upper: sheet(id + "U"),
    ends: [1, 2, 3, 4].map(n => sheet(id + n)), ends_upper: [1, 2, 3, 4].map(n => sheet(id + n + "U")),
  });
  const type = "elevated-curved-rail-b";
  const prototype = {name: "copper", fence_pictures: {segment_count: 4, side_A: side("A"), side_B: side("B")},
    pictures: {
      render_layers: {stone_path_lower: "elevated-rail-stone-path-lower", stone_path: "elevated-rail-stone-path",
        screw: "elevated-rail-screw", metal: "elevated-rail-metal",
        front_end: "elevated-rail-above-metal", back_end: "elevated-rail-above-metal"},
      northeast: {stone_path_background: {}, stone_path: {}, backplates: {}, metals: {variation_count: 1}},
    }};
  const frame = ({id}, col) => [id + "/" + col];
  const state = deckPictures(type, 2, prototype, frame);
  const result = selectDeck(state, type, 2, [false, false], clear);
  assert.deepEqual(result.fence, ["A4/1", "A4U/1", "A2/2", "A2U/2", "B4/1"]);
  assert.deepEqual(result.foreground, ["B4U/1", "B2/2", "B2U/2"]);
  for (const bad of [[], [0, 1]]) {
    assert.throws(() => deckPictures(type, 2, prototype, () => bad), /one frame/);
    state.sides[0][0].end[0] = bad;
    assert.equal(selectDeck(state, type, 2, [false, false], clear), undefined);
  }
  prototype.fence_pictures.segment_count = 6;
  assert.throws(() => deckPictures(type, 2, prototype, frame), /segments/);
});

test("incomplete saved decks decline selection, including missing segments and sparse pairs", () => {
  const part = {body: [[0], [1]]};
  const state = {layers: [[0], [1], [2], [3]], sides: [[part], [part]]};
  const draw = table => selectDeck(table, straight, 0, [true, true], clear);
  assert.deepEqual(draw(state).fence, [0, 0]);
  for (const sides of [undefined, [], [null], [[]], [[{}]], [[{body: new Array(2)}]], [[{body: ["a", "b"]}]]]) {
    assert.equal(draw({...state, sides}), undefined);
  }
  for (const layers of [undefined, [], new Array(4), [[0], [1], [], [3]]]) {
    assert.equal(draw({...state, layers}), undefined);
  }
});

test("ramp cuts, uphill seam, endpoints and passes around trains", async () => {
  const side = id => ({ends: [1, 2, 3, 4].map(n => ({east: {id: id + n}}))});
  const prototype = {name: "incline", fence_pictures: {side_A: side("A"), side_B: side("B")},
    pictures: {
      render_layers: {stone_path: "rail-screw", tie: "object", front_end: "rail-metal", back_end: "elevated-rail-screw"},
      secondary_render_layers: {stone_path: "elevated-rail-stone-path", metal: "elevated-higher-object"},
      slice_origin: {east: [0, -0.75]}, east: {stone_path: {id: "path"}, ties: {id: "base"}},
      front_rail_endings: {sheets: [{id: "front"}]}, back_rail_endings: {sheets: [{id: "back"}]},
    }};
  const state = await transitionPictures("rail-ramp", 4, prototype, ({layers: [{id}], cutY, index}) =>
    [[id + index], cutY === -0.75 ? [id + "Upper"] : []]);
  assert.deepEqual(state.ends, [[-8, 0, 12, 0], [8, 0, 4, 1]]);
  assert.equal(selectTransition(state), undefined);
  assert.deepEqual(selectTransition(state, [false, true]), {path: ["path0"], upper: [],
    object: ["base0"], high: [], rear: ["pathUpper", "A20"], near: ["B20", "B2Upper"], front: ["front12"], back: []});
  // The east-facing ramp joins both tracks. Only the downhill track has drawn.
  assert.deepEqual(selectTransition(state, both, first(true, false)), {path: ["path0"], upper: [],
    object: ["base0"], high: [], rear: ["pathUpper", "A40"], near: ["B40", "B4Upper"], front: [], back: []});
  assert.equal(rampFenceEnd(both, first(true, false)), 4);
  assert.equal(rampFenceEnd(both, first(false, true)), 2);
  assert.equal(rampFenceEnd(both), 2);
  assert.deepEqual(selectTransition(state, both), selectTransition(state, both, first(false, true)));
  assert.deepEqual(selectTransition(state, [false, true], first(false, false)).front, ["front12"]);
  assert.deepEqual(selectTransition(state, [false, true], first(false, false)).back, []);
  const downhill = selectTransition(state, [true, false]);
  assert.deepEqual(downhill.back, ["back4"]);
  assert.deepEqual(downhill.rear, ["pathUpper", "A40"]);
  assert.equal(transitionDirection("rail-ramp", 2), undefined);
});

test("support heading folds at eight, has no ends and omits cast shadows", async () => {
  const layers = [{direction_count: 8, back_equals_front: true}, {draw_as_shadow: true}];
  for (let d = 0; d < 16; d++) {
    const state = await transitionPictures("rail-support", d, {graphics_set: {structure: {layers}}}, draw => {
      assert.deepEqual(draw.layers, [layers[0]]);
      return [[draw.index], []];
    });
    assert.equal(state.ends, undefined);
    assert.deepEqual(selectTransition(state), {object: [d % 8]});
  }
});

test("support samples keep the grid aligned to the centre across all headings", async () => {
  const layers = [{direction_count: 8, back_equals_front: true}];
  const prototype = {graphics_set: {structure: {layers}}};
  for (let d = 0; d < 16; d++) {
    const state = await transitionPictures("rail-support", d, prototype, ({index}) => {
      // The crop starts on an odd row. Only rows 1 and 3 lie on the grid.
      const data = new Uint8ClampedArray(4 * 5 * 4 + 1).subarray(1);
      for (let i = 0; i < 20; i++) data.set([index, i, 201, i === 7 ? 0 : 128], 4 * i);
      return [[sampleRailSupport({data, width: 5, height: 4, x: -2, y: -3})], []];
    });
    const data = new Uint8Array([5, 7, 9, 15, 17, 19].flatMap(i => [d % 8, i, 201, i === 7 ? 0 : 128]));
    assert.deepEqual(selectTransition(state), {object: [{x: -1, y: -1, width: 3, height: 2, data}]});
  }
});

test("support samples take only the top left and preserve the RGBA bytes of a trimmed frame", () => {
  const data = Uint8Array.from({length: 4 * 3 * 3}, (_, i) => i);
  const full = sampleRailSupport({data, width: 3, height: 3, x: 0, y: 0});
  const bytes = new Uint8Array([0, 1, 2, 3, 8, 9, 10, 11, 24, 25, 26, 27, 32, 33, 34, 35]);
  assert.deepEqual(full, {x: 0, y: 0, width: 2, height: 2, data: bytes});
  const cropped = sampleRailSupport({data, width: 3, height: 3, x: 3, y: -1});
  assert.deepEqual(cropped, {x: 2, y: 0, width: 1, height: 1, data: new Uint8Array([16, 17, 18, 19])});
  data.fill(0);
  assert.deepEqual(full.data, bytes);
});

test("support sampling distinguishes a crop between samples from invalid native input", () => {
  const frame = {data: new Uint8Array(4), width: 1, height: 1, x: 0, y: 0};
  assert.deepEqual(sampleRailSupport(frame), frame);
  assert.equal(sampleRailSupport({...frame, x: -1}), undefined);
  assert.equal(sampleRailSupport({...frame, y: 1}), undefined);
  for (const change of [{y: undefined}, {x: 0.5}, {y: Infinity}, {width: 0}, {height: 2},
    {width: -1, height: -1}, {data: new Int8Array(4)}, {data: new Uint32Array(1)}, {data: []}]) {
    assert.throws(() => sampleRailSupport({...frame, ...change}), RangeError);
  }
});

test("deckLayers and transitionLayers yield normalized MachineLayers compatible with selectDeck and selectTransition", async () => {
  const sprite = (filename, extra = {}) => ({filename, width: 128, height: 128, x: 0, y: 0, scale: 0.5, shift: [0, -3], ...extra});
  const fenceStrip = (name, variation_count = 1) => Object.fromEntries(
    ["north", "northeast", "east", "south"].map(dir => [
      dir,
      {layers: [sprite(`__er__/${name}-${dir}.png`, {variation_count}), sprite(`__er__/${name}-${dir}-shadow.png`, {draw_as_shadow: true, variation_count})]},
    ]),
  );
  const side = (name, variation_count = 1) => ({
    fence: fenceStrip(name, variation_count), fence_upper: fenceStrip(name + "U", variation_count),
    ends: [1, 2, 3, 4].map(n => fenceStrip(name + n, variation_count)), ends_upper: [1, 2, 3, 4].map(n => fenceStrip(name + n + "U", variation_count)),
  });
  const deckBody = {
    stone_path_background: sprite("__er__/bg.png"),
    stone_path: sprite("__er__/sp.png"),
    backplates: sprite("__er__/bp.png"),
    metals: sprite("__er__/m.png", {variation_count: 1}),
  };
  const deckRenderLayers = {
    stone_path_lower: "elevated-rail-stone-path-lower", stone_path: "elevated-rail-stone-path",
    screw: "elevated-rail-screw", metal: "elevated-rail-metal",
    front_end: "elevated-rail-above-metal", back_end: "elevated-rail-above-metal",
  };
  const deckProto = {
    pictures: {render_layers: deckRenderLayers, north: deckBody, east: deckBody},
    fence_pictures: {segment_count: 2, side_A: side("A"), side_B: side("B")},
  };
  const deck0 = deckLayers(straight, 0, deckProto);
  const pickedDeck0 = selectDeck(deck0, straight, 0, both, clear);
  assert.equal(pickedDeck0.metals[0].filename, "__er__/m.png");
  assert.equal(pickedDeck0.metals[0].renderLayer, "elevated-rail-metal");
  assert.equal(pickedDeck0.fence.length, 2);
  assert.equal(pickedDeck0.foreground.length, 2);
  assert.deepEqual(pickedDeck0.fence.map(l => l.renderLayer), ["elevated-lower-object", "elevated-lower-object"]);
  assert.deepEqual(pickedDeck0.foreground.map(l => l.renderLayer), ["elevated-higher-object", "elevated-higher-object"]);

  // East-west straight deck keeps all fence strips behind rolling stock (foreground empty).
  const deck4 = deckLayers(straight, 4, deckProto);
  const pickedDeck4 = selectDeck(deck4, straight, 4, both, clear);
  assert.equal(pickedDeck4.foreground.length, 0);
  assert.deepEqual(pickedDeck4.fence.map(l => l.renderLayer), Array(4).fill("elevated-lower-object"));

  // Curved deck B moves selected side_A / side_B lower+upper strips into foreground with matching renderLayer.
  const curveBProto = {
    pictures: {render_layers: deckRenderLayers, northeast: deckBody, south: deckBody},
    fence_pictures: {segment_count: 4, side_A: side("A", 2), side_B: side("B", 2)},
  };
  for (const d of [2, 8]) {
    const pickedB = selectDeck(deckLayers(curveB, d, curveBProto), curveB, d, both, clear);
    assert.ok(pickedB.fence.length > 0 && pickedB.foreground.length > 0);
    assert.ok(pickedB.fence.every(l => l.renderLayer === "elevated-lower-object"));
    assert.ok(pickedB.foreground.every(l => l.renderLayer === "elevated-higher-object"));
  }

  // rail-ramp splits sprite region cleanly at cutY in output pixel space and recomputes shift per half.
  const rampSprite = filename => ({filename, width: 200, height: 400, x: 0, y: 0, scale: 0.5, shift: [0, 0]});
  const endSheet = {filename: "__er__/end.png", width: 64, height: 64, x: 0, y: 0, scale: 0.5};
  const rampSide = name => ({ends: [1, 2, 3, 4].map(n => ({north: rampSprite(`__er__/${name}${n}.png`), east: rampSprite(`__er__/${name}${n}-e.png`)}))});
  const rampProto = {
    pictures: {
      render_layers: {stone_path: "rail-screw", tie: "object", front_end: "rail-metal", back_end: "elevated-rail-screw"},
      secondary_render_layers: {stone_path: "elevated-rail-stone-path", metal: "elevated-higher-object"},
      slice_origin: {north: [-10, -1], east: [-9, -1]},
      north: {stone_path: rampSprite("__er__/ramp.png"), ties: rampSprite("__er__/base.png")},
      east: {stone_path: rampSprite("__er__/ramp-e.png"), ties: rampSprite("__er__/base-e.png")},
      front_rail_endings: {sheets: [endSheet]},
      back_rail_endings: {sheets: [endSheet]},
    },
    fence_pictures: {
      back_fence_render_layer: "lower-object-above-shadow",
      front_fence_render_layer: "object",
      back_fence_render_layer_secondary: "elevated-lower-object",
      front_fence_render_layer_secondary: "elevated-higher-object",
      side_A: rampSide("A"),
      side_B: rampSide("B"),
    },
  };
  const ramp = await transitionLayers("rail-ramp", 0, rampProto);
  const pickedRamp = selectTransition(ramp, [false, true]);
  assert.equal(pickedRamp.upper[0].y, -200);
  assert.equal(pickedRamp.upper[0].height, 136);
  assert.deepEqual(pickedRamp.upper[0].shift, [0, (-200 + 136 / 2) / 64]);
  assert.deepEqual(pickedRamp.upper[0].region, {left: 0, top: 0, width: 200, height: 136});
  assert.equal(pickedRamp.path[0].y, -64);
  assert.equal(pickedRamp.path[0].height, 264);
  assert.deepEqual(pickedRamp.path[0].shift, [0, (-64 + 264 / 2) / 64]);
  assert.deepEqual(pickedRamp.path[0].region, {left: 0, top: 136, width: 200, height: 264});
  assert.equal(pickedRamp.front[0].shift[1], 8);
  assert.deepEqual(pickedRamp.back, []);

  // Horizontal rail-ramp (east) preserves upper stone_path renderLayer and puts near fence on elevated-higher-object.
  const eastRamp = await transitionLayers("rail-ramp", 4, rampProto);
  const pickedEast = selectTransition(eastRamp, [true, false]);
  assert.deepEqual(pickedEast.rear.map(l => l.renderLayer), ["elevated-rail-stone-path", "lower-object-above-shadow"]);
  assert.deepEqual(pickedEast.near.map(l => l.renderLayer), ["elevated-higher-object", "elevated-higher-object"]);
  assert.deepEqual(pickedEast.near[0].shift, [0, (-64 + 264 / 2) / 64]);
  assert.deepEqual(pickedEast.near[1].shift, [0, (-200 + 136 / 2) / 64]);

  // rail-support uses line_length when set, or falls back to direction_count when omitted.
  const supportProto = {
    graphics_set: {structure: {layers: [{filename: "__er__/pylon.png", width: 100, height: 120, scale: 0.5, direction_count: 8, back_equals_front: true, line_length: 4}]}},
  };
  const support = await transitionLayers("rail-support", 5, supportProto);
  const pickedSupport = selectTransition(support);
  assert.deepEqual(pickedSupport.object[0].region, {left: 100, top: 120, width: 100, height: 120});

  const singleRowSupport = {
    graphics_set: {structure: {layers: [{filename: "__er__/pylon-row.png", width: 100, height: 120, scale: 0.5, direction_count: 8, back_equals_front: true}]}},
  };
  const rowSupport = await transitionLayers("rail-support", 5, singleRowSupport);
  assert.deepEqual(selectTransition(rowSupport).object[0].region, {left: 500, top: 0, width: 100, height: 120});
});
