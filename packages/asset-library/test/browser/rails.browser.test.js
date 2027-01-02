import {expect, test} from "vitest";
import elevatedSource from "../../rails/elevated.js?raw";
import * as rails from "../../rails/index.js";
import signalsSource from "../../rails/signals.js?raw";

const types = ["straight-rail", "half-diagonal-rail", "curved-rail-a", "curved-rail-b"];
const pieces = ["stone_path_background", "stone_path", "ties", "backplates", "metals"];
const headings = [0, 2, 4, 6, 8, 10, 12, 14];
const digits = ({columns1}) => pieces.map(piece => columns1[piece]).join("");

function sweep(profile, left, top) {
  const result = [];
  for (const type of types) for (const direction of headings) {
    const curve = type.startsWith("curved"), diagonal = type === "straight-rail" && direction % 4 === 2;
    if (!curve && direction > 6) continue;
    const x = diagonal || type === "curved-rail-a" && direction % 8 > 2 ? 0 : 1;
    const y = diagonal || type === "curved-rail-a" && direction % 8 < 4 ? 0 : 1;
    for (let row = 0; row < 48; row++) for (let column = 0; column < 48; column++) {
      result.push(digits(rails.groundColumns(profile,
        {type, name: type, direction, x: left + x + 2 * column, y: top + y + 2 * row})));
    }
  }
  return result;
}

const pack = (revision, prototypeChecksum, firstId) => ({
  revision: revision.repeat(64),
  build: 88022,
  prototypeChecksum,
  definitionIdentity: {build: 88022, prototypeChecksum},
  ruleVersion: rails.ruleVersion,
  gaps: [],
  rows: types.flatMap((type, i) => headings.map(direction => ({
    type,
    name: type,
    direction,
    bodyDirection: i < 2 ? direction % 8 : direction,
    prototypeId1: firstId + i,
    count: i > 1 ? 4 : i === 0 && direction % 4 === 0 ? 8 : 3,
  }))),
});

test("browser rail columns have no Node globals and match expected coordinates and limits", async () => {
  expect(typeof Buffer).toBe("undefined");
  expect(typeof process).toBe("undefined");

  const profiles = [pack("a", "4281504388", 34), pack("b", "1359123014", 46)];
  const [{rows: [rail]}] = profiles;
  const rows = sweep(profiles[0], -170032, 240064);
  expect(rows.length).toBe(55_296);
  const hashBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rows.join(""))));
  const digest = Array.from(hashBytes, byte => byte.toString(16).padStart(2, "0")).join("");
  expect(digest).toBe("9724164418a37bb36b378e10110f6475788ecd47b638fb13ed1177f22c30573e");
  expect(rails.uniformColumns(3)).toEqual({
    stone_path_background: 3,
    stone_path: 3,
    ties: 3,
    metals: 3,
    backplates: 3,
  });
  expect(profiles.map(profile => Object.values(rails.groundColumns(profile, {...rail, x: -47, y: -47}).columns1)))
    .toEqual([[6, 1, 7, 6, 6], [4, 6, 8, 4, 4]]);
  expect(digits(rails.groundColumns(profiles[0], {...rail, x: -8388608, y: -8388608}))).toBe("84477");
  expect(digits(rails.groundColumns(profiles[0], {...rail, x: 8388607.99609375, y: 8388607.99609375}))).toBe("31766");
  expect(rails.profileGap(undefined)).toBeTruthy();
  expect(rails.profileGap({...profiles[0], ruleVersion: 0})).toBeTruthy();
  for (const [x, reason] of [[0.1, "Invalid rail position"], [8388608, "Rail position out of range"], ["0", "Invalid rail position"]]) {
    expect(rails.groundColumns(profiles[0], {...rail, x, y: 0}).reason).toBe(reason);
  }
});

test("elevated rail module loads from a standalone blob URL and switches fence modes", async () => {
  const url = URL.createObjectURL(new Blob([elevatedSource], {type: "text/javascript"}));
  try {
    const {fenceSections, rampFenceEnd, selectTransition} = await import(/* @vite-ignore */ url);
    const ramp = {
      type: "rail-ramp",
      front: [1],
      back: [3],
      path: [],
      upper: [],
      fences: {2: {object: [2], high: []}, 4: {object: [4], high: []}},
    };
    const links = [true, true];
    const result = [undefined, {mode: "first-draw", earlier: [true, false]}, {mode: "settled"}].map(view => {
      const {front, back, object} = selectTransition(ramp, links, view);
      return [front, back, object, rampFenceEnd(links, view),
        fenceSections("elevated-straight-rail", 0, links, () => false, view)];
    });
    const settled = [[], [], [2], 2, [["body"], ["body"]]];
    expect(result).toEqual([settled, [[], [], [4], 4, [["end"], ["end"]]], settled]);
  } finally {
    URL.revokeObjectURL(url);
  }
});

test("signal module loads from a standalone blob URL and builds regular and chain signal tables", async () => {
  const url = URL.createObjectURL(new Blob([signalsSource], {type: "text/javascript"}));
  try {
    const {signalSites, signalAlignment, signalPictures, selectSignal} = await import(/* @vite-ignore */ url);
    const alignment = Array(192).fill(0);
    const results = [];
    for (const layer of [0, 1]) {
      const type = layer ? "rail-chain-signal" : "rail-signal";
      const set = {
        structure: {filename: "head.png", frame_count: 4},
        structure_render_layer: layer ? "elevated-rail-stone-path" : "floor-mechanics",
        signal_color_to_structure_frame_index: {red: 2, yellow: 0, green: 1, blue: 3},
        structure_align_to_animation_index: alignment,
        rail_piece: {
          sprites: {filename: "metal.png", frame_count: 1},
          align_to_frame_index: alignment,
          render_layer: layer ? "elevated-rail-stone-path-lower" : "rail-chain-signal-metal",
        },
      };
      const prototype = {[layer ? "elevated_picture_set" : "ground_picture_set"]: set};
      const table = JSON.parse(JSON.stringify(await signalPictures(type, prototype, layer, d => d.index)));
      const [site] = signalSites([[0, -1, 0, layer], [0, 1, 8, layer]]);
      const state = {...site, turns: [site.turn], color: layer ? "blue" : "yellow"};
      results.push(signalAlignment(state), selectSignal(table, state),
        selectSignal(table, {...state, turns: undefined}) === undefined);
    }
    const expectedAlignment = {alignmentOffset0: 6, alignmentIndex0: 6};
    expect(results).toEqual([
      expectedAlignment, {"rail-chain-signal-metal": [0], "floor-mechanics": [0]}, true,
      expectedAlignment, {"elevated-rail-stone-path-lower": [0], "elevated-rail-stone-path": [3]}, true,
    ]);
  } finally {
    URL.revokeObjectURL(url);
  }
});
