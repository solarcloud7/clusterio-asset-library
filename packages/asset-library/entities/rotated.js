// Pure sprite & rotation helpers for universal entity selection. No I/O, no consumer coupling.
import {color, layerRoleForPath, sheetCell, sheetOf, specialEffect} from "../images/layers.js";
import {crop, positive} from "../machines/frames.js";
import {headings} from "../machines/idle.js";
import {renderLayers} from "../machines/order.js";
import {camera} from "../vehicles/sheets.js";

const zero = [0, 0];
export const cardinalDirections = Object.freeze([0, 4, 8, 12]);
export const eightWayDirections = Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]);
export const sixteenDirections = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
export const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
export const pair = value => Array.isArray(value) ? value : [value?.x, value?.y];
export const vector = v => Array.isArray(v) && v.length === 2 && Number.isFinite(v[0]) && Number.isFinite(v[1]);

function stripeRegion(stripes, index, sheet) {
  if (!Array.isArray(stripes)) return undefined;
  let cell = index;
  for (const stripe of stripes) {
    const {filename, width_in_frames: columns, height_in_frames: rows, x = 0, y = 0} = stripe ?? {};
    if (!positive(columns) || !positive(rows) || !Number.isSafeInteger(x) || x < 0 || !Number.isSafeInteger(y) || y < 0 || typeof filename !== "string" || !filename) {
      return undefined;
    }
    if (cell < columns * rows) return {filename, region: sheetCell({x, y, width: sheet.width, height: sheet.height}, cell, columns)};
    cell -= columns * rows;
  }
  return undefined;
}

/**
 * Pick one frame/rotation cell from a single sprite leaf (supports filename, filenames, stripes,
 * direction_count, variation_count, frame_count, and storage-tank's `frames` sheet alias).
 */
export function pickSpriteCell(sprite, {direction = 0, frame = 0, variation = 0, sheetFrame = undefined, rowIndex = undefined} = {}) {
  const dirCount = sprite.direction_count ?? 1;
  const frameCount = sprite.frame_count ?? 1;
  const sheetFrames = sprite.frames ?? (sheetFrame !== undefined ? 4 : 1);
  const variationCount = sprite.variation_count ?? 1;
  if (!positive(dirCount) || !positive(frameCount) || !positive(sheetFrames) || !positive(variationCount)) return "invalid-geometry";

  if (rowIndex !== undefined) {
    if ((sprite.run_mode ?? "forward") !== "forward" || sprite.frame_sequence) return "unsupported-layout";
    if (!Number.isSafeInteger(rowIndex) || rowIndex < 0 || rowIndex >= dirCount) return "invalid-geometry";
    const repeat = sprite.repeat_count ?? 1;
    if (!positive(repeat)) return "invalid-geometry";
    const sheet = sheetOf(sprite);
    if (!positive(sheet.width) || !positive(sheet.height)) return "invalid-geometry";
    const cellIndex = rowIndex * frameCount + (frame % frameCount);
    const columns = sprite.line_length || frameCount;
    if (!positive(columns)) return "invalid-geometry";
    const totalFrames = frameCount * repeat;
    if (sprite.stripes !== undefined) {
      const picked = stripeRegion(sprite.stripes, cellIndex, sheet);
      return picked ? {...picked, frames: totalFrames} : "invalid-stripes";
    }
    let filename = sprite.filename;
    let index = cellIndex;
    if (sprite.filenames !== undefined) {
      const {filenames, lines_per_file: lines} = sprite;
      if (!Array.isArray(filenames) || !positive(lines)) return "unsupported-files";
      const perFile = columns * lines;
      filename = filenames[Math.floor(index / perFile)];
      index %= perFile;
    }
    if (typeof filename !== "string" || !filename) return "missing-file";
    if (!Number.isSafeInteger(sheet.x) || sheet.x < 0 || !Number.isSafeInteger(sheet.y) || sheet.y < 0) return "invalid-origin";
    const region = sheetCell(sheet, index, columns);
    if (!Number.isSafeInteger(region.left + region.width) || !Number.isSafeInteger(region.top + region.height)) return "invalid-geometry";
    return {filename, region, frames: totalFrames};
  }

  // Non-rotated, non-sheet-frame, single-variation sprites reuse the full machine frame cropper directly.
  if (sheetFrame === undefined && dirCount === 1 && sheetFrames === 1 && variationCount === 1) {
    return crop(sprite, frame);
  }

  const sheet = sheetOf(sprite);
  if (!positive(sheet.width) || !positive(sheet.height)) return "invalid-geometry";

  let cellIndex = 0;
  let totalFrames = frameCount;
  if (sheetFrame !== undefined) {
    const repeat = sprite.frame_repeat ?? 1;
    if (!Number.isSafeInteger(repeat) || repeat < 0) return "invalid-geometry";
    // Match Sprite4Way sheet cycling (machines/fourway.js): fewer frames than 4 wraps cleanly.
    cellIndex = Math.floor(sheetFrame / Math.max(1, repeat)) % sheetFrames;
    totalFrames = 1;
  } else if (dirCount === 1 && sheetFrames === 1 && variationCount > 1) {
    cellIndex = variation % variationCount;
    totalFrames = 1;
  } else if (dirCount > 1) {
    const backEqualsFront = sprite.back_equals_front === true;
    const ccw = sprite.counterclockwise === true;
    const angle = (direction % 16) * 2 * Math.PI / 16;
    // Factorio projects 3D orientation through the 45-degree camera pitch unless apply_projection is false.
    // Project before applying back_equals_front symmetry. Math.round matches verified Factorio 2.1.25
    // car/tank captures (direction 6 -> 26, direction 14 -> 58).
    const projected = sprite.apply_projection === false
      ? angle
      : Math.atan2(Math.sin(angle) * camera, Math.cos(angle));
    let norm = ((projected / (2 * Math.PI)) % 1 + 1) % 1;
    if (backEqualsFront) norm = (norm * 2) % 1;
    const scaled = norm * dirCount;
    const dirIndex = ccw ? (dirCount - Math.round(scaled)) % dirCount : Math.round(scaled) % dirCount;
    const frameIndex = frame % frameCount;
    cellIndex = dirIndex * frameCount + frameIndex;
  } else {
    cellIndex = frame % Math.max(frameCount, sheetFrames);
    totalFrames = Math.max(frameCount, sheetFrames);
  }

  // Sprite4Way sheets ignore line_length (machines/fourway.js).
  const columns = sheetFrame !== undefined
    ? sheetFrames
    : (sprite.line_length || (dirCount * frameCount > 1 ? dirCount * frameCount : Math.max(sheetFrames, variationCount)));
  if (!positive(columns)) return "invalid-geometry";

  if (sprite.stripes !== undefined) {
    const picked = stripeRegion(sprite.stripes, cellIndex, sheet);
    return picked ? {...picked, frames: totalFrames} : "invalid-stripes";
  }

  let filename = sprite.filename;
  let index = cellIndex;
  if (sprite.filenames !== undefined) {
    const {filenames, lines_per_file: lines} = sprite;
    if (!Array.isArray(filenames) || !positive(lines)) return "unsupported-files";
    const perFile = columns * lines;
    filename = filenames[Math.floor(index / perFile)];
    index %= perFile;
  }
  if (typeof filename !== "string" || !filename) return "missing-file";
  if (!Number.isSafeInteger(sheet.x) || sheet.x < 0 || !Number.isSafeInteger(sheet.y) || sheet.y < 0) return "invalid-origin";
  const region = sheetCell(sheet, index, columns);
  if (!Number.isSafeInteger(region.left + region.width) || !Number.isSafeInteger(region.top + region.height)) return "invalid-geometry";
  return {filename, region, frames: totalFrames};
}

/**
 * Create a layer collector enforcing path-aware shadow classification, full declared bounds & shifts,
 * and strict exclusion/gap tracking.
 */
export function createCollector({direction = 0, frame = 0, variation = 0, pixelsPerTile = 64, roles = ["body", "glow"]}) {
  const layers = [];
  const gaps = [];
  const excluded = [];
  const seenGap = new Set();
  const seenExclude = new Set();

  function gap(path, reason) {
    const key = reason + " " + path;
    if (!seenGap.has(key)) {
      seenGap.add(key);
      gaps.push({path, reason});
    }
  }

  function exclude(path, reason) {
    const key = reason + " " + path;
    if (!seenExclude.has(key)) {
      seenExclude.add(key);
      excluded.push({path, reason});
    }
  }

  function place(sprite, path, ctx = {}) {
    const role = ctx.role ?? layerRoleForPath(sprite, path);
    const blend = sprite.blend_mode ?? "normal";
    if (!roles.includes(role)) return exclude(path, role);
    if (ctx.uncharged && role === "glow" && blend === "additive" && sprite.apply_special_effect === true) {
      return exclude(path, "activity");
    }
    if (specialEffect(sprite, role)) return gap(path, "unsupported-effect");
    const renderLayer = ctx.renderLayer ?? sprite.render_layer ?? "object";
    if (!renderLayers.includes(renderLayer)) return gap(path, "unsupported-render-layer");
    const order = ctx.order ?? sprite.secondary_draw_order ?? 0;
    if (!Number.isSafeInteger(order)) return gap(path, "invalid-order");

    const source = pickSpriteCell(sprite, {
      direction: ctx.direction ?? direction,
      frame: ctx.frame ?? frame,
      variation: ctx.variation ?? variation,
      sheetFrame: ctx.sheetFrame,
      rowIndex: ctx.rowIndex,
    });
    if (typeof source === "string") return gap(path, source);

    const tint = color(sprite.tint);
    if (!tint.every(Number.isFinite)) return gap(path, "invalid-tint");
    const animationSpeed = sprite.animation_speed ?? 1;
    if (!Number.isFinite(animationSpeed) || animationSpeed <= 0) return gap(path, "invalid-animation");
    const own = pair(sprite.shift ?? zero);
    const offset = ctx.offset ?? zero;
    const scale = sprite.scale ?? 1;
    if (!vector(own) || !vector(offset) || !Number.isFinite(scale) || scale <= 0) return gap(path, "invalid-transform");

    const shift = [own[0] + offset[0], own[1] + offset[1]];
    const w = source.region.width * scale * pixelsPerTile / 32;
    const h = source.region.height * scale * pixelsPerTile / 32;
    const width = Math.round(w);
    const height = Math.round(h);
    const x = Math.round(shift[0] * pixelsPerTile - width / 2);
    const y = Math.round(shift[1] * pixelsPerTile - height / 2);
    if (!positive(width) || !positive(height) || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
      return gap(path, "invalid-transform");
    }

    layers.push({
      path,
      role,
      ...source,
      frames: ctx.frame === undefined && ctx.sheetFrame === undefined ? source.frames : 1,
      animationSpeed,
      scale,
      shift,
      x,
      y,
      width,
      height,
      renderLayer,
      secondaryDrawOrder: order,
      blend,
      tint,
      tintAsOverlay: !!sprite.tint_as_overlay,
      runtimeTint: !!sprite.apply_runtime_tint,
    });
  }

  function visit(node, path, ctx = {}) {
    if (node === undefined || node === null) return;
    if (Array.isArray(node)) {
      if (!node.length) return gap(path, "empty-layers");
      if (ctx.variationList) {
        const idx = variation % node.length;
        for (let i = 0; i < node.length; i++) {
          if (i !== idx) exclude(`${path}[${i}]`, "variation");
        }
        return visit(node[idx], `${path}[${idx}]`, {...ctx, variationList: false});
      }
      for (const [i, child] of node.entries()) visit(child, path + "[" + i + "]", ctx);
      return;
    }
    if (!record(node)) return gap(path, "unsupported-layer");

    const dir = ctx.direction ?? direction;
    const hasHeading = headings.some(k => Object.hasOwn(node, k));
    if (hasHeading) {
      const side = headings[Math.floor((dir % 16) / 2)] ?? "north";
      const chosen = Object.hasOwn(node, side) ? side : null;
      if (!chosen) return gap(path + "." + side, "missing-direction");
      for (const other of headings) {
        if (other !== chosen && Object.hasOwn(node, other)) exclude(path + "." + other, "direction");
      }
      const {sheetOffset, sheetFrame, ...childCtx} = ctx;
      return visit(node[chosen], path + "." + chosen, {...childCtx, variationList: false});
    }

    if (Object.hasOwn(node, "layers")) {
      const {sheetOffset, sheetFrame, ...childCtx} = ctx;
      return visit(node.layers, path + ".layers", {
        ...childCtx,
        variationList: false,
        renderLayer: node.render_layer ?? ctx.renderLayer,
      });
    }
    if (Object.hasOwn(node, "sheets")) {
      if (ctx.variationList) {
        return visit(node.sheets, path + ".sheets", {...ctx, variationList: false});
      }
      const sf = ctx.sheetFrame ?? ((Math.floor((dir % 16) / 4) + (ctx.sheetOffset ?? 0)) % 4);
      const {sheetOffset, ...childCtx} = ctx;
      return visit(node.sheets, path + ".sheets", {...childCtx, sheetFrame: sf, variationList: false});
    }
    if (Object.hasOwn(node, "sheet")) {
      if (ctx.variationList) {
        return visit(node.sheet, path + ".sheet", {...ctx, variationList: false});
      }
      const sf = ctx.sheetFrame ?? ((Math.floor((dir % 16) / 4) + (ctx.sheetOffset ?? 0)) % 4);
      const {sheetOffset, ...childCtx} = ctx;
      return visit(node.sheet, path + ".sheet", {...childCtx, sheetFrame: sf, variationList: false});
    }
    const isLeaf = Object.hasOwn(node, "filename") || Object.hasOwn(node, "filenames") || Object.hasOwn(node, "stripes");
    if (isLeaf) return place(node, path, ctx);
    for (const wrapper of ["animation", "picture", "pictures"]) {
      if (Object.hasOwn(node, wrapper)) return visit(node[wrapper], path + "." + wrapper, ctx);
    }
    gap(path, "unsupported-layer");
  }

  return {layers, gaps, excluded, gap, exclude, place, visit};
}

/** Detect the maximum direction_count across nested sprite nodes. */
export function maxDirectionCount(node, seen = new WeakSet()) {
  if (!node || typeof node !== "object" || seen.has(node)) return 1;
  seen.add(node);
  if (Array.isArray(node)) {
    let best = 1;
    for (const item of node) best = Math.max(best, maxDirectionCount(item, seen));
    return best;
  }
  let best = Number.isInteger(node.direction_count) && node.direction_count > 1 ? node.direction_count : 1;
  for (const val of Object.values(node)) {
    if (val && typeof val === "object") best = Math.max(best, maxDirectionCount(val, seen));
  }
  return best;
}

/** Check if a prototype subtree uses 8-way or 4-way named direction keys. */
export function directionKeyKind(node, seen = new WeakSet()) {
  if (!node || typeof node !== "object" || seen.has(node)) return "none";
  seen.add(node);
  if (Array.isArray(node)) {
    let best = "none";
    for (const item of node) {
      const k = directionKeyKind(item, seen);
      if (k === "8-way") return "8-way";
      if (k === "4-way") best = "4-way";
    }
    return best;
  }
  const hasCardinal = (Object.hasOwn(node, "north") && Object.hasOwn(node, "south"))
    || (Object.hasOwn(node, "east") && Object.hasOwn(node, "west"));
  if (hasCardinal) {
    if (["north_east", "south_east", "south_west", "north_west"].some(k => Object.hasOwn(node, k))) {
      return "8-way";
    }
    return "4-way";
  }
  let best = "none";
  for (const val of Object.values(node)) {
    if (val && typeof val === "object") {
      const k = directionKeyKind(val, seen);
      if (k === "8-way") return "8-way";
      if (k === "4-way") best = "4-way";
    }
  }
  return best;
}
