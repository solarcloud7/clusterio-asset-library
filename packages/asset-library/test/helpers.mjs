import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {PNG} from "pngjs";

export function makePng(width, height, rgba) {
  const png = new PNG({width, height});
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = typeof rgba === "function" ? rgba(x, y) : rgba;
      const i = (y * width + x) * 4;
      png.data[i] = c[0];
      png.data[i + 1] = c[1];
      png.data[i + 2] = c[2];
      png.data[i + 3] = c[3];
    }
  }
  return PNG.sync.write(png);
}

export const pixelAt = (buf, w, x, y) => [...buf.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];

// Build a 4-way sprite object from a shared filename, per-direction filenames, or null (layers-only template).
export function fourWay(spec, extra = {}) {
  const dirs = ["north", "east", "south", "west"];
  if (spec == null) {
    return Object.fromEntries(dirs.map(dir => [dir, {...extra}]));
  }
  if (typeof spec === "string") {
    return Object.fromEntries(dirs.map(dir => [dir, {filename: spec, ...extra}]));
  }
  return Object.fromEntries(dirs.map(dir => [dir, {filename: spec[dir], ...extra}]));
}

// Create a temporary base/graphics + cache directory tree and clean it up via t.after.
export async function tempTextureRoot(t, prefix, files = {}) {
  const tmp = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(tmp, {recursive: true, force: true}));
  const baseDir = join(tmp, "base");
  const cacheDir = join(tmp, "cache");
  await mkdir(join(baseDir, "graphics"), {recursive: true});
  for (const [rel, data] of Object.entries(files)) {
    const target = join(baseDir, rel);
    await mkdir(dirname(target), {recursive: true});
    await writeFile(target, data);
  }
  return {tmp, baseDir, cacheDir};
}
