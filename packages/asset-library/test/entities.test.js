import assert from "node:assert/strict";
import {mkdtemp, readdir, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {beltRegion} from "../belts/index.js";
import {entityDirections, entityPicture, entityRuleVersion, heatPipePictures} from "../entities/index.js";
import {pickSpriteCell} from "../entities/rotated.js";
import {hasNamedShadowSegment, isNamedShadowKey, layerRoleForPath} from "../images/layers.js";
import {openCache, verifyRenderedImage} from "../offline/cache.js";
import {fencePass} from "../rails/elevated.js";

test("named shadow helpers catch unflagged shadow keys and ignore masks/shader maps", () => {
  for (const key of [
    "hand_base_shadow",
    "hand_closed_shadow",
    "hand_open_shadow",
    "rocket_shadow_overlay_sprite",
    "shadow_animation",
    "shadow_sprite",
    "shadow_idle",
    "shadow_idle_with_cargo",
    "shadow_in_motion",
    "shadow_working",
    "door_shadow",
  ]) {
    assert.equal(isNamedShadowKey(key), true, `Expected shadow key: ${key}`);
    assert.equal(hasNamedShadowSegment(`root.${key}`), true, `Expected shadow segment: ${key}`);
    assert.equal(layerRoleForPath({filename: "__base__/x.png"}, `root.${key}`), "shadow");
  }
  for (const key of [
    "shadow_subtract_mask",
    "shadow_mask",
    "shadow_warp",
    "shadow_alpha",
    "shadow_shift",
    "growth_variations",
    "hand_base_picture",
  ]) {
    assert.equal(isNamedShadowKey(key), false, `Did not expect shadow key: ${key}`);
    assert.equal(layerRoleForPath({filename: "__base__/x.png"}, `root.${key}`), "body");
  }
});

test("entityPicture handles static, overlay, led_off, combinator symbols, and wall variations", () => {
  assert.equal(entityRuleVersion, 1);

  const solar = entityPicture({
    type: "solar-panel",
    name: "solar-panel",
    picture: {layers: [{filename: "__base__/sp.png", width: 230, height: 224, scale: 0.5}]},
    overlay: {layers: [{filename: "__base__/sp-ov.png", width: 214, height: 180, scale: 0.5}]},
  });
  assert.deepEqual(solar.gaps, []);
  assert.equal(solar.layers.length, 2);

  const sw = entityPicture({
    type: "power-switch",
    name: "power-switch",
    power_on_animation: {layers: [{filename: "__base__/ps.png", width: 168, height: 138, frame_count: 2, scale: 0.5}]},
    led_off: {filename: "__base__/ps-led.png", width: 48, height: 60, blend_mode: "additive", draw_as_glow: true, scale: 0.5},
  });
  assert.deepEqual(sw.gaps, []);
  assert.equal(sw.layers.length, 2);
  assert.equal(sw.layers[1].blend, "additive");

  const ac = entityPicture({
    type: "arithmetic-combinator",
    name: "arithmetic-combinator",
    sprites: {
      north: {layers: [{filename: "__base__/ac.png", width: 144, height: 124, scale: 0.5}]},
      east: {layers: [{filename: "__base__/ac.png", width: 144, height: 124, scale: 0.5}]},
      south: {layers: [{filename: "__base__/ac.png", width: 144, height: 124, scale: 0.5}]},
      west: {layers: [{filename: "__base__/ac.png", width: 144, height: 124, scale: 0.5}]},
    },
    multiply_symbol_sprites: {
      north: {filename: "__base__/sym.png", x: 90, width: 30, height: 22, draw_as_glow: true, scale: 0.5},
    },
    plus_symbol_sprites: {
      north: {filename: "__base__/sym.png", x: 30, width: 30, height: 22, draw_as_glow: true, scale: 0.5},
    },
  }, {direction: 0});
  assert.deepEqual(ac.gaps, []);
  assert.equal(ac.layers.length, 2);
  assert.equal(ac.layers[1].blend, "normal");
  assert.equal(ac.layers[1].region.left, 90);

  const wallProto = {
    type: "wall",
    name: "stone-wall",
    pictures: {
      single: {
        layers: [
          {filename: "__base__/w.png", width: 64, height: 86, variation_count: 2, line_length: 2, scale: 0.5},
          {filename: "__base__/w-sh.png", width: 98, height: 60, draw_as_shadow: true, scale: 0.5},
        ],
      },
    },
  };
  assert.equal(entityPicture(wallProto, {variation: 0}).layers[0].region.left, 0);
  assert.equal(entityPicture(wallProto, {variation: 1}).layers[0].region.left, 64);
});

test("entityPicture preserves full 66x76 construction-robot bounds and strips unflagged inserter shadows", () => {
  const bot = {
    type: "construction-robot",
    name: "construction-robot",
    idle: {filename: "__base__/bot.png", width: 66, height: 76, line_length: 16, direction_count: 16, shift: [0, -0.140625], scale: 0.5},
    shadow_idle: {filename: "__base__/bot-sh.png", width: 112, height: 48, direction_count: 16},
  };
  assert.equal(entityDirections(bot).length, 16);
  const pic = entityPicture(bot, {direction: 4});
  assert.deepEqual(pic.gaps, []);
  assert.equal(pic.layers.length, 1);
  assert.equal(pic.layers[0].width, 66);
  assert.equal(pic.layers[0].height, 76);
  assert.equal(pic.layers[0].region.left, 4 * 66);
  assert.equal(pic.bounds.width, 66);
  assert.equal(pic.bounds.height, 76);
  assert.ok(pic.excluded.some(e => e.path === "shadow_idle" && e.reason === "shadow"));

  const inserter = {
    type: "inserter",
    name: "inserter",
    platform_picture: {sheet: {filename: "__base__/plat.png", width: 105, height: 79, scale: 0.5}},
    hand_base_picture: {filename: "__base__/hb.png", width: 32, height: 136, scale: 0.5},
    hand_base_shadow: {filename: "__base__/hbs.png", width: 32, height: 136, scale: 0.5},
    hand_closed_shadow: {filename: "__base__/hcs.png", width: 72, height: 164, scale: 0.5},
    hand_open_shadow: {filename: "__base__/hos.png", width: 72, height: 164, scale: 0.5},
  };
  // Omitting `frames` on Sprite4Way sheets must still index all 4 columns (S=0, W=1, N=2, E=3).
  const insPic = entityPicture(inserter, {direction: 8});
  assert.deepEqual(insPic.gaps, []);
  assert.equal(insPic.layers.length, 1);
  assert.equal(insPic.layers[0].region.left, 0); // south = col 0
  assert.equal(entityPicture(inserter, {direction: 0}).layers[0].region.left, 2 * 105); // north = col 2
  assert.equal(entityPicture(inserter, {direction: 4}).layers[0].region.left, 3 * 105); // east = col 3
  assert.equal(entityPicture(inserter, {direction: 12}).layers[0].region.left, 1 * 105); // west = col 1
  for (const sh of ["hand_base_shadow", "hand_closed_shadow", "hand_open_shadow"]) {
    assert.ok(insPic.excluded.some(e => e.path === sh && e.reason === "shadow"), `Missing shadow exclusion for ${sh}`);
  }
});

test("entityPicture selects variation arrays, validates options/directions, and strips variation when delegating", () => {
  const simple = {
    type: "simple-entity",
    name: "rock",
    pictures: [
      {filename: "__base__/rock-0.png", width: 64, height: 64, scale: 0.5},
      {filename: "__base__/rock-1.png", width: 64, height: 64, scale: 0.5},
    ],
  };
  const v0 = entityPicture(simple, {variation: 0});
  const v1 = entityPicture(simple, {variation: 1});
  assert.deepEqual(v0.gaps, []);
  assert.deepEqual(v1.gaps, []);
  assert.equal(v0.layers.length, 1);
  assert.equal(v0.layers[0].filename, "__base__/rock-0.png");
  assert.ok(v0.excluded.some(e => e.path === "pictures[1]" && e.reason === "variation"));
  assert.equal(v1.layers.length, 1);
  assert.equal(v1.layers[0].filename, "__base__/rock-1.png");
  assert.ok(v1.excluded.some(e => e.path === "pictures[0]" && e.reason === "variation"));

  // Named-side and plain Sprite4Way forms must never be shifted by sheetFrame.
  const tankNamed = {
    type: "storage-tank",
    name: "tank-named",
    pictures: {
      picture: {
        north: {filename: "__base__/tn.png", width: 64, height: 64, scale: 0.5},
        east: {filename: "__base__/te.png", width: 64, height: 64, scale: 0.5},
        south: {filename: "__base__/ts.png", width: 64, height: 64, scale: 0.5},
        west: {filename: "__base__/tw.png", width: 64, height: 64, scale: 0.5},
      },
    },
  };
  const tankEast = entityPicture(tankNamed, {direction: 4});
  assert.deepEqual(tankEast.gaps, []);
  assert.equal(tankEast.layers[0].filename, "__base__/te.png");
  assert.equal(tankEast.layers[0].region.left, 0);

  // 4-frame storage-tank sheet uses distinct cells for N(0), E(1), S(2), W(3).
  const tank4 = {
    type: "storage-tank",
    name: "tank-4",
    pictures: {
      picture: {sheet: {filename: "__base__/t4.png", width: 64, height: 64, frames: 4, scale: 0.5}},
    },
  };
  assert.deepEqual([0, 4, 8, 12].map(d => entityPicture(tank4, {direction: d}).layers[0].region.left), [0, 64, 128, 192]);

  // Generic combinator {sheet} selects direction frame (defaulting to 4 frames).
  const dpSheet = {
    type: "display-panel",
    name: "display-panel",
    sprites: {sheet: {filename: "__base__/dps.png", width: 32, height: 32, scale: 0.5}},
  };
  assert.deepEqual([0, 4, 8, 12].map(d => entityPicture(dpSheet, {direction: d}).layers[0].region.left), [0, 32, 64, 96]);

  // Plain inserter platform_picture must not be shifted by inserter sheet column offset.
  const plainIns = {
    type: "inserter",
    name: "plain-inserter",
    platform_picture: {filename: "__base__/plat.png", width: 105, height: 79, scale: 0.5},
  };
  assert.equal(entityPicture(plainIns, {direction: 8}).layers[0].region.left, 0);

  // Negative variation is rejected even when delegating to machinePicture.
  const badVar = entityPicture({
    type: "assembling-machine",
    name: "assembler",
    graphics_set: {animation: {filename: "__base__/asm.png", width: 64, height: 64, scale: 0.5}},
  }, {variation: -1});
  assert.equal(badVar.layers.length, 0);
  assert.equal(badVar.gaps[0].reason, "invalid-frame");

  const badOpt = entityPicture(simple, /** @type {any} */ ({bogusOption: true}));
  assert.equal(badOpt.layers.length, 0);
  assert.equal(badOpt.gaps[0].reason, "unknown-option");

  const badDir = entityPicture({
    type: "display-panel",
    name: "display-panel",
    sprites: {
      north: {filename: "__base__/dp.png", width: 64, height: 64, scale: 0.5},
      east: {filename: "__base__/dp.png", width: 64, height: 64, scale: 0.5},
      south: {filename: "__base__/dp.png", width: 64, height: 64, scale: 0.5},
      west: {filename: "__base__/dp.png", width: 64, height: 64, scale: 0.5},
    },
  }, {direction: 2});
  assert.equal(badDir.layers.length, 0);
  assert.equal(badDir.gaps[0].reason, "invalid-direction");

  const delegated = entityPicture({
    type: "assembling-machine",
    name: "assembler",
    graphics_set: {animation: {filename: "__base__/asm.png", width: 64, height: 64, scale: 0.5}},
  }, {variation: 0});
  assert.deepEqual(delegated.gaps, []);
  assert.equal(delegated.layers.length, 1);

  // SpriteVariations {sheet} uses variation_count, never directional sheetFrame.
  const wallVarSheet = {
    type: "wall",
    name: "wall-var-sheet",
    pictures: {single: {sheet: {filename: "__base__/ws.png", width: 32, height: 32, variation_count: 4, line_length: 4, scale: 0.5}}},
  };
  const wallV3 = entityPicture(wallVarSheet, {variation: 3});
  assert.deepEqual(wallV3.gaps, []);
  assert.equal(wallV3.layers[0].region.left, 96);

  // solar-panel picture & overlay variation arrays select one variant without stacking.
  const solarArr = entityPicture({
    type: "solar-panel",
    name: "solar-arr",
    picture: [
      {filename: "__base__/sp0.png", width: 64, height: 64, scale: 0.5},
      {filename: "__base__/sp1.png", width: 64, height: 64, scale: 0.5},
    ],
    overlay: [
      {filename: "__base__/ov0.png", width: 64, height: 64, scale: 0.5},
      {filename: "__base__/ov1.png", width: 64, height: 64, scale: 0.5},
    ],
  }, {variation: 1});
  assert.deepEqual(solarArr.gaps, []);
  assert.deepEqual(solarArr.layers.map(l => l.filename), ["__base__/sp1.png", "__base__/ov1.png"]);

  // Generic Sprite4Way {sheet} reports cardinal directions and renders all 4 cells.
  const generic4Way = {
    type: "simple-entity-with-owner",
    name: "marker",
    picture: {sheet: {filename: "__base__/m4.png", width: 32, height: 32, frames: 4, scale: 0.5}},
  };
  assert.deepEqual(entityDirections(generic4Way), [0, 4, 8, 12]);
  assert.deepEqual([0, 4, 8, 12].map(d => entityPicture(generic4Way, {direction: d}).layers[0].region.left), [0, 32, 64, 96]);

  // Sprite4Way `pictures` {sheet} on pipe-to-ground and electric-energy-interface selects all 4 directions (frames: 1).
  for (const type of ["pipe-to-ground", "electric-energy-interface"]) {
    const proto4 = {
      type,
      name: type + "-test",
      pictures: {sheet: {filename: "__base__/p4.png", width: 32, height: 32, frames: 4, line_length: 1, scale: 0.5}},
    };
    assert.deepEqual(entityDirections(proto4), [0, 4, 8, 12]);
    const results = [0, 4, 8, 12].map(d => entityPicture(proto4, {direction: d}));
    assert.deepEqual(results.map(r => r.layers[0].region), [
      {left: 0, top: 0, width: 32, height: 32},
      {left: 32, top: 0, width: 32, height: 32},
      {left: 64, top: 0, width: 32, height: 32},
      {left: 96, top: 0, width: 32, height: 32},
    ]);
    assert.equal(results[0].layers[0].frames, 1);
    assert.equal(entityPicture(proto4, {direction: 0, frame: 1}).layers[0].region.left, 0);
  }

  // Null options returns invalid-options instead of throwing.
  const nullOpt = entityPicture(simple, /** @type {any} */ (null));
  assert.equal(nullOpt.layers.length, 0);
  assert.equal(nullOpt.gaps[0].reason, "invalid-options");
});

test("entityPicture handles apply_projection, radar integration_patch, array base_visualisation, and artillery shift", () => {
  const carProto = {
    type: "car",
    name: "car",
    animation: {layers: [{filename: "__base__/car.png", width: 100, height: 100, direction_count: 64, line_length: 8, scale: 0.5}]},
  };
  // With apply_projection defaulting to true, d2 (45 deg) projects to index 6 and d6 to index 26.
  assert.equal(entityPicture(carProto, {direction: 2}).layers[0].region.left, 6 * 100);
  const d6 = entityPicture(carProto, {direction: 6}).layers[0].region;
  assert.equal(d6.left, (26 % 8) * 100);
  assert.equal(d6.top, Math.floor(26 / 8) * 100);

  const radarNoProj = entityPicture({
    type: "radar",
    name: "radar",
    integration_patch: {filename: "__base__/radar-base.png", width: 238, height: 216, scale: 0.5},
    pictures: {layers: [{filename: "__base__/radar.png", width: 196, height: 254, direction_count: 64, line_length: 8, apply_projection: false, scale: 0.5}]},
  }, {direction: 2});
  assert.deepEqual(radarNoProj.gaps, []);
  assert.equal(radarNoProj.layers.length, 2);
  assert.equal(radarNoProj.layers[0].renderLayer, "lower-object");
  assert.equal(radarNoProj.excluded.some(e => e.path === "integration_patch"), false);
  assert.equal(radarNoProj.layers[1].region.left, 0);
  assert.equal(radarNoProj.layers[1].region.top, 254); // index 8 on 8-col sheet

  const tesla = entityPicture({
    type: "electric-turret",
    name: "tesla-turret",
    graphics_set: {
      base_visualisation: [
        {animation: {layers: [{filename: "__base__/t-base.png", width: 268, height: 258, scale: 0.5}]}},
        {draw_when_no_energy: false, animation: {layers: [{filename: "__base__/t-pow.png", width: 100, height: 100, scale: 0.5}]}},
      ],
    },
    folded_animation: {layers: [{filename: "__base__/t-head.png", width: 132, height: 144, direction_count: 4, scale: 0.5}]},
  }, {direction: 0});
  assert.deepEqual(tesla.gaps, []);
  assert.equal(tesla.layers.length, 2);
  assert.ok(tesla.excluded.some(e => e.path === "graphics_set.base_visualisation[1]" && e.reason === "activity"));

  const art = entityPicture({
    type: "artillery-turret",
    name: "artillery-turret",
    cannon_base_shift: [0, 0, 1],
    base_picture: {layers: [{filename: "__base__/a-base.png", width: 200, height: 200, scale: 0.5}]},
    cannon_barrel_pictures: {layers: [{filename: "__base__/a-bar.png", width: 200, height: 200, direction_count: 1, scale: 0.5}]},
    cannon_base_pictures: {layers: [{filename: "__base__/a-cb.png", width: 200, height: 200, direction_count: 1, scale: 0.5}]},
  }, {direction: 0});
  assert.deepEqual(art.gaps, []);
  assert.equal(art.layers.length, 3);
  assert.ok(art.layers[1].shift[1] < -0.7 && art.layers[1].shift[1] > -0.72);
  assert.equal(art.layers[1].secondaryDrawOrder, 1);
  assert.equal(art.layers[2].secondaryDrawOrder, 2);
});

test("entityPicture handles logistic-container robot_door, leftovers, and ghosts", () => {
  const chest = entityPicture({
    type: "logistic-container",
    name: "passive-provider-chest",
    robot_door: {
      animation: {
        layers: [
          {filename: "__base__/chest.png", width: 66, height: 74, frame_count: 7, scale: 0.5},
          {filename: "__base__/chest-sh.png", width: 112, height: 46, repeat_count: 7, draw_as_shadow: true, scale: 0.5},
        ],
      },
    },
  });
  assert.deepEqual(chest.gaps, []);
  assert.equal(chest.layers.length, 1);

  const leftover = entityPicture({
    type: "solar-panel",
    name: "custom-panel",
    picture: {filename: "__base__/sp.png", width: 64, height: 64, scale: 0.5},
    mystery_sprite: {filename: "__base__/mystery.png", width: 32, height: 32},
  });
  assert.ok(leftover.gaps.some(g => g.path === "mystery_sprite" && g.reason === "unsupported-artwork"));

  const ghost = entityPicture({type: "solar-panel", name: "solar-panel"}, {ghost: true});
  assert.equal(ghost.layers.length, 0);
  assert.equal(ghost.gaps[0].reason, "unsupported-ghost");
});

test("fencePass classifies deck and ramp fence passes from prototype render layers", () => {
  assert.equal(fencePass("elevated-straight-rail", 4, 0, {}), "back");
  assert.equal(fencePass("elevated-straight-rail", 4, 1, {}), "front");
  assert.equal(fencePass("rail-ramp", 4, 0, {}), "back");
  assert.equal(fencePass("rail-ramp", 4, 1, {}), "front");
  assert.equal(fencePass("rail-ramp", 12, 1, {}), "front");
  assert.equal(fencePass("rail-ramp", 0, 1, {}), "back");
  assert.equal(fencePass("rail-ramp", 4, 0, {
    fence_pictures: {back_fence_render_layer: "lower-object-above-shadow", front_fence_render_layer: "object"},
  }), "back");
  assert.equal(fencePass("rail-ramp", 4, 1, {
    fence_pictures: {back_fence_render_layer: "lower-object-above-shadow", front_fence_render_layer: "elevated-higher-object"},
  }), "front");
  assert.throws(() => fencePass("elevated-straight-rail", 0, 2, {}), RangeError);
});

test("verifyRenderedImage rejects bad dimensions/length and allows empty icons unless disallowed", async () => {
  assert.throws(() => verifyRenderedImage({width: 0, height: 0, data: new Uint8Array(0)}, 0));
  assert.throws(() => verifyRenderedImage({width: 4, height: 4, data: new Uint8Array(12)}, 4));
  assert.doesNotThrow(() => verifyRenderedImage({width: 2, height: 2, data: new Uint8Array(16)}, 2));
  assert.throws(() => verifyRenderedImage({width: 2, height: 2, data: new Uint8Array(16)}, 2, {allowEmpty: false}));

  const dir = await mkdtemp(join(tmpdir(), "asset-cache-gate-"));
  const cacheDir = await mkdtemp(join(tmpdir(), "asset-cache-store-"));
  try {
    const cache = await openCache({
      directory: dir,
      cacheDirectory: cacheDir,
      game: "2.1.25",
      mods: [{name: "base", version: "2.1.25"}],
    });
    await assert.rejects(
      cache.materialize({key: "a".repeat(64), size: 2}, async () => ({
        width: 2,
        height: 2,
        data: new Uint8Array(8), // truncated RGBA buffer
      })),
      /RGBA buffer length/,
    );
    assert.deepEqual(await readdir(join(cacheDir, "objects")), []);
    assert.deepEqual(await readdir(join(cacheDir, "recipes")), []);
  } finally {
    await rm(dir, {recursive: true, force: true});
    await rm(cacheDir, {recursive: true, force: true});
  }
});

test("entityPicture handles transport-belt, underground-belt, splitter, pipe, pipe-to-ground visualizations, and valve animations", () => {
  const belt = {
    type: "transport-belt",
    name: "transport-belt",
    belt_animation_set: {
      animation_set: {filename: "__base__/belt.png", size: 128, frame_count: 16, direction_count: 20, scale: 0.5},
      belt_reader: {filename: "__base__/reader.png", width: 64, height: 64},
    },
    connector_frame_sprites: {filename: "__base__/conn.png", width: 64, height: 64},
  };
  assert.deepEqual(entityDirections(belt), [0, 4, 8, 12]);
  assert.deepEqual([0, 4, 8, 12].map(d => entityPicture(belt, {direction: d}).layers[0].region.top), [256, 0, 384, 128]);
  assert.deepEqual(entityPicture(belt, {direction: 0}).gaps, []);

  // Custom row index override on belt_animation_set.
  const customBelt = {
    ...belt,
    belt_animation_set: {...belt.belt_animation_set, north_index: 6},
  };
  assert.equal(entityPicture(customBelt, {direction: 0}).layers[0].region.top, 5 * 128);

  // Check nonzero frame, full cycle length preservation, and parity with beltRegion.
  const beltF3 = entityPicture(belt, {direction: 0, frame: 3});
  assert.deepEqual(beltF3.gaps, []);
  assert.equal(beltF3.layers[0].frames, 16);
  assert.deepEqual(
    beltF3.layers[0].region,
    beltRegion(
      {rows: {north: 2}, frames: 16},
      {layout: {left: 0, top: 0, width: 128, height: 128, columns: 16, frames: 16}},
      "north",
      3,
    ),
  );

  // Wrapped line_length < frame_count and nonzero position.
  const wrappedBelt = {
    type: "transport-belt",
    name: "wrapped-belt",
    belt_animation_set: {
      animation_set: {
        filename: "__base__/belt-wrap.png",
        size: 64,
        position: [64, 32],
        frame_count: 32,
        line_length: 16,
        direction_count: 4,
        scale: 0.5,
      },
    },
  };
  const wrappedN = entityPicture(wrappedBelt, {direction: 0, frame: 19});
  assert.deepEqual(wrappedN.gaps, []);
  assert.equal(wrappedN.layers[0].frames, 32);
  assert.deepEqual(
    wrappedN.layers[0].region,
    beltRegion(
      {rows: {north: 2}, frames: 32},
      {layout: {left: 64, top: 32, width: 64, height: 64, columns: 16, frames: 32}},
      "north",
      19,
    ),
  );

  // Out-of-range <side>_index produces a gap instead of silently cropping past the sheet.
  const badIndexBelt = {
    ...belt,
    belt_animation_set: {...belt.belt_animation_set, north_index: 99},
  };
  assert.equal(entityPicture(badIndexBelt, {direction: 0}).gaps[0].reason, "invalid-geometry");

  const ug = {
    type: "underground-belt",
    name: "underground-belt",
    belt_animation_set: belt.belt_animation_set,
    structure: {
      direction_in: {sheet: {filename: "__base__/ug.png", width: 192, height: 192, y: 192, scale: 0.5}},
      direction_out: {sheet: {filename: "__base__/ug.png", width: 192, height: 192, y: 0, scale: 0.5}},
    },
    underground_sprite: {filename: "__base__/arrow.png", width: 64, height: 64},
  };
  assert.deepEqual(entityDirections(ug), [0, 4, 8, 12]);
  const ugEast = entityPicture(ug, {direction: 4});
  assert.deepEqual(ugEast.gaps, []);
  assert.equal(ugEast.layers.length, 2);
  assert.equal(ugEast.layers[0].renderLayer, "transport-belt");
  assert.equal(ugEast.layers[1].renderLayer, "object");
  assert.equal(ugEast.layers[1].region.left, 192);

  const splitter = {
    type: "splitter",
    name: "splitter",
    belt_animation_set: belt.belt_animation_set,
    structure: {
      north: {filename: "__base__/sp-n.png", width: 160, height: 70, frame_count: 32, line_length: 8, scale: 0.5},
      east: {filename: "__base__/sp-e.png", width: 90, height: 84, frame_count: 32, line_length: 8, scale: 0.5},
      south: {filename: "__base__/sp-s.png", width: 164, height: 64, frame_count: 32, line_length: 8, scale: 0.5},
      west: {filename: "__base__/sp-w.png", width: 90, height: 86, frame_count: 32, line_length: 8, scale: 0.5},
    },
    structure_patch: {
      north: {filename: "__core__/empty.png", width: 1, height: 1},
      east: {filename: "__base__/spp-e.png", width: 90, height: 104, frame_count: 32, line_length: 8, scale: 0.5},
      south: {filename: "__core__/empty.png", width: 1, height: 1},
      west: {filename: "__base__/spp-w.png", width: 90, height: 96, frame_count: 32, line_length: 8, scale: 0.5},
    },
  };
  assert.deepEqual(entityDirections(splitter), [0, 4, 8, 12]);
  const spNorth = entityPicture(splitter, {direction: 0});
  assert.deepEqual(spNorth.gaps, []);
  // Two belt lanes (half-tile left/right) + structure_patch + structure.
  assert.equal(spNorth.layers.length, 4);
  assert.deepEqual(
    spNorth.layers.filter(l => l.renderLayer === "transport-belt").map(l => l.shift),
    [[-0.5, 0], [0.5, 0]],
  );
  assert.equal(spNorth.layers.at(-1).filename, "__base__/sp-n.png");
  const spEast = entityPicture(splitter, {direction: 4});
  assert.deepEqual(
    spEast.layers.filter(l => l.renderLayer === "transport-belt").map(l => l.shift),
    [[0, -0.5], [0, 0.5]],
  );

  const pipe = {
    type: "pipe",
    name: "pipe",
    pictures: {
      straight_vertical_single: {filename: "__base__/p-single.png", width: 160, height: 160, scale: 0.5},
      cross: {filename: "__base__/p-cross.png", width: 128, height: 128, scale: 0.5},
      straight_vertical_visualization: {filename: "__base__/p-vis.png", width: 64, height: 64},
    },
  };
  assert.deepEqual(entityDirections(pipe), [0]);
  assert.equal(entityPicture(pipe).layers[0].filename, "__base__/p-single.png");
  assert.deepEqual(entityPicture(pipe).gaps, []);
  assert.equal(entityPicture(pipe, {pipePicture: "cross"}).layers[0].filename, "__base__/p-cross.png");
  assert.equal(entityPicture(pipe, /** @type {any} */ ({pipePicture: "bogus"})).gaps[0].reason, "invalid-state");

  // Missing requested pipe picture reports only missing-graphics without noisy leftover gaps.
  const missingPipe = entityPicture(pipe, {pipePicture: "t_up"});
  assert.deepEqual(missingPipe.gaps, [{path: "pictures.t_up", reason: "missing-graphics"}]);

  // Delegated machines strip valid pipePicture and reject invalid values.
  const asm = {
    type: "assembling-machine",
    name: "asm",
    graphics_set: {animation: {filename: "__base__/asm.png", width: 64, height: 64, scale: 0.5}},
  };
  assert.deepEqual(entityPicture(asm, {pipePicture: "cross"}).gaps, []);
  assert.equal(entityPicture(asm, /** @type {any} */ ({pipePicture: "bogus"})).gaps[0].reason, "invalid-state");

  const duct = {
    type: "pipe-to-ground",
    name: "duct-underground",
    pictures: {
      north: {filename: "__mod__/d-n.png", width: 64, height: 64, scale: 0.5},
      east: {filename: "__mod__/d-e.png", width: 64, height: 64, scale: 0.5},
      south: {filename: "__mod__/d-s.png", width: 64, height: 64, scale: 0.5},
      west: {filename: "__mod__/d-w.png", width: 64, height: 64, scale: 0.5},
    },
    visualization: {north: {filename: "__mod__/v.png", width: 64, height: 64}},
    disabled_visualization: {north: {filename: "__mod__/dv.png", width: 64, height: 64}},
  };
  const ductPic = entityPicture(duct, {direction: 0});
  assert.deepEqual(ductPic.gaps, []);
  assert.ok(ductPic.excluded.some(e => e.path === "visualization" && e.reason === "interface"));
  assert.ok(ductPic.excluded.some(e => e.path === "disabled_visualization" && e.reason === "interface"));

  const valve = {
    type: "valve",
    name: "check-valve",
    animations: {
      north: {filename: "__mod__/v-n.png", width: 64, height: 64, frame_count: 1, scale: 0.5},
      east: {filename: "__mod__/v-e.png", width: 64, height: 64, frame_count: 1, scale: 0.5},
      south: {filename: "__mod__/v-s.png", width: 64, height: 64, frame_count: 1, scale: 0.5},
      west: {filename: "__mod__/v-w.png", width: 64, height: 64, frame_count: 1, scale: 0.5},
    },
  };
  assert.deepEqual(entityDirections(valve), [0, 4, 8, 12]);
  const valveEast = entityPicture(valve, {direction: 4});
  assert.deepEqual(valveEast.gaps, []);
  assert.equal(valveEast.layers[0].filename, "__mod__/v-e.png");

  // entityDirections covers ground rails, elevated rails, transitions, signals, and rolling stock.
  assert.deepEqual(entityDirections({type: "straight-rail"}), [0, 2, 4, 6]);
  assert.deepEqual(entityDirections({type: "elevated-half-diagonal-rail"}), [0, 2, 4, 6]);
  assert.deepEqual(entityDirections({type: "curved-rail-a"}), [0, 2, 4, 6, 8, 10, 12, 14]);
  assert.deepEqual(entityDirections({type: "rail-support", graphics_set: {structure: {layers: []}}}), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(entityDirections({type: "rail-ramp"}), [0, 4, 8, 12]);
  assert.equal(entityDirections({type: "rail-signal"}).length, 16);
  assert.deepEqual(entityDirections({type: "locomotive"}), [0, 2, 4, 6, 8, 10, 12, 14]);

  // pipeSides convenience resolves the matching pipe connection key and rejects conflicting options.
  const pipeSidesPic = entityPicture(pipe, {pipeSides: {north: true, east: true, south: true, west: true}});
  assert.deepEqual(pipeSidesPic.gaps, []);
  assert.equal(pipeSidesPic.layers[0].filename, "__base__/p-cross.png");
  assert.equal(entityPicture(pipe, {pipePicture: "cross", pipeSides: {north: false, east: false, south: false, west: false}}).gaps[0].reason, "invalid-options");

  // connections: "all-open" opens all fluid ports in a single call without double-probing.
  const fluidAsm = {
    type: "assembling-machine",
    name: "chem",
    graphics_set: {animation: {filename: "__base__/chem.png", width: 64, height: 64, frame_count: 1, scale: 0.5}},
    fluid_boxes: [{
      pipe_connections: [{direction: 0, position: [0, -1]}],
      pipe_covers: {
        north: {filename: "__base__/cov-n.png", width: 32, height: 32, scale: 0.5},
        east: {filename: "__base__/cov-e.png", width: 32, height: 32, scale: 0.5},
        south: {filename: "__base__/cov-s.png", width: 32, height: 32, scale: 0.5},
        west: {filename: "__base__/cov-w.png", width: 32, height: 32, scale: 0.5},
      },
    }],
  };
  const openPic = entityPicture(fluidAsm, {direction: 0, connections: "all-open"});
  assert.deepEqual(openPic.gaps, []);
  assert.equal(openPic.connections.length, 1);
  assert.equal(openPic.connections[0].state, "open");
  assert.ok(openPic.layers.some(l => l.filename === "__base__/cov-n.png"));

  // fusion-generator supports connections: "all-open" without unknown-connection gaps on plasma inlets.
  const fusionGen = {
    type: "fusion-generator",
    name: "fusion-generator",
    graphics_set: {
      north_graphics_set: {
        animation: {filename: "__sa__/fg-n.png", width: 64, height: 64, frame_count: 1, scale: 0.5},
        fluid_input_graphics: [{sprite: {filename: "__sa__/inlet.png", width: 32, height: 32, scale: 0.5}}],
      },
    },
    input_fluid_box: {pipe_connections: [{direction: 0, position: [0, -1]}]},
  };
  const fgOpen = entityPicture(fusionGen, {direction: 0, connections: "all-open"});
  assert.deepEqual(fgOpen.gaps, []);
  assert.equal(fgOpen.layers.length, 1);
  assert.ok(fgOpen.excluded.some(e => e.path === "graphics_set.north_graphics_set.fluid_input_graphics[0]" && e.reason === "connections"));
});

test("underground-belt handles missing belt_animation_set, beltType/sideLoading, and underground_remove_belts_sprite", () => {
  const ug = {
    type: "underground-belt",
    name: "express-underground-belt",
    belt_animation_set: {
      animation_set: {filename: "__base__/belt.png", width: 128, height: 128, frame_count: 16, direction_count: 20, scale: 0.5},
      north_index: 3, east_index: 1, south_index: 4, west_index: 2,
    },
    structure: {
      direction_in: {sheet: {filename: "__base__/ug-in.png", width: 192, height: 192, scale: 0.5}},
      direction_out: {sheet: {filename: "__base__/ug-out.png", width: 192, height: 192, scale: 0.5}},
      direction_in_side_loading: {sheet: {filename: "__base__/ug-in-sl.png", width: 192, height: 192, scale: 0.5}},
      direction_out_side_loading: {sheet: {filename: "__base__/ug-out-sl.png", width: 192, height: 192, scale: 0.5}},
    },
    underground_remove_belts_sprite: {filename: "__core__/remove.png", width: 64, height: 64},
  };
  const out = entityPicture(ug, {direction: 0, beltType: "output", sideLoading: true});
  assert.deepEqual(out.gaps, []);
  assert.ok(out.layers.some(l => l.filename === "__base__/ug-out-sl.png"));
  assert.ok(out.excluded.some(e => e.path === "underground_remove_belts_sprite" && e.reason === "interface"));
  assert.ok(out.excluded.some(e => e.path === "structure.direction_in" && e.reason === "state"));

  const noBelt = {...ug, belt_animation_set: undefined};
  assert.ok(entityPicture(noBelt, {direction: 0}).gaps.some(g => g.path === "belt_animation_set" && g.reason === "missing-graphics"));
});

test("pipe-to-ground underground_sprite, fulgoran lightning-attractor, heat-pipe, and land-mine", () => {
  const duct = {
    type: "pipe-to-ground",
    name: "duct-underground",
    pictures: {
      north: {filename: "__mod__/d-n.png", width: 64, height: 64, scale: 0.5},
      east: {filename: "__mod__/d-e.png", width: 64, height: 64, scale: 0.5},
      south: {filename: "__mod__/d-s.png", width: 64, height: 64, scale: 0.5},
      west: {filename: "__mod__/d-w.png", width: 64, height: 64, scale: 0.5},
    },
    underground_sprite: {filename: "__core__/arrow.png", width: 64, height: 64},
    fluid_box: {pipe_connections: [{direction: 0, position: [0, 0]}]},
  };
  const ductDirect = entityPicture(duct, {direction: 0});
  assert.deepEqual(ductDirect.gaps, []);
  assert.ok(ductDirect.excluded.some(e => e.path === "underground_sprite" && e.reason === "interface"));
  const ductConn = entityPicture(duct, {direction: 0, connections: {"fluid_box.pipe_connections[0]": "open"}});
  assert.deepEqual(ductConn.gaps, []);
  assert.ok(ductConn.excluded.some(e => e.path === "underground_sprite" && e.reason === "interface"));

  const fulgoran = {
    type: "lightning-attractor",
    name: "fulgoran-ruin-attractor",
    chargable_graphics: {charge_animation: {filename: "__sa__/charge.png", width: 64, height: 64}},
    stateless_visualisation: {
      period: 0,
      animation: {sheet: {filename: "__sa__/ruin.png", width: 448, height: 384, variation_count: 4, line_length: 4, frame_count: 1, scale: 0.5}},
    },
  };
  const ruin = entityPicture(fulgoran, {variation: 2});
  assert.deepEqual(ruin.gaps, []);
  assert.equal(ruin.layers.length, 1);
  assert.deepEqual(ruin.layers[0].region, {left: 896, top: 0, width: 448, height: 384});

  const heatPipe = {
    type: "heat-pipe",
    name: "heat-pipe",
    connection_sprites: {
      single: [{filename: "__base__/hp-single.png", width: 64, height: 64, scale: 0.5}],
      cross: [{filename: "__base__/hp-cross.png", width: 64, height: 64, scale: 0.5}],
    },
    heat_glow_sprites: {single: [{filename: "__base__/hp-glow.png", width: 64, height: 64, scale: 0.5}]},
  };
  assert.equal(heatPipePictures.length, 16);
  assert.deepEqual(entityDirections(heatPipe), [0]);
  const hpSingle = entityPicture(heatPipe);
  assert.deepEqual(hpSingle.gaps, []);
  assert.equal(hpSingle.layers[0].filename, "__base__/hp-single.png");
  assert.ok(hpSingle.excluded.some(e => e.path === "heat_glow_sprites" && e.reason === "activity"));
  assert.equal(entityPicture(heatPipe, {heatPipePicture: "cross"}).layers[0].filename, "__base__/hp-cross.png");
  assert.equal(entityPicture(heatPipe, {heatPipePicture: "t_up"}).gaps[0].reason, "missing-graphics");

  const mine = {
    type: "land-mine",
    name: "land-mine",
    picture_safe: {filename: "__base__/mine-safe.png", width: 64, height: 64, scale: 0.5},
    picture_set: {filename: "__base__/mine-set.png", width: 64, height: 64, scale: 0.5},
    picture_set_enemy: {filename: "__base__/mine-enemy.png", width: 32, height: 32},
  };
  assert.deepEqual(entityDirections(mine), [0]);
  const armed = entityPicture(mine);
  assert.deepEqual(armed.gaps, []);
  assert.equal(armed.layers[0].filename, "__base__/mine-set.png");
  assert.ok(armed.excluded.some(e => e.path === "picture_safe" && e.reason === "state"));
  const safeMine = entityPicture(mine, {safe: true});
  assert.deepEqual(safeMine.gaps, []);
  assert.equal(safeMine.layers[0].filename, "__base__/mine-safe.png");
});

test("pickSpriteCell covers stripes, filenames/lines_per_file, and unsupported-layout gaps", () => {
  const stripeCell = pickSpriteCell({
    width: 64, height: 64, direction_count: 4, frame_count: 2,
    stripes: [
      {filename: "__mod__/s0.png", width_in_frames: 2, height_in_frames: 2},
      {filename: "__mod__/s1.png", width_in_frames: 2, height_in_frames: 2, x: 10, y: 20},
    ],
  }, {rowIndex: 2, frame: 1});
  assert.deepEqual(stripeCell, {filename: "__mod__/s1.png", region: {left: 74, top: 20, width: 64, height: 64}, frames: 2});

  const multiFile = pickSpriteCell({
    width: 32, height: 32, direction_count: 4, frame_count: 2, line_length: 2, lines_per_file: 2,
    filenames: ["__mod__/f0.png", "__mod__/f1.png"],
  }, {rowIndex: 3, frame: 1});
  assert.deepEqual(multiFile, {filename: "__mod__/f1.png", region: {left: 32, top: 32, width: 32, height: 32}, frames: 2});

  assert.equal(pickSpriteCell({
    filename: "__mod__/b.png", width: 64, height: 64, direction_count: 4, frame_count: 4, run_mode: "backward",
  }, {rowIndex: 0}), "unsupported-layout");
  assert.equal(pickSpriteCell({
    filename: "__mod__/b.png", width: 64, height: 64, direction_count: 4, frame_count: 4, frame_sequence: [1, 2],
  }, {rowIndex: 0}), "unsupported-layout");
});
