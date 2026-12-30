// Only local File objects from the picker. Never follow a URL or run a scene driver.
async function digest(bytes) {
  if (!globalThis.crypto?.subtle) throw new Error("Open the offline viewer or use HTTPS for SHA-256 checks.");
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
}
const identity = value => digest(new TextEncoder().encode(JSON.stringify(value)));
const validSize = n => Number.isInteger(n) && n > 0 && n <= 8192;

async function reference(path, manifest, files) {
  const {evidence, ...body} = manifest;
  const {scene, original} = body.request;
  const key = await identity(body.request);
  const folder = path.slice(0, -"manifest.json".length);
  if (body.schema !== 1 || folder.split("/").at(-2) !== key || await identity(body) !== evidence) {
    throw new Error("Capture identity mismatch in " + path);
  }
  if (!validSize(scene.width) || !validSize(scene.height) || scene.width * scene.height > 16777216
    || !Number.isInteger(scene.pixelsPerTile) || scene.pixelsPerTile < 16 || scene.pixelsPerTile > 128
    || !Array.isArray(scene.entities) || !scene.frames?.length || !scene.frames.every(Number.isSafeInteger)) {
    throw new Error("Unsupported capture framing in " + path);
  }
  const ticks = scene.frames.map(String);
  if (body.files["empty.png"]) ticks.push("empty");
  async function read(name) {
    const file = files.get(folder + name);
    if (!file) throw new Error("Missing " + name + " in " + scene.name);
    const bytes = await file.arrayBuffer();
    if (await digest(bytes) !== body.files[name]) throw new Error("Digest mismatch for " + name + " in " + scene.name);
    return bytes;
  }
  async function load(tick) {
    if (!ticks.includes(tick)) throw new Error("No capture at this tick.");
    const [png, data] = await Promise.all([read(tick + ".png"), read(tick + ".json")]);
    const frame = JSON.parse(new TextDecoder().decode(data));
    if (frame.screenshotTick !== (tick === "empty" ? scene.emptyTick : Number(tick))
        || tick !== "empty" && frame.observationTick !== Number(tick)) throw new Error("Observation tick mismatch");
    return {png, frame};
  }
  const review = /(^|\/)review\/captures\//.test(path);
  const label = (review ? "Review only · " : "") + [scene.name, original.game, original.prototypeChecksum, evidence.slice(0, 8)].join(" · ");
  return {label, key, evidence, scene, original, ticks, load};
}

export async function openCaptures(selection) {
  const files = new Map(selection.map(file => [file.webkitRelativePath, file]));
  const runs = new Map(), saved = [], errors = [];
  for (const [path, file] of files) {
    try {
      if (file.name === "manifest.json" && /[a-f0-9]{64}\/manifest\.json$/.test(path)) {
        const run = await reference(path, JSON.parse(await file.text()), files);
        runs.set(run.evidence, run);
      }
      if (file.name === "comparisons.json") {
        const pairs = JSON.parse(await file.text());
        if (!Array.isArray(pairs)) throw new Error("Expected a comparison list.");
        for (const pair of pairs) {
          const render = pair?.b?.render;
          if (render !== undefined) {
            const image = files.get(path.slice(0, -"comparisons.json".length) + render + ".png");
            if (!image || !/^[a-f0-9]{64}$/.test(render) || pair.a?.evidence !== pair.b.evidence
                || pair.a?.tick !== pair.b.tick) {
              errors.push("Missing or mismatched render for " + pair.label);
              continue;
            }
            pair.b.file = {name: String(pair.b.label), render, async arrayBuffer() {
              const bytes = await image.arrayBuffer();
              if (await digest(bytes) !== render) throw new Error("Digest mismatch for " + this.name);
              return bytes;
            }};
          }
          saved.push(pair);
        }
      }
    } catch (error) { errors.push(error.message); }
  }
  const captures = [...runs.values()].sort((a, b) => a.label.localeCompare(b.label));
  if (!captures.length) throw new Error(errors[0] ?? "No capture manifests found. Select a capture folder or its parent.");
  const exists = side => runs.get(side?.evidence)?.ticks.includes(String(side.tick));
  const pairs = saved.filter(pair => {
    if (typeof pair?.label !== "string" || !exists(pair.a) || !exists(pair.b)) return false;
    return !pair.focus || runs.get(pair.a.evidence).scene.entities.some(e => placeKey(e) === placeKey(pair.focus));
  });
  if (pairs.length !== saved.length) errors.push("Some saved comparisons need other captures, ticks or placements.");
  return {runs, captures, pairs, errors};
}

export const placeKey = ({name, x, y, direction}) => JSON.stringify([name, x, y, direction]);

export function positions(scene) {
  const places = new Map();
  for (const {name, x, y, direction} of scene.entities) {
    const key = placeKey({name, x, y, direction});
    const bearing = ["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"][direction];
    places.set(key, {key, name, x, y, direction, label: name + " · " + bearing + " · " + x + ", " + y});
  }
  return [...places.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export function observation(frame, focus) {
  if (!frame || !focus) return;
  const entity = Object.values(frame.entities ?? {}).find(e => e.name === focus.name && e.x === focus.x && e.y === focus.y);
  if (!entity) return "Absent at this tick";
  const state = entity.unit && Object.values(frame.observed ?? {}).find(e => e.unit === entity.unit);
  return {...entity, ...state};
}
