import fs from "node:fs";
import {cp, mkdir, readFile, rename, writeFile} from "node:fs/promises";
import {dirname, join} from "node:path";
import {Readable} from "node:stream";
import {base, emitDump, game, installation} from "./installation.mjs";
import {program} from "../../packages/service/src/acquisition/paths.js";
import {openService} from "../../packages/service/src/index.js";
import {replace} from "../../packages/service/test/faulty.mjs";

const spec = {game, mods: [base]}, selection = "clusterio.default";
const icon = {kind: "icon", type: "item", name: "iron"};

export async function within(promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Still waiting after two seconds")), 2000);
  });
  try { return await Promise.race([promise, timeout]); }
  finally { clearTimeout(timer); }
}

// A slow file unrelated to artwork. A close must destroy even a stream that never delivers a chunk.
function hold(t, files) {
  const stream = fs.createReadStream, order = [];
  const gates = files.map(() => Promise.withResolvers());
  replace(t, fs, "createReadStream", (file, ...args) => {
    const i = files.indexOf(file);
    if (i < 0) return stream(file, ...args);
    order.push(i);
    const input = new Readable({read() {}});
    gates[i].resolve(input);
    return input;
  });
  return {order, at: i => within(gates[i].promise), async release(i) {
    const file = await gates[i].promise;
    file.push("slow");
    file.push(null);
  }};
}

export async function fixture(t, versions = [game]) {
  const f = await installation(t), clientRoot = join(f.dir, "clients");
  await mkdir(dirname(join(f.client, program)), {recursive: true});
  await rename(f.executable, join(f.client, program));
  await writeFile(join(f.client, "slow"), "slow");
  const dirs = [];
  for (const [i, version] of versions.entries()) {
    const folder = join(clientRoot, "folder-" + i);
    dirs.push(folder);
    await cp(f.client, folder, {recursive: true});
    for (const name of ["base", "quality"]) {
      await writeFile(join(folder, "data", name, "info.json"), JSON.stringify({name, version}));
    }
    const doc = join(folder, "doc-html/runtime-api.json");
    await writeFile(doc, (await readFile(doc, "utf8")).replace(game, version));
  }
  const options = {directory: join(f.dir, "private"), clientRoot, prepareIcons: true,
    run: (_, args, {cwd}) => emitDump(cwd, {item: {iron: {icon: "__base__/unused.png"}}, recipe: {}})};
  return {dirs, options, stall: () => hold(t, dirs.map(folder => join(folder, "slow")))};
}

export async function saved(t, versions) {
  const f = await fixture(t, versions);
  const first = await openService(f.options);
  try {
    const {revision} = await first.select(selection, spec, {packId: 1});
    if (!revision) throw new Error("Setup fixture failed to select a revision");
    await first.declare("reader", {required: [icon]});
    return {...f, revision, options: {...f.options, run: () => { throw new Error("Unexpected Factorio definition run"); }}};
  } finally { await first.close(); }
}
