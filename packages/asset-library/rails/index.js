// Ground rail selection for Factorio, rule version 1.
// This file is complete on its own. Copy it unchanged to serve it from a static site.

/** The version of both the selection rule and the profile format. */
export const ruleVersion = 1;

// How many of the 16 headings each type distinguishes when it selects columns.
const selectionHeadings = new Map([
  ["straight-rail", 8], ["half-diagonal-rail", 8], ["curved-rail-a", 16], ["curved-rail-b", 16],
]);

const within = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
const isText = value => typeof value === "string" && value !== "";
const isDigest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const isHeading = value => within(value, 0, 14) && value % 2 === 0;
const rowKey = ({name, direction}) => name + "|" + direction;

function isCorrupt({rows, gaps}) {
  if (!Array.isArray(rows) || !Array.isArray(gaps)) return true;
  const typeOf = new Map(), idOf = new Map(), nameOf = new Map(), countOf = new Map(), keys = new Set();
  // The first row to mention a value decides what every later row must agree with.
  const agrees = (map, key, value) => {
    if (!map.has(key)) map.set(key, value);
    return map.get(key) === value;
  };
  for (const row of rows) {
    if (!row || !selectionHeadings.has(row.type) || !isText(row.name) || !isHeading(row.direction)
      || !isHeading(row.bodyDirection) || !within(row.count, 1, 8)) return true;
    const {prototypeId1: id = null} = row;
    if (id !== null && (!within(id, 1, 65535) || !agrees(nameOf, id, row.name))) return true;
    if (!agrees(typeOf, row.name, row.type) || !agrees(idOf, row.name, id)
      || !agrees(countOf, row.name + "|" + row.bodyDirection, row.count)) return true;
    const key = rowKey(row);
    if (keys.has(key)) return true;
    keys.add(key);
  }
  return gaps.some(gap => !gap?.key || !isText(gap.key.type) || !isText(gap.key.name) || !isHeading(gap.key.direction)
    || !isText(gap.part) || gap.part === "profile" || !isText(gap.reason) || keys.has(rowKey(gap.key)));
}

function profileProblem(profile) {
  if (profile === undefined || profile === null) return "Missing rail profile";
  if (profile.ruleVersion !== ruleVersion) return "Incompatible rail rule version";
  const {revision, definitionIdentity, build, prototypeChecksum, captureDigest} = profile;
  if (!isDigest(revision)) return "Invalid rail profile revision";
  if (!within(build, 1, Number.MAX_SAFE_INTEGER) || typeof prototypeChecksum !== "string" || !/^\d+$/.test(prototypeChecksum)
    || captureDigest !== undefined && !isDigest(captureDigest)) return "Invalid rail measurement identity";
  if (definitionIdentity?.build !== build || definitionIdentity.prototypeChecksum !== prototypeChecksum) {
    return "Rail measurement does not match its definitions";
  }
  if (isCorrupt(profile)) return "Corrupt rail profile";
}

/** Check a whole profile once, before using it or loading its artwork. */
export function profileGap(profile) {
  const reason = profileProblem(profile);
  if (reason) return {key: null, part: "profile", reason};
}

// CRC32 followed by six rounds of the Jenkins 32-bit integer mix. Truncate before
// unsigned right shifts so sign extension cannot change the upper bits.
function placementHash(x, y, heading, id) {
  const data = new DataView(new ArrayBuffer(11));
  data.setInt32(0, x * 256, true);
  data.setInt32(4, y * 256, true);
  data.setUint8(8, heading);
  data.setUint16(9, id, true);
  let crc = -1;
  for (let i = 0; i < 11; i++) {
    crc ^= data.getUint8(i);
    for (let bit = 0; bit < 8; bit++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0);
  }
  let hash = ~crc;
  hash = (Math.imul(hash, 4097) + 0x7ed55d16) >>> 0;
  hash = hash ^ 0xc761c23c ^ (hash >>> 19);
  hash = (Math.imul(hash, 33) + 0x165667b1) >>> 0;
  hash = (hash + 0xd3a2646c) ^ (hash << 9);
  hash = (Math.imul(hash, 9) + 0xfd7046c5) >>> 0;
  return (hash ^ 0xb55a4f09 ^ (hash >>> 16)) >>> 0;
}

/** Select the five one-based columns Factorio draws for one placed rail, or explain why it is unknown. */
export function groundColumns(profile, placement) {
  const rejected = profileGap(profile);
  if (rejected) return rejected;
  const {type, name, direction, x, y} = placement ?? {};
  const gap = reason => ({key: {type, name, direction}, part: "body", reason});
  if (!selectionHeadings.has(type)) return gap("Unsupported rail type");
  if (!isHeading(direction)) return gap("Unsupported rail heading");
  if (!Number.isFinite(x) || !Number.isFinite(y)) return gap("Invalid rail position");
  // The game stores a position as signed 32-bit integers in units of 1/256 tile.
  if (![x, y].every(value => value >= -(2 ** 23) && value <= 2 ** 23 - 1 / 256)) return gap("Rail position out of range");
  if (![x, y].every(value => Number.isInteger(value * 256))) return gap("Invalid rail position");

  const matches = row => row.type === type && row.name === name && row.direction === direction;
  const recorded = profile.gaps.find(({key}) => matches(key));
  if (recorded) return {...recorded, key: {type, name, direction}};
  const row = profile.rows.find(matches);
  if (!row) return gap("Rail is not in the profile");
  const {bodyDirection, prototypeId1 = null, count} = row;
  if (prototypeId1 === null) return gap("Missing measured rail ID");

  // The heading below only feeds the hash. Which picture to draw is the pack's own choice, in bodyDirection.
  let value = placementHash(x, y, direction % /** @type {number} */ (selectionHeadings.get(type)), prototypeId1);
  const next = () => {
    const column = 1 + value % count;
    value = Math.floor(value / count);
    return column;
  };
  const columns1 = {stone_path_background: next(), stone_path: next(), ties: next(), backplates: next()};
  // Backplates and metals share the fourth draw.
  return {revision: profile.revision, bodyDirection, columns1: {...columns1, metals: columns1.backplates}};
}

/** The same one-based column for all five pieces, for enumerating a sheet. */
export function uniformColumns(column1) {
  if (!within(column1, 1, 8)) throw new RangeError("Expected a one-based rail column from 1 to 8");
  return {stone_path_background: column1, stone_path: column1, ties: column1, backplates: column1, metals: column1};
}

const railCompass = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
const groundPieces = [
  ["stone_path_background", "stone_path_lower", "rail-stone-path-lower"],
  ["stone_path", "stone_path", "rail-stone-path"],
  ["ties", "tie", "rail-tie"],
  ["backplates", "screw", "rail-screw"],
  ["metals", "metal", "rail-metal"],
];
const validRoles = new Set(["body", "shadow", "light", "glow"]);

function railColor(value) {
  if (!value) return [1, 1, 1, 1];
  const rgba = Array.isArray(value) ? value : [value.r, value.g, value.b, value.a];
  const unit = rgba.some(v => v > 1) ? 255 : 1;
  return [0, 0, 0, unit].map((missing, i) => Math.max(0, Math.min(1, (rgba[i] ?? missing) / unit)));
}

function railSheet(sprite) {
  const {x, y, position, width, height, size} = sprite;
  const [left, top] = x || y || position === undefined ? [x ?? 0, y ?? 0]
    : Array.isArray(position) ? position : [position?.x, position?.y];
  const [w, h] = Array.isArray(size) ? size : [size, size];
  return {x: left, y: top, width: width ?? w, height: height ?? h};
}

function railBounds(layers) {
  if (!layers.length) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const {x, y, width, height} of layers) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height);
  }
  return {width: right - left, height: bottom - top, anchorX: -left, anchorY: -top};
}

/** Select normalized layers for one ground rail prototype and heading without parsing raw sprite JSON. */
export function groundRailLayers(prototype, options = {}) {
  const layers = [], gaps = [], excluded = [];
  if (!prototype || typeof prototype !== "object" || Array.isArray(prototype)) {
    return {layers, bounds: null, gaps: [{path: "prototype", reason: "missing-prototype"}], excluded};
  }
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    return {layers, bounds: null, gaps: [{path: "options", reason: "invalid-options"}], excluded};
  }
  const {direction = 0, columns1 = uniformColumns(1), pixelsPerTile = 64, roles = ["body", "glow"]} = /** @type {any} */ (options);
  if (!isHeading(direction)) gaps.push({path: "direction", reason: "invalid-direction"});
  if (!Number.isFinite(pixelsPerTile) || pixelsPerTile <= 0) gaps.push({path: "pixelsPerTile", reason: "invalid-pixels-per-tile"});
  if (!Array.isArray(roles) || !roles.every(r => validRoles.has(r))) gaps.push({path: "roles", reason: "invalid-roles"});
  if (!columns1 || typeof columns1 !== "object" || Array.isArray(columns1)
    || groundPieces.some(([piece]) => !within(columns1[piece], 1, 8))) {
    gaps.push({path: "columns1", reason: "invalid-frame"});
  }
  if (gaps.length) return {layers, bounds: null, gaps, excluded};

  const pictures = prototype.pictures;
  if (!pictures || typeof pictures !== "object" || Array.isArray(pictures)) {
    return {layers, bounds: null, gaps: [{path: "pictures", reason: "missing-graphics"}], excluded};
  }
  const requestedKey = railCompass[direction / 2];
  const slot = Object.hasOwn(pictures, requestedKey) ? pictures[requestedKey] : undefined;
  const isSlotObj = slot && typeof slot === "object" && !Array.isArray(slot);
  let bodyDirection = direction;
  let invalidAlias = false;
  if (isSlotObj && Object.hasOwn(slot, "alias")) {
    const aliasIdx = typeof slot.alias === "string" ? railCompass.indexOf(slot.alias) : -1;
    if (aliasIdx < 0) invalidAlias = true;
    else bodyDirection = aliasIdx * 2;
  } else if (isSlotObj && Object.keys(slot).length === 0 && direction >= 8
    && (prototype.type === "straight-rail" || prototype.type === "half-diagonal-rail")) {
    bodyDirection = direction - 8;
  }
  const key = railCompass[bodyDirection / 2];
  for (const other of railCompass) {
    if (other !== key && Object.hasOwn(pictures, other)) excluded.push({path: "pictures." + other, reason: "direction"});
  }
  if (Object.hasOwn(pictures, "rail_endings")) excluded.push({path: "pictures.rail_endings", reason: "connections"});
  if (Object.hasOwn(pictures, "segment_visualisation_endings")) excluded.push({path: "pictures.segment_visualisation_endings", reason: "interface"});

  const body = invalidAlias || !Object.hasOwn(pictures, key) ? undefined : pictures[key];
  if (invalidAlias || !body || typeof body !== "object" || Array.isArray(body) || Object.hasOwn(body, "alias")) {
    return {layers, bounds: null, gaps: [{path: "pictures." + requestedKey, reason: "missing-direction"}], excluded};
  }
  if (Object.keys(body).length === 0) {
    return {layers, bounds: null, gaps: [{path: `pictures.${key}.metals`, reason: "missing-graphics"}], excluded};
  }
  if (Object.hasOwn(body, "segment_visualisation_middle")) {
    excluded.push({path: `pictures.${key}.segment_visualisation_middle`, reason: "interface"});
  }

  const rlMap = pictures.render_layers ?? {};
  for (const [piece, rlKey, fallbackRl] of groundPieces) {
    const node = body[piece];
    const basePath = `pictures.${key}.${piece}`;
    if (node == null) {
      if (piece === "metals") gaps.push({path: basePath, reason: "missing-graphics"});
      continue;
    }
    const entries = Array.isArray(node.layers) ? node.layers.map((s, i) => [s, `${basePath}.layers[${i}]`]) : [[node, basePath]];
    const col1 = columns1[piece];
    const renderLayer = rlMap[rlKey] ?? fallbackRl;
    for (const [sprite, path] of entries) {
      if (!sprite || typeof sprite !== "object") { gaps.push({path, reason: "unsupported-layer"}); continue; }
      const role = sprite.draw_as_shadow ? "shadow" : sprite.draw_as_glow ? "glow" : sprite.draw_as_light ? "light" : "body";
      if (!roles.includes(role)) { excluded.push({path, reason: role}); continue; }
      const count = sprite.variation_count ?? 1;
      if (!within(count, 1, 65535) || col1 > count) { gaps.push({path, reason: "invalid-frame"}); continue; }
      const sheet = railSheet(sprite);
      const cols = sprite.line_length || count || 1;
      if (!isText(sprite.filename) || !within(sheet.x, 0, Number.MAX_SAFE_INTEGER) || !within(sheet.y, 0, Number.MAX_SAFE_INTEGER)
        || !within(sheet.width, 1, Number.MAX_SAFE_INTEGER) || !within(sheet.height, 1, Number.MAX_SAFE_INTEGER)
        || !within(cols, 1, Number.MAX_SAFE_INTEGER)) {
        gaps.push({path, reason: "invalid-geometry"});
        continue;
      }
      const idx = col1 - 1;
      const region = {left: sheet.x + (idx % cols) * sheet.width, top: sheet.y + Math.floor(idx / cols) * sheet.height,
        width: sheet.width, height: sheet.height};
      const scale = sprite.scale ?? 1;
      const rawShift = sprite.shift ?? [0, 0];
      const shift = Array.isArray(rawShift) ? [rawShift[0], rawShift[1]] : [rawShift?.x, rawShift?.y];
      const tint = railColor(sprite.tint);
      if (!Number.isFinite(scale) || scale <= 0 || shift.length !== 2 || !shift.every(Number.isFinite) || !tint.every(Number.isFinite)) {
        gaps.push({path, reason: "invalid-transform"});
        continue;
      }
      const width = Math.round(region.width * scale * pixelsPerTile / 32);
      const height = Math.round(region.height * scale * pixelsPerTile / 32);
      const x = Math.round(shift[0] * pixelsPerTile - width / 2);
      const y = Math.round(shift[1] * pixelsPerTile - height / 2);
      if (width < 1 || height < 1 || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
        gaps.push({path, reason: "invalid-transform"});
        continue;
      }
      layers.push({
        path, role, filename: sprite.filename, region, frames: 1, animationSpeed: 1,
        scale, shift, x, y, width, height, renderLayer, secondaryDrawOrder: 0,
        blend: sprite.blend_mode ?? "normal", tint,
        tintAsOverlay: !!sprite.tint_as_overlay, runtimeTint: !!sprite.apply_runtime_tint,
      });
    }
  }
  return {layers, bounds: railBounds(layers), gaps, excluded};
}
