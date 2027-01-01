// Entities that are part of a pipeline. Their pictures don't belong to a graphics set.
import {still} from "./frames.js";

// At native resolution an idle pump can repeat a texel within its body. Independent
// X and Y shift controls put the repeat at -2 for a half pixel and move it five
// pixels earlier per 1/40 pixel of shift. Use only the measured central phases.
function pumpAxis(shift, size) {
  const start = shift * 64 - size / 2;
  // Convert decimal shifts to fortieths. Allow only floating point round-off.
  const units = Math.round(start * 40);
  if (!Number.isSafeInteger(units) || Math.abs(start - units / 40) > Number.EPSILON * (size + Math.abs(start))) return;
  const first = Math.floor(units / 40), step = units - first * 40;
  const span = (at, offset, length) => ({at, offset, length});
  // Keep aligned cells inside the stable interval. At -102 a faint first
  // column can also appear at -103. Camera controls disagree at the rim.
  if (step === 0) return first >= -101 && first + size <= 97 ? [span(first, 0, size)] : undefined;
  if (step < 10 || step > 30) return;
  const repeat = -2 - (step - 20) * 5;
  const before = repeat - first;
  // Only a single repeat is verified. A full pixel of phase spans 40 * 5 positions.
  if (size > 200 || before >= 200 || size - before >= 200) return;
  if (before <= 0) return [span(first + 1, 0, size)];
  if (before > size) return [span(first, 0, size)];
  return [span(first, 0, before), span(repeat, before - 1, size - before + 1)];
}

// Adjacent destinations share one source row or column. All pieces stay in the
// selected animation frame and use ordinary regions, including on older clients.
function pumpRegions(layer) {
  const {shift, region} = layer;
  const xs = pumpAxis(shift[0], region.width), ys = pumpAxis(shift[1], region.height);
  if (!xs || !ys) return;
  return ys.flatMap(({at: y, offset: row, length: height}) => xs.map(({at: x, offset, length: width}) => ({
    ...layer, x, y, width, height, shift: [(x + width / 2) / 64, (y + height / 2) / 64],
    region: {left: region.left + offset, top: region.top + row, width, height},
  })));
}

function tankWindow({prototype, pair, vector, visit, gap, exclude}, sprite, path) {
  const box = prototype.window_bounding_box;
  const corners = Array.isArray(box) ? box : [box?.left_top, box?.right_bottom];
  const a = pair(corners[0]), b = pair(corners[1]);
  if (corners.length !== 2 || !vector(a) || !vector(b)) return gap(path, "invalid-geometry");
  // Some windowless tanks declare a zero box and the transparent core sprite.
  if (a.every(n => n === 0) && b.every(n => n === 0) && sprite?.filename === "__core__/graphics/empty.png" &&
      sprite.width === 1 && sprite.height === 1 && Object.keys(sprite).every(k => ["filename", "width", "height", "priority"].includes(k))) {
    return exclude(path, "ignored");
  }
  if (a[0] >= b[0] || a[1] >= b[1]) return gap(path, "invalid-geometry");
  // The window stays upright as the connections turn. Its own shift is relative to this centre.
  visit(sprite, path, {pick: still, offset: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]});
}

export function fluids(selection) {
  const {prototype, options, side, sides, visit, visitSide, gap, exclude} = selection;
  const has = key => Object.hasOwn(prototype, key);
  function ownSide(node, path) {
    visitSide(node, path, side);
    if (node && Object.hasOwn(node, "north")) for (const other of sides) if (other !== side && Object.hasOwn(node, other)) exclude(path + "." + other, "direction");
  }
  switch (prototype.type) {
    case "storage-tank": {
      const {picture, ...others} = prototype.pictures ?? {};
      for (const [key, sprite] of Object.entries(others)) {
        const path = "pictures." + key;
        if (key === "frozen_patch") exclude(path, "frozen");
        else if (options.fluidEmpty && key === "window_background") tankWindow(selection, sprite, path);
        else if (options.fluidEmpty && ["fluid_background", "flow_sprite", "gas_flow"].includes(key)) exclude(path, "fluid");
        else gap(path, "unsupported-fluid");
      }
      ownSide(picture, "pictures.picture");
      return;
    }
    case "pipe-to-ground":
      ownSide(prototype.pictures, "pictures");
      for (const key of ["visualization", "disabled_visualization", "underground_sprite"]) if (has(key)) exclude(key, "interface");
      return;
    case "pump":
    case "valve": {
      const dry = prototype.type === "pump" && options.active === false && options.fluidEmpty === true && has("fluid_animation");
      visit(prototype.animations, "animations", dry ? {nativeRegions: pumpRegions} : {});
      if (has("glass_pictures")) visit(prototype.glass_pictures, "glass_pictures", {pick: still});
      if (has("fluid_animation")) {
        if (dry) exclude("fluid_animation", "fluid");
        else gap("fluid_animation", "unsupported-fluid");
      }
      if (has("wagon_connection_graphics")) exclude("wagon_connection_graphics", "transition");
    }
  }
}
