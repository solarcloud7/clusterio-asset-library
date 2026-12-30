import {hash} from "node:crypto";
import {glob, link, lstat, mkdir, mkdtemp, readFile, rename, rm} from "node:fs/promises";
import {basename, dirname, join, resolve} from "node:path";
import {PNG} from "pngjs";
import {openReference} from "./index.js";
import {verifyMarkedFrames} from "./timing.js";

export const collectionRoot = () => resolve(process.env.FACTORIO_CAPTURE_DIRECTORY || ".local/captures/collection");
const sha = value => hash("sha256", value);

async function linkOnce(source, dest) {
  if (!(await lstat(source)).isFile()) throw new Error("Expected a regular capture file: " + source);
  try { await link(source, dest); } catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (sha(await readFile(source)) !== sha(await readFile(dest))) throw new Error("Conflicting file: " + dest);
  }
}

// Publish complete directories only. A different observation of the same request must never replace a pin.
export async function importReference(source, collection, key) {
  const ref = await openReference(source, key);
  await verifyMarkedFrames(ref.request.scene, async tick =>
    PNG.sync.read(await readFile(join(ref.folder, tick + ".png"))));
  const captures = join(collection, "captures");
  const target = join(captures, key);
  try {
    await lstat(target);
    await openReference(collection, key, ref.evidence);
    return "existing";
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const definition = join(collection, "definitions", ref.request.original.inputKey);
  await mkdir(definition, {recursive: true});
  await linkOnce(ref.dumpPath, join(definition, "data-raw-dump.json"));
  const identity = join(dirname(ref.dumpPath), "identity.json");
  try {
    const {identitySha256, ...record} = JSON.parse(await readFile(identity));
    if (identitySha256 !== sha(JSON.stringify(record)) || identitySha256 !== sha(JSON.stringify(ref.request.original))) {
      throw new Error("Definition identity mismatch");
    }
    await linkOnce(identity, join(definition, "identity.json"));
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  await mkdir(captures, {recursive: true});
  const stage = await mkdtemp(join(captures, ".import-"));
  try {
    for (const name of ["manifest.json", ...Object.keys(ref.files)]) {
      if (!/^(manifest\.json|runtime\.json|(?:empty|\d+)\.(?:json|png|bp))$/.test(name)) throw new Error("Unexpected artifact");
      await linkOnce(join(ref.folder, name), join(stage, name));
    }
    await rename(stage, target);
  } finally { await rm(stage, {recursive: true, force: true}); }
  return "added";
}

if (import.meta.main) {
  const collection = collectionRoot();
  const inputs = process.argv.slice(2);
  if (!inputs.length) throw new Error("Supply one or more private capture roots");
  for (const cwd of inputs) {
    for await (const path of glob("**/captures/*/manifest.json", {cwd})) {
      const key = basename(dirname(path));
      if (!/^[a-f0-9]{64}$/.test(key)) continue;
      const source = resolve(cwd, dirname(path), "../..");
      if (source === collection) continue;
      try {
        console.log(key, await importReference(source, collection, key));
      } catch (error) {
        console.error(key, error.message);
        process.exitCode = 1;
      }
    }
    for await (const path of glob("**/comparisons.json", {cwd})) {
      const file = resolve(cwd, path);
      if (file.startsWith(collection + "/") || file.startsWith(collection + "\\")) continue;
      const folder = join(collection, "notes", sha(await readFile(file)));
      await mkdir(folder, {recursive: true});
      await linkOnce(file, join(folder, "comparisons.json"));
    }
  }
}
