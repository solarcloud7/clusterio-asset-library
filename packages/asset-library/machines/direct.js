import {still} from "./frames.js";
import {turned} from "./fourway.js";

/** Machine prototype types that define body artwork directly on the prototype without `graphics_set`. */
export const directMachineTypes = Object.freeze([
  "reactor", "lab", "generator", "boiler", "burner-generator",
  "rocket-silo", "agricultural-tower", "beacon", "thruster",
]);

function directionalPictures({prototype, side, sides, record, visit, gap, exclude}) {
  const {pictures} = prototype;
  if (!record(pictures)) return gap("pictures", "missing-graphics");
  const boiler = prototype.type === "boiler";
  // Only a two-direction generator can use an axis in place of an absent opposite pose.
  if (!boiler && prototype.two_direction_only === true && !Object.hasOwn(pictures, side)) {
    if (side === "south") side = "north";
    if (side === "west") side = "east";
  }
  for (const other of sides) if (other !== side && Object.hasOwn(pictures, other)) exclude("pictures." + other, "direction");
  const path = "pictures." + side;
  const pose = pictures[side];
  if (!record(pose)) return gap(path, "missing-direction");
  const body = boiler ? "structure" : "animation";
  visit(pose[body], path + "." + body, {sourceCentre: true});
  if (boiler && Object.hasOwn(pose, "patch")) {
    visit(pose.patch, path + ".patch", {renderLayer: "higher-object-under", sourceCentre: true, pick: still});
  }
  for (const [key, reason] of boiler ? [["fire", "activity"], ["fire_glow", "activity"]] : [["frozen_patch", "frozen"]]) {
    if (Object.hasOwn(pose, key)) exclude(path + "." + key, reason);
  }
}

function coldConnections({prototype, options, gap, pair, vector, record}) {
  if (!options.heat) return;
  const boiler = prototype.type === "boiler" && prototype.energy_source?.type === "heat";
  const source = boiler ? prototype.energy_source : prototype.type === "reactor" && prototype.heat_buffer;
  const {temperature, connected} = options.heat;
  if (!record(source) || connected || options.active || options.flipped || (!boiler && options.direction) ||
      !Number.isFinite(source.minimum_glow_temperature) || temperature >= source.minimum_glow_temperature) {
    return gap("heat", "unsupported-connection");
  }
  const links = source.connections;
  if (!Array.isArray(links) || !links.length || !Array.from(links).every(link =>
    [0, 4, 8, 12].includes(link?.direction) && vector(pair(link.position)))) {
    return gap(boiler ? "energy_source.connections" : "heat_buffer.connections", "invalid-connection");
  }
  return links;
}

function covers({prototype, options, sides, visit, exclude, pair, gap}, links) {
  const path = "energy_source.pipe_covers", art = prototype.energy_source.pipe_covers;
  if (!art) return gap(path, "missing-graphics");
  const turns = (options.direction ?? 0) / 4;
  const unused = new Set(sides);
  for (const link of links) {
    const facing = (turns + link.direction / 4) % 4;
    const [x, y] = turned(pair(link.position), turns);
    // The cover sits on the next tile outside the exchanger, under its structure.
    const [dx, dy] = turned([0, -1], facing);
    const side = sides[facing];
    unused.delete(side);
    if (!Object.hasOwn(art, side)) gap(path + "." + side, "missing-direction");
    else visit(art[side], path + "." + side, {offset: [x + dx, y + dy], pick: still});
  }
  for (const side of unused) if (Object.hasOwn(art, side)) exclude(path + "." + side, "direction");
}

function patches({prototype, visit, gap, pair}, links) {
  const path = "connection_patches_disconnected.sheet";
  const sheet = prototype.connection_patches_disconnected?.sheet;
  if (!sheet) return gap(path, "missing-graphics");
  // Variations follow the connection list. Two ports at one corner still use two different cells.
  for (const [frame, link] of links.entries()) {
    visit(sheet, path, {offset: pair(link.position), pick: sprite => sprite.variation_count === links.length &&
      {sprite: {...still(sprite).sprite, variation_count: 1, frame_count: links.length}, frame}});
  }
}

function heat({prototype, exclude, record}, field, drawCovers = false) {
  const source = prototype[field];
  if (!record(source)) return;
  for (const [key, reason] of [["pipe_covers", "connections"], ["heat_pipe_covers", "connections"],
    ["heat_picture", "activity"], ["heat_glow", "activity"]]) {
    if (drawCovers && key === "pipe_covers") continue;
    if (Object.hasOwn(source, key)) exclude(field + "." + key, reason);
  }
}

export function direct(selection) {
  const {prototype, visit, exclude, animations} = selection;
  const links = coldConnections(selection);
  switch (prototype.type) {
    case "lab":
      return animations(prototype, "", "off_animation", "on_animation");
    case "burner-generator":
      return animations(prototype, "", "idle_animation", "animation", {sourceCentre: true});
    case "generator":
    case "boiler":
      if (prototype.energy_source?.type === "heat") heat(selection, "energy_source", !!links);
      if (links) covers(selection, links);
      return directionalPictures(selection);
    case "reactor":
      // The common picture selector draws the reactor itself after its lower body.
      if (Object.hasOwn(prototype, "lower_layer_picture")) visit(prototype.lower_layer_picture, "lower_layer_picture", {pick: still});
      if (Object.hasOwn(prototype, "heat_lower_layer_picture")) exclude("heat_lower_layer_picture", "activity");
      if (Object.hasOwn(prototype, "working_light_picture")) exclude("working_light_picture", "activity");
      for (const key of ["connection_patches_connected", "connection_patches_disconnected",
        "heat_connection_patches_connected", "heat_connection_patches_disconnected"]) {
        if (links && key === "connection_patches_disconnected") continue;
        if (Object.hasOwn(prototype, key)) exclude(key, "connections");
      }
      heat(selection, "heat_buffer");
      if (links) patches(selection, links);
  }
}
