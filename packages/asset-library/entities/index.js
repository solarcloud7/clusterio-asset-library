// Universal consumer-agnostic entity picture selector driven solely by a resolved Factorio prototype.
import {pictureBounds} from "../images/layers.js";
import {natural} from "../machines/frames.js";
import {machineDirections, machinePicture} from "../machines/index.js";
import {hasArt, leftovers} from "../machines/leftovers.js";
import {drawing, flag, optionGaps} from "../machines/options.js";
import {entityOrder} from "../machines/order.js";
import {pipePicture, pipePictures} from "../pipes/index.js";
import {
  cardinalDirections,
  createCollector,
  directionKeyKind,
  eightWayDirections,
  maxDirectionCount,
  record,
  sixteenDirections,
} from "./rotated.js";

export {pictureBounds} from "../images/layers.js";
export const entityRuleVersion = 1;

const directMachineTypes = new Set([
  "reactor",
  "lab",
  "generator",
  "boiler",
  "burner-generator",
  "rocket-silo",
  "agricultural-tower",
  "beacon",
  "thruster",
]);

const specializedTypes = new Set([
  "solar-panel",
  "accumulator",
  "lightning-attractor",
  "lamp",
  "programmable-speaker",
  "power-switch",
  "logistic-container",
  "arithmetic-combinator",
  "decider-combinator",
  "constant-combinator",
  "selector-combinator",
  "display-panel",
  "storage-tank",
  "pump",
  "wall",
  "gate",
  "train-stop",
  "electric-pole",
  "radar",
  "construction-robot",
  "logistic-robot",
  "combat-robot",
  "ammo-turret",
  "electric-turret",
  "fluid-turret",
  "artillery-turret",
  "car",
  "roboport",
  "inserter",
  "cargo-landing-pad",
  "cargo-bay",
  "transport-belt",
  "underground-belt",
  "splitter",
  "pipe",
  "infinity-pipe",
  "heat-pipe",
  "land-mine",
]);

export const heatPipePictures = Object.freeze([
  "single", "straight_vertical", "straight_horizontal",
  "corner_right_up", "corner_left_up", "corner_right_down", "corner_left_down",
  "t_up", "t_down", "t_right", "t_left", "cross",
  "ending_up", "ending_down", "ending_right", "ending_left",
]);

const commonIndirectExclusions = [
  ["icon", "icon"],
  ["icons", "icon"],
  ["out_of_ammo_alert_icon", "interface"],
  ["water_reflection", "reflection"],
  ["radius_visualisation_picture", "interface"],
  ["placeable_position_visualization", "interface"],
  ["visualization", "interface"],
  ["disabled_visualization", "interface"],
  ["underground_sprite", "interface"],
  ["circuit_connector", "connections"],
  ["circuit_connector_flipped", "connections"],
  ["fluid_box", "connections"],
  ["input_fluid_box", "connections"],
  ["output_fluid_box", "connections"],
  ["fluid_boxes", "connections"],
  ["frozen_patch", "frozen"],
  ["integration_patch", "ground-effect"],
];

function excludeIfArt(proto, c, pairs) {
  for (const [key, reason] of pairs) {
    const alreadyDrawn = c.layers.some(l => l.path === key || l.path.startsWith(key + ".") || l.path.startsWith(key + "["));
    if (!alreadyDrawn && Object.hasOwn(proto, key) && hasArt(proto[key])) c.exclude(key, reason);
  }
}

function finalize(c) {
  return {
    layers: entityOrder(c.layers),
    bounds: pictureBounds(c.layers),
    gaps: c.gaps,
    excluded: c.excluded,
  };
}

function shouldDelegateToMachines(proto, options) {
  if (!record(proto)) return false;
  const type = proto.type;
  if (directMachineTypes.has(type)) return true;
  // Named 8-way folded turrets (e.g. railgun-turret) keep proven machinePicture parity.
  if (type === "ammo-turret" && directionKeyKind(proto.folded_animation) === "8-way") return true;
  // When caller requests fluid connection rendering on tanks/pumps/pipes, delegate directly to machines.
  if (options.connections !== undefined && (type === "storage-tank" || type === "pump" || type === "pipe-to-ground" || type === "valve")) {
    return true;
  }
  if (specializedTypes.has(type)) return false;
  return proto.graphics_set !== undefined;
}

const fourWayPicturesTypes = new Set(["pipe-to-ground", "electric-energy-interface", "storage-tank", "valve"]);

function genericArtworkField(proto) {
  if (proto.picture) {
    const isVarSheet = Array.isArray(proto.picture) || Boolean(proto.picture?.sheet?.variation_count > 1);
    return {key: "picture", node: proto.picture, variationList: isVarSheet};
  }
  if (proto.pictures) {
    return {key: "pictures", node: proto.pictures, variationList: !fourWayPicturesTypes.has(proto.type)};
  }
  if (proto.sprites) return {key: "sprites", node: proto.sprites, variationList: false};
  if (proto.animation) return {key: "animation", node: proto.animation, variationList: false, frame: 0};
  if (proto.animations && proto.type === "valve") return {key: "animations", node: proto.animations, variationList: false, frame: 0};
  return null;
}

const railHalfDirections = Object.freeze([0, 2, 4, 6]);
const supportDirections = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7]);
const validPipeSides = value => record(value) && ["north", "east", "south", "west"].every(k => typeof value[k] === "boolean");

/**
 * Determine the canonical direction list to inspect for a prototype.
 * Note: rail, transition, signal, and vehicle types return the canonical headings for their
 * specialized selectors (for example, `rail-support` returns 8-way headings `[0..7]` for
 * `transitionLayers()`, whereas `entityPicture()` delegates `graphics_set` entities to 4-way
 * machine headings).
 */
export function entityDirections(prototype) {
  if (!record(prototype)) return [0];
  const type = prototype.type;
  switch (type) {
    case "straight-rail":
    case "half-diagonal-rail":
    case "elevated-straight-rail":
    case "elevated-half-diagonal-rail":
      return railHalfDirections;
    case "curved-rail-a":
    case "curved-rail-b":
    case "elevated-curved-rail-a":
    case "elevated-curved-rail-b":
    case "locomotive":
    case "cargo-wagon":
    case "fluid-wagon":
    case "artillery-wagon":
    case "infinity-cargo-wagon":
      return eightWayDirections;
    case "rail-support":
      return supportDirections;
    case "rail-ramp":
      return cardinalDirections;
    case "rail-signal":
    case "rail-chain-signal":
      return sixteenDirections;
  }
  if (directMachineTypes.has(type) || (!specializedTypes.has(type) && prototype.graphics_set !== undefined)) {
    return machineDirections(prototype);
  }
  switch (type) {
    case "solar-panel":
    case "accumulator":
    case "lightning-attractor":
    case "lamp":
    case "programmable-speaker":
    case "power-switch":
    case "logistic-container":
    case "roboport":
    case "cargo-landing-pad":
    case "cargo-bay":
    case "wall":
    case "pipe":
    case "infinity-pipe":
    case "heat-pipe":
    case "land-mine":
      return [0];
    case "arithmetic-combinator":
    case "decider-combinator":
    case "constant-combinator":
    case "selector-combinator":
    case "display-panel":
    case "storage-tank":
    case "pump":
    case "gate":
    case "train-stop":
    case "inserter":
    case "electric-pole":
    case "transport-belt":
    case "underground-belt":
    case "splitter":
      return cardinalDirections;
    case "construction-robot":
    case "logistic-robot":
    case "combat-robot":
      return maxDirectionCount(prototype.idle) >= 16 ? sixteenDirections : eightWayDirections;
    case "radar":
    case "artillery-turret":
    case "car":
      return eightWayDirections;
    case "ammo-turret":
    case "electric-turret":
    case "fluid-turret": {
      if (directionKeyKind(prototype.folded_animation) === "8-way") return eightWayDirections;
      if (maxDirectionCount(prototype.folded_animation) >= 16) return eightWayDirections;
      return cardinalDirections;
    }
    default: {
      const field = genericArtworkField(prototype);
      if (field) {
        const kind = directionKeyKind(field.node);
        if (kind === "8-way") return eightWayDirections;
        if (kind === "4-way") return cardinalDirections;
        if (!field.variationList && record(field.node) && (Object.hasOwn(field.node, "sheet") || Object.hasOwn(field.node, "sheets"))) {
          return cardinalDirections;
        }
      }
      if (maxDirectionCount(prototype) >= 16) return eightWayDirections;
      return [0];
    }
  }
}

const entityOptionRules = {
  ...drawing,
  direction: [value => natural(value) && value < 16, "invalid-direction"],
  variation: [natural, "invalid-frame"],
  frame: [natural, "invalid-frame"],
  ghost: [flag, "invalid-flag"],
  pipePicture: [value => typeof value === "string" && pipePictures.includes(/** @type {any} */ (value)), "invalid-state"],
  pipeSides: [validPipeSides, "invalid-state"],
  heatPipePicture: [value => typeof value === "string" && heatPipePictures.includes(/** @type {any} */ (value)), "invalid-state"],
  beltType: [value => value === "input" || value === "output", "invalid-state"],
  sideLoading: [flag, "invalid-flag"],
  safe: [flag, "invalid-flag"],
  connections: [value => value === "all-open" || (value !== null && typeof value === "object" && !Array.isArray(value)), "invalid-connections"],
};

const beltSideByDir = {0: "north", 4: "east", 8: "south", 12: "west"};
const beltDefaultRow1 = {east: 1, west: 2, north: 3, south: 4};

function visitBeltAnimationSet(c, set, direction, path, {renderLayer = "transport-belt", offset = [0, 0], excludeExtras = true} = {}) {
  if (!record(set) || !record(set.animation_set)) return c.gap(path, "missing-graphics");
  const side = beltSideByDir[direction] ?? "north";
  const rawIndex = Object.hasOwn(set, `${side}_index`) ? set[`${side}_index`] : beltDefaultRow1[side];
  if (!Number.isSafeInteger(rawIndex) || rawIndex < 1) return c.gap(`${path}.${side}_index`, "invalid-geometry");
  const row0 = rawIndex - 1;
  const anim = set.animation_set;
  const layers = Array.isArray(anim.layers) ? anim.layers : [anim];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    const layerPath = Array.isArray(anim.layers) ? `${path}.animation_set.layers[${i}]` : `${path}.animation_set`;
    if (!record(layer)) { c.gap(layerPath, "unsupported-layer"); continue; }
    // Keep ctx.frame undefined so layer.frames retains the full animation cycle length.
    c.place(layer, layerPath, {renderLayer, offset, rowIndex: row0});
  }
  if (excludeExtras) {
    for (const extra of ["belt_reader", "frozen_patch"]) {
      if (Object.hasOwn(set, extra) && hasArt(set[extra])) {
        c.exclude(`${path}.${extra}`, extra === "frozen_patch" ? "frozen" : "interface");
      }
    }
  }
}

function selectEntity(proto, options) {
  const optGaps = optionGaps(options, entityOptionRules);
  if (optGaps.length) {
    return {layers: [], bounds: null, gaps: optGaps, excluded: []};
  }
  const direction = options.direction ?? 0;
  const allowedDirs = entityDirections(proto);
  if (!allowedDirs.includes(direction)) {
    return {layers: [], bounds: null, gaps: [{path: "direction", reason: "invalid-direction"}], excluded: []};
  }
  const frame = options.frame ?? 0;
  const variation = options.variation ?? 0;
  const c = createCollector({
    direction,
    frame,
    variation,
    pixelsPerTile: options.pixelsPerTile ?? 64,
    roles: options.roles ?? ["body", "glow"],
  });
  const type = proto.type;

  switch (type) {
    case "solar-panel":
      c.visit(proto.picture, "picture", {variationList: true});
      if (proto.overlay) c.visit(proto.overlay, "overlay", {order: 1, variationList: true});
      break;
    case "accumulator":
    case "lightning-attractor": {
      const hasChargePic = record(proto.chargable_graphics) && proto.chargable_graphics.picture !== undefined;
      if (record(proto.chargable_graphics)) {
        if (hasChargePic) c.visit(proto.chargable_graphics.picture, "chargable_graphics.picture");
        for (const [k, reason] of [["charge_animation", "activity"], ["discharge_animation", "activity"], ["charge_light", "light-source"], ["discharge_light", "light-source"]]) {
          if (Object.hasOwn(proto.chargable_graphics, k) && hasArt(proto.chargable_graphics[k])) {
            c.exclude("chargable_graphics." + k, reason);
          }
        }
      } else if (type === "accumulator" || !proto.stateless_visualisation) {
        c.gap("chargable_graphics", "missing-graphics");
      }
      if (!hasChargePic && type === "lightning-attractor" && proto.stateless_visualisation) {
        const sv = proto.stateless_visualisation;
        const entries = Array.isArray(sv) ? sv : [sv];
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const path = Array.isArray(sv) ? `stateless_visualisation[${i}]` : "stateless_visualisation";
          if (!record(entry)) continue;
          if ((entry.period ?? 0) === 0 && entry.animation) {
            const isVarSheet = Array.isArray(entry.animation) || Boolean(entry.animation?.sheet?.variation_count > 1);
            c.visit(entry.animation, path + ".animation", {frame: 0, variationList: isVarSheet});
          } else if (hasArt(entry)) {
            c.exclude(path, "activity");
          }
        }
      } else {
        excludeIfArt(proto, c, [["stateless_visualisation", "activity"]]);
      }
      break;
    }
    case "lamp":
      c.visit(proto.picture_off, "picture_off");
      excludeIfArt(proto, c, [["picture_on", "activity"], ["light", "light-source"], ["light_when_colored", "light-source"]]);
      break;
    case "programmable-speaker":
      c.visit(proto.sprite, "sprite");
      break;
    case "power-switch":
      c.visit(proto.power_on_animation, "power_on_animation", {frame: 0});
      if (proto.led_off) c.visit(proto.led_off, "led_off", {order: 1});
      excludeIfArt(proto, c, [["overlay_start", "activity"], ["overlay_loop", "activity"], ["led_on", "activity"]]);
      break;
    case "logistic-container":
      if (record(proto.robot_door) && proto.robot_door.animation) {
        c.visit(proto.robot_door.animation, "robot_door.animation", {frame: 0});
      } else if (proto.animation) {
        c.visit(proto.animation, "animation", {frame: 0});
      } else if (proto.picture) {
        c.visit(proto.picture, "picture");
      } else {
        c.gap("robot_door.animation", "missing-graphics");
      }
      break;
    case "arithmetic-combinator":
    case "decider-combinator":
    case "constant-combinator":
    case "selector-combinator":
    case "display-panel": {
      c.visit(proto.sprites, "sprites");
      const defaultSymbol = type === "arithmetic-combinator"
        ? "multiply_symbol_sprites"
        : type === "decider-combinator"
          ? "less_symbol_sprites"
          : type === "selector-combinator"
            ? "max_symbol_sprites"
            : null;
      if (defaultSymbol && proto[defaultSymbol]) {
        c.visit(proto[defaultSymbol], defaultSymbol, {order: 1});
      }
      for (const [key, val] of Object.entries(proto)) {
        if (key === defaultSymbol) continue;
        if (key === "activity_led_sprites" || key.endsWith("_symbol_sprites") || key === "stack_size_sprites" || key === "rocket_capacity_sprites") {
          if (hasArt(val)) c.exclude(key, "activity");
        }
      }
      excludeIfArt(proto, c, [["screen_light", "light-source"], ["activity_led_light", "light-source"]]);
      break;
    }
    case "storage-tank": {
      if (record(proto.pictures)) {
        // Sprite4Way sheets automatically cycle frames (2-frame N/S+E/W or 4-frame N/E/S/W).
        c.visit(proto.pictures.picture, "pictures.picture");
        for (const [k, reason] of [["fluid_background", "fluid"], ["window_background", "fluid"], ["flow_sprite", "fluid"], ["gas_flow", "fluid"], ["frozen_patch", "frozen"]]) {
          if (Object.hasOwn(proto.pictures, k) && hasArt(proto.pictures[k])) {
            c.exclude("pictures." + k, reason);
          }
        }
      } else {
        c.gap("pictures", "missing-graphics");
      }
      break;
    }
    case "pump":
      c.visit(proto.animations, "animations", {frame: 0});
      excludeIfArt(proto, c, [["fluid_animation", "fluid"], ["glass_pictures", "fluid"], ["wagon_connection_graphics", "connections"]]);
      break;
    case "wall":
      if (record(proto.pictures)) {
        c.visit(proto.pictures.single, "pictures.single", {variationList: true});
        for (const k of Object.keys(proto.pictures)) {
          if (k !== "single" && hasArt(proto.pictures[k])) c.exclude("pictures." + k, "connections");
        }
      } else {
        c.gap("pictures", "missing-graphics");
      }
      excludeIfArt(proto, c, [
        ["connected_gate_visualization", "interface"],
        ["wall_diode_green", "activity"],
        ["wall_diode_red", "activity"],
      ]);
      break;
    case "gate": {
      const vertical = direction % 8 === 0;
      const activeKey = vertical ? "vertical_animation" : "horizontal_animation";
      const inactiveKey = vertical ? "horizontal_animation" : "vertical_animation";
      c.visit(proto[activeKey], activeKey, {frame: 0});
      excludeIfArt(proto, c, [
        [inactiveKey, "direction"],
        ["wall_patch", "connections"],
        ["horizontal_rail_animation_left", "connections"],
        ["horizontal_rail_animation_right", "connections"],
        ["vertical_rail_animation_left", "connections"],
        ["vertical_rail_animation_right", "connections"],
        ["vertical_rail_base", "connections"],
        ["horizontal_rail_base", "connections"],
      ]);
      break;
    }
    case "train-stop":
      c.visit(proto.animations, "animations", {frame: 0});
      if (proto.top_animations) c.visit(proto.top_animations, "top_animations", {frame: 0, renderLayer: "train-stop-top"});
      excludeIfArt(proto, c, [["rail_overlay_animations", "connections"], ["light1", "light-source"], ["light2", "light-source"]]);
      break;
    case "electric-pole":
      c.visit(proto.pictures, "pictures");
      break;
    case "radar":
      if (proto.integration_patch) {
        c.visit(proto.integration_patch, "integration_patch", {renderLayer: "lower-object"});
      }
      c.visit(proto.pictures, "pictures");
      break;
    case "construction-robot":
    case "logistic-robot":
    case "combat-robot":
      c.visit(proto.idle, "idle", {frame: 0});
      excludeIfArt(proto, c, [
        ["in_motion", "activity"],
        ["idle_with_cargo", "activity"],
        ["in_motion_with_cargo", "activity"],
        ["working", "activity"],
        ["shadow_idle", "shadow"],
        ["shadow_in_motion", "shadow"],
        ["shadow_idle_with_cargo", "shadow"],
        ["shadow_in_motion_with_cargo", "shadow"],
        ["shadow_working", "shadow"],
        ["sparks", "activity"],
        ["smoke", "activity"],
      ]);
      break;
    case "ammo-turret":
    case "electric-turret":
    case "fluid-turret": {
      if (record(proto.graphics_set)) {
        if (proto.graphics_set.base_visualisation) {
          const bv = proto.graphics_set.base_visualisation;
          const entries = Array.isArray(bv) ? bv : [bv];
          for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            const path = Array.isArray(bv)
              ? `graphics_set.base_visualisation[${i}]`
              : "graphics_set.base_visualisation";
            if (!record(entry)) continue;
            if (entry.draw_when_no_energy === false) {
              c.exclude(path, "activity");
              continue;
            }
            c.visit(entry.animation ?? entry, path + (entry.animation ? ".animation" : ""), {
              frame: 0,
              renderLayer: entry.render_layer ?? "lower-object",
              order: entry.secondary_draw_order ?? 0,
            });
          }
        }
        if (Object.hasOwn(proto.graphics_set, "water_reflection") && hasArt(proto.graphics_set.water_reflection)) {
          c.exclude("graphics_set.water_reflection", "reflection");
        }
      }
      const effect = proto.special_effect;
      const uncharged = effect?.type === "mask-by-circle" && effect.min_radius === 0;
      if (proto.folded_animation) {
        c.visit(proto.folded_animation, "folded_animation", {
          frame: 0,
          uncharged,
          renderLayer: proto.gun_animation_render_layer ?? "object",
          order: proto.gun_animation_secondary_draw_order ?? 0,
        });
      } else {
        c.gap("folded_animation", "missing-body");
      }
      excludeIfArt(proto, c, [
        ["preparing_animation", "activity"],
        ["prepared_animation", "activity"],
        ["starting_attack_animation", "activity"],
        ["attacking_animation", "activity"],
        ["ending_attack_animation", "activity"],
        ["folding_animation", "activity"],
        ["energy_glow_animation", "activity"],
        ["resource_indicator_animation", "activity"],
        ["not_enough_fuel_indicator_picture", "interface"],
        ["enough_fuel_indicator_picture", "interface"],
        ["muzzle_animation", "activity"],
        ["muzzle_light", "light-source"],
      ]);
      break;
    }
    case "artillery-turret": {
      const rawShift = proto.cannon_base_shift;
      let shift3 = [0, 0, 0];
      if (rawShift !== undefined) {
        if (Array.isArray(rawShift) && rawShift.length >= 2 && rawShift.slice(0, 3).every(n => Number.isFinite(n))) {
          shift3 = [rawShift[0], rawShift[1], rawShift[2] ?? 0];
        } else if (record(rawShift) && Number.isFinite(rawShift.x) && Number.isFinite(rawShift.y) && (rawShift.z === undefined || Number.isFinite(rawShift.z))) {
          shift3 = [rawShift.x, rawShift.y, rawShift.z ?? 0];
        } else {
          c.gap("cannon_base_shift", "invalid-transform");
        }
      }
      const baseOffset = [shift3[0], shift3[1] - shift3[2] * Math.SQRT1_2];
      c.visit(proto.base_picture, "base_picture", {renderLayer: proto.base_picture_render_layer ?? "lower-object", frame: 0});
      if (proto.cannon_barrel_pictures) c.visit(proto.cannon_barrel_pictures, "cannon_barrel_pictures", {frame: 0, order: 1, offset: baseOffset});
      if (proto.cannon_base_pictures) c.visit(proto.cannon_base_pictures, "cannon_base_pictures", {frame: 0, order: 2, offset: baseOffset});
      break;
    }
    case "car":
      c.visit(proto.animation, "animation", {frame: 0});
      if (proto.turret_animation) c.visit(proto.turret_animation, "turret_animation", {frame: 0, order: 1});
      excludeIfArt(proto, c, [["light", "light-source"], ["light_animation", "light-source"]]);
      break;
    case "roboport":
      c.visit(proto.base, "base");
      if (proto.base_patch) c.visit(proto.base_patch, "base_patch", {order: 1});
      if (proto.door_animation_up) c.visit(proto.door_animation_up, "door_animation_up", {frame: 0, order: 2});
      if (proto.door_animation_down) c.visit(proto.door_animation_down, "door_animation_down", {frame: 0, order: 2});
      if (proto.base_animation) c.visit(proto.base_animation, "base_animation", {frame: 0, order: 3});
      excludeIfArt(proto, c, [["recharging_animation", "activity"], ["recharging_light", "light-source"]]);
      break;
    case "inserter":
      // inserter-platform.png sheet columns are ordered south (0), west (1), north (2), east (3).
      // sheetOffset applies only inside sheet/sheets, never to plain or named-side sprites.
      c.visit(proto.platform_picture, "platform_picture", {sheetOffset: 2, frame: 0});
      excludeIfArt(proto, c, [
        ["hand_base_picture", "activity"],
        ["hand_closed_picture", "activity"],
        ["hand_open_picture", "activity"],
        ["hand_base_shadow", "shadow"],
        ["hand_closed_shadow", "shadow"],
        ["hand_open_shadow", "shadow"],
        ["hand_base_frozen", "frozen"],
        ["hand_closed_frozen", "frozen"],
        ["hand_open_frozen", "frozen"],
        ["platform_frozen", "frozen"],
      ]);
      break;
    case "transport-belt":
      visitBeltAnimationSet(c, proto.belt_animation_set, direction, "belt_animation_set");
      excludeIfArt(proto, c, [["connector_frame_sprites", "connections"]]);
      break;
    case "underground-belt": {
      if (proto.belt_animation_set) {
        visitBeltAnimationSet(c, proto.belt_animation_set, direction, "belt_animation_set", {renderLayer: "transport-belt"});
      } else {
        c.gap("belt_animation_set", "missing-graphics");
      }
      const beltType = options.beltType ?? "input";
      const sideLoading = options.sideLoading === true;
      const structKey = beltType === "output"
        ? (sideLoading ? "direction_out_side_loading" : "direction_out")
        : (sideLoading ? "direction_in_side_loading" : "direction_in");
      if (record(proto.structure)) {
        if (proto.structure.back_patch) c.visit(proto.structure.back_patch, "structure.back_patch", {renderLayer: "lower-object", order: 0});
        if (proto.structure[structKey]) c.visit(proto.structure[structKey], `structure.${structKey}`, {renderLayer: "object", order: 1});
        else c.gap(`structure.${structKey}`, "missing-graphics");
        if (proto.structure.front_patch) c.visit(proto.structure.front_patch, "structure.front_patch", {renderLayer: "object", order: 2});
        for (const k of ["direction_in", "direction_out", "direction_in_side_loading", "direction_out_side_loading", "frozen_patch_in", "frozen_patch_out"]) {
          if (k === structKey) continue;
          if (Object.hasOwn(proto.structure, k) && hasArt(proto.structure[k])) {
            c.exclude(`structure.${k}`, k.includes("frozen") ? "frozen" : "state");
          }
        }
      } else {
        c.gap("structure", "missing-graphics");
      }
      excludeIfArt(proto, c, [
        ["underground_sprite", "interface"],
        ["underground_remove_belts_sprite", "interface"],
      ]);
      break;
    }
    case "splitter": {
      const laneOffsets = direction === 0 || direction === 8
        ? [[-0.5, 0], [0.5, 0]]
        : [[0, -0.5], [0, 0.5]];
      if (proto.belt_animation_set) {
        for (const [i, offset] of laneOffsets.entries()) {
          visitBeltAnimationSet(c, proto.belt_animation_set, direction, "belt_animation_set", {
            renderLayer: "transport-belt",
            offset,
            excludeExtras: i === 0,
          });
        }
      } else {
        c.gap("belt_animation_set", "missing-graphics");
      }
      if (proto.structure_patch) {
        c.visit(proto.structure_patch, "structure_patch", {renderLayer: "lower-object", frame: 0, order: 0});
      }
      if (proto.structure) {
        c.visit(proto.structure, "structure", {renderLayer: "object", frame: 0, order: 1});
      } else {
        c.gap("structure", "missing-graphics");
      }
      excludeIfArt(proto, c, [
        ["structure_patch_frozen", "frozen"],
        ["structure_frozen", "frozen"],
      ]);
      break;
    }
    case "pipe":
    case "infinity-pipe": {
      if (options.pipePicture !== undefined && options.pipeSides !== undefined) {
        c.gap("pipeSides", "invalid-options");
        break;
      }
      const picKey = options.pipeSides ? pipePicture(options.pipeSides) : (options.pipePicture ?? "straight_vertical_single");
      if (!record(proto.pictures)) {
        c.gap("pictures", "missing-graphics");
        break;
      }
      for (const k of Object.keys(proto.pictures)) {
        if (k === picKey || !hasArt(proto.pictures[k])) continue;
        const reason = k.includes("visualization") ? "interface"
          : k.endsWith("_frozen") ? "frozen"
          : (k.includes("flow") || k.includes("background")) ? "fluid"
          : "connections";
        c.exclude(`pictures.${k}`, reason);
      }
      if (!proto.pictures[picKey]) {
        c.gap(`pictures.${picKey}`, "missing-graphics");
        break;
      }
      c.visit(proto.pictures[picKey], `pictures.${picKey}`);
      break;
    }
    case "heat-pipe": {
      const key = options.heatPipePicture ?? "single";
      if (!record(proto.connection_sprites)) {
        c.gap("connection_sprites", "missing-graphics");
      } else {
        for (const k of Object.keys(proto.connection_sprites)) {
          if (k !== key && hasArt(proto.connection_sprites[k])) c.exclude(`connection_sprites.${k}`, "connections");
        }
        if (!proto.connection_sprites[key]) c.gap(`connection_sprites.${key}`, "missing-graphics");
        else c.visit(proto.connection_sprites[key], `connection_sprites.${key}`, {variationList: true});
      }
      excludeIfArt(proto, c, [["heat_glow_sprites", "activity"]]);
      break;
    }
    case "land-mine": {
      const activeKey = options.safe ? "picture_safe" : "picture_set";
      if (proto[activeKey]) c.visit(proto[activeKey], activeKey);
      else c.gap(activeKey, "missing-graphics");
      excludeIfArt(proto, c, ["picture_safe", "picture_set", "picture_set_enemy"]
        .filter(k => k !== activeKey)
        .map(k => [k, "state"]));
      break;
    }
    case "cargo-landing-pad":
    case "cargo-bay":
      if (record(proto.graphics_set)) {
        if (proto.graphics_set.picture !== undefined) c.visit(proto.graphics_set.picture, "graphics_set.picture");
        if (proto.graphics_set.animation !== undefined) c.visit(proto.graphics_set.animation, "graphics_set.animation", {frame: 0});
        for (const [k, reason] of [["connections", "connections"], ["hatch_definitions", "connections"], ["water_reflection", "reflection"]]) {
          if (Object.hasOwn(proto.graphics_set, k) && hasArt(proto.graphics_set[k])) {
            c.exclude("graphics_set." + k, reason);
          }
        }
      } else {
        c.gap("graphics_set", "missing-graphics");
      }
      if (type === "cargo-landing-pad" && record(proto.robot_door) && proto.robot_door.animation) {
        c.visit(proto.robot_door.animation, "robot_door.animation", {frame: 0, order: 1});
        excludeIfArt(proto, c, [
          ["cargo_station_parameters", "connections"],
          ["hatch_definitions", "connections"],
          ["platform_graphics_set", "orientation"],
        ]);
      } else {
        excludeIfArt(proto, c, [
          ["robot_door", "activity"],
          ["cargo_station_parameters", "connections"],
          ["hatch_definitions", "connections"],
          ["platform_graphics_set", "orientation"],
        ]);
      }
      break;
    default: {
      const field = genericArtworkField(proto);
      if (field) {
        c.visit(field.node, field.key, {
          variationList: field.variationList,
          ...(field.frame !== undefined ? {frame: field.frame} : {}),
        });
      } else {
        c.gap("picture", "missing-graphics");
      }
      break;
    }
  }

  const drawnRoots = new Set(c.layers.map(l => l.path.split(/[.[]/)[0]));
  excludeIfArt(proto, c, commonIndirectExclusions.filter(([key]) => !drawnRoots.has(key)));
  leftovers(proto, {layers: c.layers, gaps: c.gaps, excluded: c.excluded}, path => c.gap(path, "unsupported-artwork"));
  if (!c.layers.length && !c.gaps.length && (options.roles ?? ["body", "glow"]).includes("body")) {
    c.gap("picture", "missing-body");
  }
  return finalize(c);
}

/**
 * Select static idle artwork layers for any resolved Factorio entity prototype.
 * Delegates machines to machinePicture() and handles ordinary static, 4-way, rotated,
 * and composite structures with path-aware shadow stripping and full declared bounds.
 */
export function entityPicture(prototype, options = {}) {
  if (!record(prototype)) {
    return {layers: [], bounds: null, gaps: [{path: "prototype", reason: "missing-prototype"}], excluded: []};
  }
  if (!record(options)) {
    return {layers: [], bounds: null, gaps: [{path: "options", reason: "invalid-options"}], excluded: []};
  }
  if (options.ghost || prototype.type === "entity-ghost") {
    return {layers: [], bounds: null, gaps: [{path: "ghost", reason: "unsupported-ghost"}], excluded: []};
  }
  if (shouldDelegateToMachines(prototype, options)) {
    const {variation, pipePicture: pipePic, pipeSides, heatPipePicture, beltType, sideLoading, safe, ...machineOptions} = options;
    if (variation !== undefined && !natural(variation)) {
      return {layers: [], bounds: null, gaps: [{path: "variation", reason: "invalid-frame"}], excluded: []};
    }
    if (pipePic !== undefined && (typeof pipePic !== "string" || !pipePictures.includes(/** @type {any} */ (pipePic)))) {
      return {layers: [], bounds: null, gaps: [{path: "pipePicture", reason: "invalid-state"}], excluded: []};
    }
    if (pipeSides !== undefined && !validPipeSides(pipeSides)) {
      return {layers: [], bounds: null, gaps: [{path: "pipeSides", reason: "invalid-state"}], excluded: []};
    }
    if (heatPipePicture !== undefined && (typeof heatPipePicture !== "string" || !heatPipePictures.includes(/** @type {any} */ (heatPipePicture)))) {
      return {layers: [], bounds: null, gaps: [{path: "heatPipePicture", reason: "invalid-state"}], excluded: []};
    }
    if (beltType !== undefined && beltType !== "input" && beltType !== "output") {
      return {layers: [], bounds: null, gaps: [{path: "beltType", reason: "invalid-state"}], excluded: []};
    }
    if (sideLoading !== undefined && !flag(sideLoading)) {
      return {layers: [], bounds: null, gaps: [{path: "sideLoading", reason: "invalid-flag"}], excluded: []};
    }
    if (safe !== undefined && !flag(safe)) {
      return {layers: [], bounds: null, gaps: [{path: "safe", reason: "invalid-flag"}], excluded: []};
    }
    return machinePicture(prototype, machineOptions);
  }
  return selectEntity(prototype, options);
}
