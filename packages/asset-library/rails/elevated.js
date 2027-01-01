// Pure picture rules for elevated rails. Both this module and the
// frame tables it describes can be served statically. No service or DOM.
export const elevatedRuleVersion = 1;

// Factorio render layers ordered below vs at-or-above "elevated-object".
const belowElevatedObject = new Set([
  "zero", "background-transitions", "under-tiles", "decals", "above-tiles",
  "ground-layer-1", "ground-layer-2", "ground-layer-3", "ground-layer-4", "ground-layer-5",
  "lower-radius-visualization", "radius-visualization", "transport-belt-integration", "resource", "building-smoke",
  "rail-stone-path-lower", "rail-stone-path", "rail-tie", "decorative", "ground-patch", "ground-patch-higher",
  "ground-patch-higher2", "rail-chain-signal-metal", "rail-screw", "rail-metal", "remnants", "floor",
  "transport-belt", "transport-belt-endings", "floor-mechanics-under-corpse", "corpse", "floor-mechanics", "item",
  "transport-belt-reader", "lower-object", "transport-belt-circuit-connector", "lower-object-above-shadow",
  "lower-object-overlay", "object-under", "object", "cargo-hatch", "higher-object-under", "higher-object-above",
  "train-stop-top", "item-in-inserter-hand", "above-inserters", "wires", "under-elevated",
  "elevated-rail-stone-path-lower", "elevated-rail-stone-path", "elevated-rail-tie", "elevated-rail-screw",
  "elevated-rail-metal", "elevated-rail-above-metal", "elevated-lower-object",
]);

const atOrAboveElevatedObject = new Set([
  "elevated-object", "elevated-higher-object", "fluid-visualization", "wires-above",
  "entity-info-icon", "entity-info-icon-above", "explosion", "projectile", "smoke",
  "air-object", "air-entity-info-icon", "light-effect", "selection-box",
  "higher-selection-box", "collision-selection-box", "arrow", "cursor",
]);

/**
 * Return whether an elevated rail or ramp fence side sorts behind ("back") or in front of ("front")
 * elevated rolling stock ("elevated-object"), derived from the prototype's fence_pictures render layers.
 * `sideIndex`: 0 for `side_A`, 1 for `side_B`. On horizontal rail-ramps (direction 4 or 12), `side_B`
 * draws in front of rolling stock unless overridden by `fence_pictures.front_fence_render_layer`.
 */
export function fencePass(type, direction, sideIndex, prototype) {
  requireLayout(sideIndex === 0 || sideIndex === 1, "fence side index");
  const fences = prototype?.fence_pictures;
  const fallbackLayer = sideIndex === 0 ? "elevated-lower-object" : "elevated-higher-object";
  const horizontalRamp = type === "rail-ramp" && (direction === 4 || direction === 12);
  const layer = type === "rail-ramp"
    ? (sideIndex === 0
      ? (fences?.back_fence_render_layer ?? "lower-object-above-shadow")
      : (fences?.front_fence_render_layer ?? (horizontalRamp ? "elevated-higher-object" : "object")))
    : (sideIndex === 0
      ? (fences?.back_fence_render_layer ?? fallbackLayer)
      : (fences?.front_fence_render_layer ?? fallbackLayer));
  if (belowElevatedObject.has(layer)) return "back";
  if (atOrAboveElevatedObject.has(layer)) return "front";
  throw new RangeError("Unsupported rail layout: fence render layer " + layer);
}

const straight = "elevated-straight-rail";
const half = "elevated-half-diagonal-rail";
const curveA = "elevated-curved-rail-a";
const curveB = "elevated-curved-rail-b";
const compass = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

function requireLayout(valid, message) {
  if (!valid) throw new RangeError("Unsupported rail layout: " + message);
}

function deckHeading(type, d) {
  return Number.isInteger(d) && d >= 0 && d % 2 === 0 &&
    ((type === straight || type === half) ? d < 8 : (type === curveA || type === curveB) && d < 16);
}

export function transitionDirection(type, direction) {
  if (!Number.isInteger(direction) || direction < 0 || direction > 15) return;
  if (type === "rail-support") return direction % 8;
  if (type === "rail-ramp" && direction % 4 === 0) return direction;
}

// 64 to 32 px/tile for a composed support. The grid starts at the entity
// centre, so an odd crop origin skips the first column or row.
export function sampleRailSupport({data, width, height, x, y}) {
  const type = Object.prototype.toString.call(data);
  requireLayout([width, height, x, y].every(Number.isSafeInteger) && width > 0 && height > 0 &&
    ArrayBuffer.isView(data) && (type === "[object Uint8Array]" || type === "[object Uint8ClampedArray]") &&
    data.byteLength === 4 * width * height, "native support pixels");
  const dx = x & 1, dy = y & 1;
  const w = Math.ceil((width - dx) / 2), h = Math.ceil((height - dy) / 2);
  if (!w || !h) return;
  const pixels = new Uint8Array(4 * w * h);
  let out = 0;
  for (let row = dy; row < height; row += 2) {
    for (let col = dx; col < width; col += 2) {
      const start = (row * width + col) * 4;
      for (let c = 0; c < 4; c++) pixels[out++] = data[start + c];
    }
  }
  return {data: pixels, width: w, height: h, x: (x + dx) / 2, y: (y + dy) / 2};
}

// 'frame' maps a sheet and one-based spatial column to the consumer's
// reusable frames. These columns are segments, never random variations.
export function deckPictures(type, direction, prototype, frame) {
  requireLayout(deckHeading(type, direction), "deck direction");
  const {pictures, fence_pictures: fences} = prototype;
  const order = pictures.render_layers;
  const key = compass[direction / 2], body = pictures[key];
  requireLayout(order?.stone_path_lower === "elevated-rail-stone-path-lower" &&
    order.stone_path === "elevated-rail-stone-path" && order.screw === "elevated-rail-screw" &&
    order.metal === "elevated-rail-metal" && order.front_end === "elevated-rail-above-metal" &&
    order.back_end === "elevated-rail-above-metal", "deck layers");
  requireLayout(body?.metals?.variation_count === 1 && !body.ties, "deck body");
  const count = fences?.segment_count / 2;
  requireLayout(count === (type === straight ? 1 : 2), "fence segments");
  const sides = [fences.side_A, fences.side_B].map((side, sideIndex) =>
    Array.from({length: count}, (_, i) => {
      function pair(end1) {
        const sheets = end1 ? [side.ends[end1 - 1], side.ends_upper[end1 - 1]] : [side.fence, side.fence_upper];
        return sheets.map(sheet => {
          requireLayout(sheet?.[key], "missing fence strip");
          const strip = frame(sheet[key], i + 1, count);
          requireLayout(Array.isArray(strip) && strip.length === 1, "expected one frame per fence strip");
          return strip;
        });
      }
      const end = i || (count === 1 && direction >= 4) ? 2 : 4;
      const part = {body: pair(), end: pair(end)};
      if (count === 1) {
        part.opposite = pair(6 - end);
        if (direction % 4 === 0) {
          part.short = pair(end - 1);
          part.shortOpposite = pair(5 - end);
        }
      }
      if (type === curveB && sideIndex === 0 && i === Number(direction % 4 === 0)) {
        part.short = pair(i ? 1 : 3);
      }
      return part;
    }));
  const layers = ["stone_path_background", "stone_path", "backplates", "metals"].map(role => {
    requireLayout(body[role], "missing " + role);
    return frame(body[role], 1, 1);
  });
  return {sides, layers};
}

// 'render' returns two lists of frame handles, below and strictly above
// cutY respectively. Cut in entity space before transparent border removal.
// The caller owns the pixels, resolution, padding, packing and image cache.
export async function transitionPictures(type, direction, prototype, render) {
  const d = transitionDirection(type, direction);
  requireLayout(d !== undefined, "transition direction");
  const draw = (sprites, index = 0, offset = [0, 0], cutY, columns = 1) => {
    const layers = sprites.filter(s => !s.draw_as_shadow);
    requireLayout(layers.length, "empty visible layers");
    return render({layers, index, offset, cutY, columns});
  };
  if (type === "rail-support") {
    const layers = prototype.graphics_set?.structure?.layers;
    requireLayout(layers?.filter(s => !s.draw_as_shadow).every(s => s.direction_count === 8 && s.back_equals_front),
      "support headings");
    const [object] = await draw(layers, d);
    requireLayout(object.length, "empty support");
    return {type, object};
  }
  const {pictures: q, fence_pictures: fences} = prototype;
  const a = q.render_layers, b = q.secondary_render_layers;
  requireLayout(a?.stone_path === "rail-screw" && a.tie === "object" && a.front_end === "rail-metal" &&
    a.back_end === "elevated-rail-screw" && b?.stone_path === "elevated-rail-stone-path" &&
    b.metal === "elevated-higher-object", "ramp layers");
  const key = compass[d / 2], body = q[key], cut = q.slice_origin?.[key]?.[1];
  requireLayout(cut == null || Number.isFinite(cut), "ramp slice");
  const [x, y] = [[0, -8], [8, 0], [0, 8], [-8, 0]][d / 4];
  const ends = [[0 - x, 0 - y, (d + 8) % 16, 0], [x, y, d, 1]];
  const [path, upper] = await draw([body.stone_path], 0, undefined, cut);
  const [base] = await draw([body.ties]);
  const variants = {};
  for (const end of [2, 4]) {
    // Horizontal ramps put side A behind even the lowest carriage and
    // both slices of side B in front of even the highest carriage.
    const sides = [fences.side_A, fences.side_B].map(side => side.ends[end - 1][key]);
    const [rear] = x ? await draw(sides.splice(0, 1)) : [[]];
    const [lower, high] = await draw(sides, 0, undefined, cut);
    requireLayout(lower.length, "empty ramp fence");
    variants[end] = x ? {object: base, high: [], rear: [...upper, ...rear], near: [...lower, ...high]} :
      {object: [...lower, ...base], high};
  }
  const [front] = await draw(q.front_rail_endings.sheets, ends[0][2], ends[0].slice(0, 2), undefined, 16);
  const [back] = await draw(q.back_rail_endings.sheets, d, ends[1].slice(0, 2), undefined, 16);
  requireLayout(path.length && front.length && back.length, "empty ramp path or endings");
  return {type, ends, path, upper, fences: variants, front, back};
}

function known(connected) {
  return connected?.length === 2 && typeof connected[0] === "boolean" && typeof connected[1] === "boolean";
}

// Topology is final even on the first draw. Earlier neighbours affect
// fence continuity only. Never put buffers at physically connected ends.
function fenceConnections(connected, options) {
  if (!known(connected)) return;
  if (options === undefined || options?.mode === "settled") return connected;
  if (options?.mode !== "first-draw") return;
  const {earlier} = options;
  if (!Array.isArray(earlier) || !known(earlier) || !Array.isArray(connected)) return;
  if ((earlier[0] && !connected[0]) || (earlier[1] && !connected[1])) return;
  return earlier;
}

export function rampFenceEnd(connected, options) {
  const visible = fenceConnections(connected, options);
  if (visible) return visible[1] ? 2 : 4;
}

export function selectTransition(state, connected, options = undefined) {
  if (state.type === "rail-support") return {object: state.object};
  if (state.type !== "rail-ramp") return;
  const end = rampFenceEnd(connected, options);
  if (end === undefined) return;
  const [downhill, uphill] = connected;
  const fences = state.fences[end];
  return {path: state.path, upper: fences.rear ? [] : state.upper, ...fences,
    front: downhill ? [] : state.front, back: uphill ? [] : state.back};
}

function axes(d) {
  const [x, y] = [[0, -1], [1, 0], [0, 1], [-1, 0]][d >> 2];
  const sign = d % 4 === 0 ? 1 : -1;
  return [x, y, y * sign, -x * sign];
}

// Both modes query the full same-layer neighbourhood. Earlier connections
// change the strips at the ends, not the presence of a crossing or fork.
export function fenceSections(type, d, connected, has, options = undefined) {
  if (!deckHeading(type, d) || typeof has !== "function") return;
  const visible = fenceConnections(connected, options);
  if (!visible) return;
  let complete = true;
  const sections = sectionsFor(type, d, visible, (...args) => {
    const present = has(...args);
    if (typeof present !== "boolean") complete = false;
    return present;
  });
  return complete ? sections : undefined;
}

function sectionsFor(type, d, connected, has) {
  const firstFront = type === half ? d !== 0 : d % 4 === 2;
  const [first, last] = firstFront ? connected : [connected[1], connected[0]];
  const earlier = d === 0 || d === 6 ? 0 : 1;
  const run = connected.every(Boolean) ? ["body"] : connected[earlier] ? ["end"] : connected.some(Boolean) ? ["opposite"] : [];
  const base = type === straight ? run :
    [first ? "body" : "end", last ? "body" : "end"];
  const sides = [base, base];
  const [x, y, dx, dy] = axes(d);
  if (type === curveA && (has(curveA, 0, 0, d ^ 2) || has(straight, -x, -y, d & 4))) sides[0] = [];
  if (type === curveB) {
    if (has(straight, -2 * dx, -2 * dy, d & 4)) sides[0] = [];
    else if (has(straight, -2 * (dx + x), -2 * (dy + y), d & 4))
      sides[0] = d % 4 === 0 ? ["end", "short"] : ["short", "end"];
    else if (has(curveA, -2 * dx - 5 * x, -2 * dy - 5 * y, d ^ 2)) sides[0] = ["end", "end"];
  }
  if (type === straight && d % 4 === 0) {
    for (const offset of [-2, 0, 2]) {
      if (has(straight, d ? offset : 0, d ? 0 : offset, (d + 4) % 8)) {
        if (!offset || !connected[offset > 0 ? earlier : 1 - earlier]) return [[], []];
        const cap = offset > 0 ? "short" : "shortOpposite";
        return [[cap], [cap]];
      }
      if (offset && has(straight, d ? 0 : offset, d ? offset : 0, d)) sides[Number(offset > 0)] = [];
    }
    for (const dir of [d, d + 2, d + 8, d + 10]) {
      const [ax, ay, sx, sy] = axes(dir);
      const side = Number((sx || sy) > 0);
      for (const distance of [-1, 1, 3]) {
        if (has(curveA, -distance * ax, -distance * ay, dir)) sides[side] = [];
      }
      // When the through track extends alongside the second curve,
      // its shortened fence owns the inner edge of the turnout.
      if (has(curveA, -5 * ax, -5 * ay, dir) && has(curveB, 2 * sx, 2 * sy, dir)) {
        const negative = (ax || ay) < 0;
        sides[side] = connected[negative ? earlier : 1 - earlier] ? [negative ? "short" : "shortOpposite"] : [];
      }
    }
  }
  return sides;
}

function singleFrame(strip) {
  return Array.isArray(strip) && strip.length === 1 && strip[0] != null;
}

function deckSplit(type, d, side) {
  return type === straight ? d === 0 : side === 1 && (d === 0 || d === 2);
}

function deckFront(type, d, side, i) {
  return type === curveB && (side === 1 ? d === 2 && i === 1 : (d === 8 && i === 0) || (d === 10 && i === 1));
}

export function selectDeck(state, type, d, connected, has, options = undefined) {
  const parts = fenceSections(type, d, connected, has, options);
  if (!parts || !Array.isArray(state?.layers) || state.layers.length !== 4) return;
  for (const layer of state.layers) if (!singleFrame(layer)) return;
  const a = type === curveA, b = type === curveB;
  const normal = [], near = [];
  for (const side of (a || b) && (d === 4 || d === 14) ? [1, 0] : [0, 1]) {
    const split = deckSplit(type, d, side);
    const reverse = b && side === 1 && d === 0;
    const separate = reverse || a && d === 4 && parts[side].every(part => part === "body");
    const delayed = [];
    for (const [i, part] of parts[side].entries()) {
      const pair = state.sides?.[side]?.[i]?.[part];
      if (!Array.isArray(pair) || pair.length !== 2 || !singleFrame(pair[0]) || !singleFrame(pair[1])) return;
      const [[lower], [upper]] = pair;
      const front = deckFront(type, d, side, i);
      if (reverse && i === 1) normal.splice(normal.length - 1, 0, lower);
      else (front ? near : normal).push(lower);
      (split || front ? near : separate ? delayed : normal).push(upper);
    }
    normal.push(...delayed);
  }
  const [foundation, structure, plates, metals] = state.layers;
  return {foundation, structure, plates, metals, fence: normal, foreground: near};
}

function spriteRole(sprite) {
  return sprite?.draw_as_shadow ? "shadow" : sprite?.draw_as_glow ? "glow" : sprite?.draw_as_light ? "light" : "body";
}

function spriteColor(value) {
  if (!value) return [1, 1, 1, 1];
  const rgba = Array.isArray(value) ? value : [value.r, value.g, value.b, value.a];
  const unit = rgba.some(v => v > 1) ? 255 : 1;
  return [0, 0, 0, unit].map((missing, i) => Math.max(0, Math.min(1, (rgba[i] ?? missing) / unit)));
}

function normalizeSprite(sprite, {path, index = 0, columns = 1, offset = [0, 0], pixelsPerTile = 64, renderLayer = "elevated-object"}) {
  requireLayout(sprite && typeof sprite === "object" && typeof sprite.filename === "string" && sprite.filename, "sprite filename");
  const {x: sx, y: sy, position, width: sw, height: sh, size} = sprite;
  const [ox, oy] = sx || sy || position === undefined ? [sx ?? 0, sy ?? 0]
    : Array.isArray(position) ? position : [position?.x, position?.y];
  const [pw, ph] = Array.isArray(size) ? size : [size, size];
  const cw = sw ?? pw, ch = sh ?? ph;
  const cols = sprite.line_length || columns || 1;
  requireLayout(Number.isSafeInteger(ox) && ox >= 0 && Number.isSafeInteger(oy) && oy >= 0
    && Number.isSafeInteger(cw) && cw > 0 && Number.isSafeInteger(ch) && ch > 0
    && Number.isSafeInteger(cols) && cols > 0 && Number.isSafeInteger(index) && index >= 0, "sprite geometry");
  const region = {left: ox + (index % cols) * cw, top: oy + Math.floor(index / cols) * ch, width: cw, height: ch};
  const scale = sprite.scale ?? 1;
  const rawShift = sprite.shift ?? [0, 0];
  const own = Array.isArray(rawShift) ? [rawShift[0], rawShift[1]] : [rawShift?.x, rawShift?.y];
  const shift = [own[0] + offset[0], own[1] + offset[1]];
  const tint = spriteColor(sprite.tint);
  requireLayout(Number.isFinite(scale) && scale > 0 && shift.every(Number.isFinite) && tint.every(Number.isFinite), "sprite transform");
  const width = Math.round(region.width * scale * pixelsPerTile / 32);
  const height = Math.round(region.height * scale * pixelsPerTile / 32);
  const x = Math.round(shift[0] * pixelsPerTile - width / 2);
  const y = Math.round(shift[1] * pixelsPerTile - height / 2);
  requireLayout(width > 0 && height > 0 && Number.isSafeInteger(x) && Number.isSafeInteger(y), "sprite bounds");
  return {
    path, role: spriteRole(sprite), filename: sprite.filename, region, frames: 1, animationSpeed: 1,
    scale, shift, x, y, width, height, renderLayer, secondaryDrawOrder: 0,
    blend: sprite.blend_mode ?? "normal", tint,
    tintAsOverlay: !!sprite.tint_as_overlay, runtimeTint: !!sprite.apply_runtime_tint,
  };
}

function splitAtCutY(layer, cutY, pixelsPerTile) {
  if (cutY == null) return [[layer], []];
  const cutPx = Math.round(cutY * pixelsPerTile);
  if (cutPx <= layer.y) return [[layer], []];
  if (cutPx >= layer.y + layer.height) return [[], [layer]];
  const upperH = cutPx - layer.y, lowerH = (layer.y + layer.height) - cutPx;
  const {left, top, width: rw, height: rh} = layer.region;
  const srcSplit = rh > 1 ? Math.max(1, Math.min(rh - 1, Math.round((upperH / layer.height) * rh))) : rh;
  const upper = {
    ...layer, y: layer.y, height: upperH,
    shift: [layer.shift[0], (layer.y + upperH / 2) / pixelsPerTile],
    region: {left, top, width: rw, height: srcSplit},
  };
  const lower = {
    ...layer, y: cutPx, height: lowerH,
    shift: [layer.shift[0], (cutPx + lowerH / 2) / pixelsPerTile],
    region: {left, top: top + srcSplit, width: rw, height: Math.max(1, rh - srcSplit)},
  };
  return [[lower], [upper]];
}

const visibleRoles = new Set(["body", "glow"]);

function validateLayerOptions(options) {
  const {pixelsPerTile = 64} = options ?? {};
  requireLayout(Number.isFinite(pixelsPerTile) && pixelsPerTile > 0, "pixelsPerTile");
  return {pixelsPerTile};
}

/** Prepare normalized layers for one elevated deck direction, compatible with `selectDeck`. */
export function deckLayers(type, direction, prototype, options = {}) {
  const {pixelsPerTile} = validateLayerOptions(options);
  const deck = deckPictures(type, direction, prototype, (sprite, col1, count) => {
    const list = Array.isArray(sprite?.layers) ? sprite.layers : [sprite];
    const visible = list.filter(s => visibleRoles.has(spriteRole(s)));
    requireLayout(visible.length === 1, "expected one visible layer per deck strip");
    const s = visible[0];
    return [normalizeSprite(s, {
      path: `deck[${col1}]`,
      index: col1 - 1,
      columns: s.line_length || s.variation_count || count || 1,
      pixelsPerTile,
      renderLayer: "elevated-object",
    })];
  });
  const order = prototype.pictures.render_layers;
  const deckRenderLayers = [order.stone_path_lower, order.stone_path, order.screw, order.metal];
  for (let i = 0; i < 4; i++) deck.layers[i][0].renderLayer = deckRenderLayers[i];
  const fences = prototype.fence_pictures;
  const backRl = fences?.back_fence_render_layer ?? "elevated-lower-object";
  const frontRl = fences?.front_fence_render_layer ?? "elevated-higher-object";
  const backUpperRl = fences?.back_fence_render_layer_secondary ?? backRl;
  const frontUpperRl = fences?.front_fence_render_layer_secondary ?? frontRl;
  for (const [sideIndex, side] of deck.sides.entries()) {
    const split = deckSplit(type, direction, sideIndex);
    for (const [i, seg] of side.entries()) {
      const front = deckFront(type, direction, sideIndex, i);
      const lowerRl = front ? frontRl : backRl;
      const upperRl = split || front ? frontUpperRl : backUpperRl;
      for (const pair of Object.values(seg)) {
        pair[0][0].renderLayer = lowerRl;
        pair[1][0].renderLayer = upperRl;
      }
    }
  }
  return deck;
}

/** Prepare normalized layers for a rail-ramp or rail-support transition, compatible with `selectTransition`. */
export async function transitionLayers(type, direction, prototype, options = {}) {
  const {pixelsPerTile} = validateLayerOptions(options);
  const state = await transitionPictures(type, direction, prototype, ({layers: sprites, index, offset, cutY, columns}) => {
    const lower = [], upper = [];
    const flat = sprites.flatMap(s => Array.isArray(s?.layers) ? s.layers : [s]);
    for (let i = 0; i < flat.length; i++) {
      const sprite = flat[i];
      if (!visibleRoles.has(spriteRole(sprite))) continue;
      const layer = normalizeSprite(sprite, {
        path: `${type}[${i}]`,
        index,
        columns: sprite.line_length || sprite.direction_count || columns || 1,
        offset,
        pixelsPerTile,
        renderLayer: "object",
      });
      const [lo, hi] = splitAtCutY(layer, cutY, pixelsPerTile);
      lower.push(...lo);
      upper.push(...hi);
    }
    return [lower, upper];
  });
  if (state.type === "rail-ramp") {
    const a = prototype.pictures.render_layers, b = prototype.pictures.secondary_render_layers;
    const fences = prototype.fence_pictures;
    for (const l of state.path) l.renderLayer = a.stone_path;
    for (const l of state.upper) l.renderLayer = b.stone_path;
    for (const l of state.front) l.renderLayer = a.front_end;
    for (const l of state.back) l.renderLayer = a.back_end;
    const upperSet = new Set(state.upper);
    const rearRl = fences?.back_fence_render_layer ?? "lower-object-above-shadow";
    const nearRl = fences?.front_fence_render_layer_secondary ?? "elevated-higher-object";
    const highRl = fences?.front_fence_render_layer_secondary ?? b.metal;
    for (const fence of Object.values(state.fences ?? {})) {
      for (const l of fence.object) l.renderLayer = a.tie;
      for (const l of fence.high) l.renderLayer = highRl;
      for (const l of fence.rear ?? []) if (!upperSet.has(l)) l.renderLayer = rearRl;
      for (const l of fence.near ?? []) l.renderLayer = nearRl;
    }
  }
  return state;
}
