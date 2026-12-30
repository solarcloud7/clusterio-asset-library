// Entities that are part of a pipeline. Their pictures don't belong to a graphics set.
import {still} from "./frames.js";

function tankWindow({prototype, pair, vector, visit, gap}, sprite, path) {
  const box = prototype.window_bounding_box;
  const corners = Array.isArray(box) ? box : [box?.left_top, box?.right_bottom];
  const a = pair(corners[0]), b = pair(corners[1]);
  if (corners.length !== 2 || !vector(a) || !vector(b) || a[0] >= b[0] || a[1] >= b[1]) {
    return gap(path, "invalid-geometry");
  }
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
      for (const key of ["visualization", "disabled_visualization"]) if (has(key)) exclude(key, "interface");
      return;
    case "pump":
    case "valve":
      visit(prototype.animations, "animations");
      if (has("glass_pictures")) visit(prototype.glass_pictures, "glass_pictures", {pick: still});
      if (has("fluid_animation")) gap("fluid_animation", "unsupported-fluid");
      if (has("wagon_connection_graphics")) exclude("wagon_connection_graphics", "transition");
  }
}
