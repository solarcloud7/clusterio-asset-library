// Standalone daylight signal rules. The application supplies observed state,
// links at the same position and rail layer, and its own frame renderer.
export const signalRuleVersion = 1;

const regular = "rail-signal", chain = "rail-chain-signal";
const passes = [
  {rail_piece: "rail-chain-signal-metal", structure: "floor-mechanics"},
  {rail_piece: "elevated-rail-stone-path-lower", structure: "elevated-rail-stone-path",
    upper_rail_piece: "elevated-rail-screw"},
];
const colors = ["red", "yellow", "green", "blue"];
const index = (i, count) => Number.isSafeInteger(i) && i >= 0 && i < count;
const coordinate = v => Number.isFinite(v) && Number.isSafeInteger(v * 256);
const signalType = type => type === regular || type === chain;
const rows = 16 * 3 * 4;

// Half-tile displacements from the physical end, for the two possible
// signal headings. Rotate these four rows to cover the other quadrants.
const offsets = [
  [[-3, 1], [-3, -1]],
  [[-3, 1], [-1, -3]],
  [[-3, -1], [-1, -3]],
  [[-3, -1], [1, -3]],
];

export function signalSites(ends) {
  if (!Array.isArray(ends) || ends.length !== 2) return;
  for (const end of ends) {
    if (!Array.isArray(end) || end.length !== 4 || !coordinate(end[0]) || !coordinate(end[1]) ||
      !index(end[2], 16) || !index(end[3], 2)) return;
  }
  const sites = [];
  for (const [i, [x, y, heading, layer]] of ends.entries()) {
    // Relative to the inward tangent, a rail can turn one step either way.
    const turn = (ends[1 - i][2] - heading + 25) % 16;
    if (turn > 2) return;
    for (const side of [0, 1]) {
      const direction = (heading + side * 8) % 16;
      let [dx, dy] = offsets[direction % 4][side];
      for (let q = 0; q < (direction >> 2); q++) [dx, dy] = [-dy, dx];
      sites.push({x: x + dx / 2, y: y + dy / 2, direction, layer, turn});
    }
  }
  return sites;
}

function check(ok, field) {
  if (!ok) throw new RangeError("Unsupported signal layout: " + field);
}

function visible(sprite, role) {
  const source = sprite?.layers ?? [sprite];
  check(Array.isArray(source), role);
  const layers = source.filter(s => !s?.draw_as_shadow && !s?.draw_as_light && !s?.draw_as_glow);
  check(layers.length, role);
  const first = layers[0];
  for (const s of layers) {
    check(s?.filename && !s.filenames && !s.stripes && !s.layers && !s.apply_runtime_tint &&
      (s.variation_count ?? 1) === 1 && Number.isSafeInteger(s.frame_count) && s.frame_count > 0 &&
      s.frame_count === first.frame_count && (s.direction_count ?? 1) === (first.direction_count ?? 1) &&
      (s.line_length == null || (Number.isSafeInteger(s.line_length) && s.line_length > 0)), role + " sprite");
  }
  return layers;
}

function offsetFor(shifts, direction, layer) {
  const base = layer ? -3 : 0;
  if (shifts == null) return [0, base];
  const shift = shifts[direction];
  const x = Array.isArray(shift) ? shift[0] : shift?.x;
  const y = Array.isArray(shift) ? shift[1] : shift?.y;
  check(Number.isFinite(x) && Number.isFinite(y), "piece shift");
  return [x, base + y];
}

// Build only the referenced frames. Two alignments can share a crop even
// when they refer to different sides of a junction. A shift changes placement.
export async function signalPictures(type, prototype, layer, render) {
  check(signalType(type) && index(layer, 2) && (prototype?.type == null || prototype.type === type),
    "type or rail layer");
  const set = prototype?.[layer ? "elevated_picture_set" : "ground_picture_set"];
  check(set?.structure && set.rail_piece, "picture set");
  /** @type {Record<string, any>} */
  const table = {version: signalRuleVersion, type, layer, handles: [], upper_rail_piece: null};
  const jobs = [];
  for (const role of ["rail_piece", "structure", "upper_rail_piece"]) {
    const structure = role === "structure", piece = set[role];
    if (role === "upper_rail_piece" && piece == null) continue;
    const renderLayer = structure ? set.structure_render_layer : piece.render_layer;
    check(renderLayer && renderLayer === passes[layer][role], role + " render layer");
    const layers = visible(structure ? piece : piece.sprites, role);
    const first = layers[0], frames = first.frame_count, rotations = first.direction_count ?? 1;
    // A layer with no line_length uses its own frame count even if the first
    // sheet wraps differently. Explicit line lengths take precedence per layer.
    const columns = layers.some(s => s.line_length == null) ? frames : first.line_length;
    check(Number.isSafeInteger(rotations) && rotations > 0 && Number.isSafeInteger(frames * rotations) &&
      (structure || rotations === 1), role + " directions");
    const entries = structure ? set.structure_align_to_animation_index : piece.align_to_frame_index;
    check(Array.isArray(entries) && entries.length === rows, role + " alignments");
    const shared = new Map();
    function slots(colorFrame) {
      return Array.from(entries, (value, alignment) => {
        check(index(value, structure ? rotations : frames), role + " frame");
        const id = structure ? value * frames + colorFrame : value;
        const offset = offsetFor(structure ? undefined : piece.shifts, Math.floor(alignment / 12), layer);
        const key = [id, ...offset].join(",");
        if (!shared.has(key)) {
          shared.set(key, jobs.length);
          jobs.push({layers, index: id, columns, offset, role, renderLayer});
        }
        return shared.get(key);
      });
    }
    if (structure) {
      const map = set.signal_color_to_structure_frame_index;
      /** @type {Record<string, unknown>} */
      const byColor = {};
      for (const color of colors) {
        if (color === "blue" && type !== chain) continue;
        if (!map || !Object.hasOwn(map, color)) continue;
        check(index(map[color], frames), color + " frame");
        byColor[color] = slots(map[color]);
      }
      check(Object.keys(byColor).length, "color map");
      table.structure = byColor;
    } else table[role] = slots();
  }
  for (const draw of jobs) {
    const handle = await render(draw);
    check(handle != null, "empty " + draw.role);
    table.handles.push(handle);
  }
  return table;
}

// Service sprite requests take the offset within a direction. Saved scene
// records and the prototype's flat frame tables use the absolute index.
export function signalAlignment(state) {
  if (!state) return;
  const {x, y, direction, turns} = state;
  if (!coordinate(x) || !coordinate(y) || !index(direction, 16) || !Array.isArray(turns)) return;
  for (const t of turns) if (!index(t, 3)) return;
  const turn = turns.length === 1 ? turns[0] : 1;
  const alignmentOffset0 = 4 * turn + (Math.floor(x) & 1) + 2 * (Math.floor(y) & 1);
  return {alignmentOffset0, alignmentIndex0: 12 * direction + alignmentOffset0};
}

export function selectSignal(table, state) {
  if (table?.version !== signalRuleVersion || !signalType(table.type) || !index(table.layer, 2) ||
    !Array.isArray(table.handles) || !state) return;
  const {turns, color, layer = table.layer} = state;
  if (layer !== table.layer || !colors.includes(color) || (color === "blue" && table.type !== chain)) return;
  const alignment = signalAlignment(state);
  if (!alignment) return;
  const result = {};
  for (const role of ["rail_piece", "structure", "upper_rail_piece"]) {
    // Only a confirmed attachment places metal on the rail.
    if (role !== "structure" && !turns.length) continue;
    if (role === "upper_rail_piece" && table[role] === null) continue;
    const lookup = role === "structure" ? table.structure?.[color] : table[role];
    const pass = passes[layer][role];
    if (!pass || !Array.isArray(lookup) || lookup.length !== rows) return;
    const slot = lookup[alignment.alignmentIndex0];
    if (!index(slot, table.handles.length) || table.handles[slot] == null) return;
    result[pass] = [table.handles[slot]];
  }
  return result;
}

function signalColor(value) {
  if (!value) return [1, 1, 1, 1];
  const rgba = Array.isArray(value) ? value : [value.r, value.g, value.b, value.a];
  const unit = rgba.some(v => v > 1) ? 255 : 1;
  return [0, 0, 0, unit].map((missing, i) => Math.max(0, Math.min(1, (rgba[i] ?? missing) / unit)));
}

/** Build normalized layer tables for a rail-signal or rail-chain-signal, compatible with `selectSignal`. */
export async function signalLayers(type, prototype, layer, {pixelsPerTile = 64} = {}) {
  check(Number.isFinite(pixelsPerTile) && pixelsPerTile > 0, "pixelsPerTile");
  return signalPictures(type, prototype, layer, ({layers: sprites, index: frameIndex, columns, offset, role, renderLayer}) =>
    sprites.map((sprite, i) => {
      const {x: sx, y: sy, position, width: sw, height: sh, size} = sprite;
      const [ox, oy] = sx || sy || position === undefined ? [sx ?? 0, sy ?? 0]
        : Array.isArray(position) ? position : [position?.x, position?.y];
      const [pw, ph] = Array.isArray(size) ? size : [size, size];
      const cw = sw ?? pw, ch = sh ?? ph;
      const cols = sprite.line_length ?? columns;
      check(Number.isSafeInteger(ox) && ox >= 0 && Number.isSafeInteger(oy) && oy >= 0
        && Number.isSafeInteger(cw) && cw > 0 && Number.isSafeInteger(ch) && ch > 0
        && Number.isSafeInteger(cols) && cols > 0, role + " geometry");
      const region = {left: ox + (frameIndex % cols) * cw, top: oy + Math.floor(frameIndex / cols) * ch, width: cw, height: ch};
      const scale = sprite.scale ?? 1;
      const rawShift = sprite.shift ?? [0, 0];
      const own = Array.isArray(rawShift) ? [rawShift[0], rawShift[1]] : [rawShift?.x, rawShift?.y];
      const shift = [own[0] + offset[0], own[1] + offset[1]];
      const tint = signalColor(sprite.tint);
      check(Number.isFinite(scale) && scale > 0 && shift.every(Number.isFinite) && tint.every(Number.isFinite), role + " transform");
      const width = Math.round(region.width * scale * pixelsPerTile / 32);
      const height = Math.round(region.height * scale * pixelsPerTile / 32);
      const x = Math.round(shift[0] * pixelsPerTile - width / 2);
      const y = Math.round(shift[1] * pixelsPerTile - height / 2);
      check(width > 0 && height > 0 && Number.isSafeInteger(x) && Number.isSafeInteger(y), role + " bounds");
      return {
        path: `${role}[${i}]`,
        role: "body",
        filename: sprite.filename,
        region,
        frames: 1,
        animationSpeed: 1,
        scale,
        shift,
        x,
        y,
        width,
        height,
        renderLayer,
        secondaryDrawOrder: 0,
        blend: sprite.blend_mode ?? "normal",
        tint,
        tintAsOverlay: !!sprite.tint_as_overlay,
        runtimeTint: !!sprite.apply_runtime_tint,
      };
    }));
}
