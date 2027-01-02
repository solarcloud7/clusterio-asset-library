import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {pathToFileURL} from "node:url";
import {libraries, normalizeGzip, saveTested} from "./release.mjs";

const workspace = await mkdtemp(join(tmpdir(), "graphics-package-"));
const packages = [...libraries];
const json = async path => JSON.parse(await readFile(path, "utf8"));

function pnpm(cwd, args, stdio = "inherit") {
  return execFileSync(process.execPath, [process.env.npm_execpath, ...args], {cwd, stdio, encoding: "utf8"});
}

async function copy(path) {
  const dest = join(workspace, path);
  await mkdir(dirname(dest), {recursive: true});
  await copyFile(path, dest);
}

try {
  // Recreate only the frozen dependency links. All runtime code must come from the archives.
  for (const file of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"]) await copy(file);
  const versions = new Map();
  for (const pkg of packages) {
    const path = `packages/${pkg}/package.json`;
    await copy(path);
    const {name, version} = await json(path);
    versions.set(name, version);
  }
  for (const file of ["package.json"]) assert.equal((await json(file)).private, true);
  pnpm(workspace, ["install", "--prefer-offline", "--frozen-lockfile", "--ignore-scripts"]);

  for (const pkg of packages) {
    const dir = join("packages", pkg);
    const dest = join(workspace, dir);
    const archive = join(workspace, pkg + ".tgz");
    const {files} = JSON.parse(pnpm(dir, ["pack", "--json", "--out", archive], "pipe"));
    assert.ok(files.some(file => file.path === "package.json"), `Missing manifest in ${pkg}`);
    for (const {path} of files) {
      const runtime = /^(README\.md|package\.json|[\w-]+\.(js|d\.ts))$/.test(path);
      const web = pkg === "plugin" && /^dist\/web\/(manifest\.json|static\/[\w-]+\.js(\.map)?)$/.test(path);
      const client = pkg === "asset-library" && /^(belts|client|entities|reader|images|machines|natural|offline|pipes|rails|vehicles)\/[\w-]+\.(js|d\.ts)$/.test(path);
      const controller = pkg === "plugin" && /^(controller\/[\w-]+\.js|web\/[\w-]+\.(js|jsx|css))$/.test(path);
      const service = pkg === "service" && (path === "src/definitions/rail-ids.lua" ||
        /^(cli|src(\/(acquisition|api|assets|definitions|storage|packs|processing))?)\/[\w-]+\.js$/.test(path));
      assert.ok(runtime || web || client || controller || service, `Unexpected file in ${pkg}: ${path}`);
    }
    if (libraries.includes(pkg)) await writeFile(archive, normalizeGzip(await readFile(archive)));
    execFileSync("tar", ["-xzf", archive, "--strip-components=1", "-C", dest]);
    const source = await json(join(dir, "package.json"));
    const packed = await json(join(dest, "package.json"));
    assert.equal(packed.name, source.name);
    assert.equal(packed.version, source.version);
    for (const [name, range] of Object.entries(source.dependencies)) {
      assert.equal(packed.dependencies[name], range === "workspace:*" ? versions.get(name) : range, name);
    }
    console.log(`Checked ${packed.name} (${files.length} files)`);
  }

  // Every tracked runtime file across all three packages must exist in the unpacked archives.
  const runtimeFiles = execFileSync(
    "git",
    ["ls-files", "packages/asset-library", "packages/service", "packages/plugin"],
    {encoding: "utf8"},
  ).trim().split(/\r?\n/).filter(path =>
    path && !path.includes("/test/") && /\.(js|d\.ts|lua)$/.test(path) && path !== "packages/plugin/vite.config.js");
  for (const path of runtimeFiles) {
    assert.ok((await stat(join(workspace, path))).size > 0, `Missing or empty packed runtime file: ${path}`);
  }
  const web = join(workspace, "packages/plugin/dist/web");
  const {main} = await json(join(web, "manifest.json"));
  const bundle = await import(pathToFileURL(join(web, main)));
  const {plugin} = await bundle.get("./");
  assert.equal(plugin.name, "asset_library");
  assert.equal(plugin.title, "Clusterio Asset Library");
  assert.equal(plugin.hostEntrypoint, undefined);
  assert.equal(plugin.webEntrypoint, "./web");
  assert.ok(plugin.routes.includes("/asset-library"));
  assert.equal(plugin.controllerEntrypoint, "controller/index.js");
  assert.equal((await bundle.get("./package.json")).version, versions.get("@solarcloud7/clusterio-asset-library-plugin"));

  // Typecheck and verify every packed export, runtime module, and smoke call against the unpacked archives
  // without re-running the full unit/integration test suite a second time.
  for (const path of ["test/types/consumer.mts", "packages/asset-library/tsconfig.json", "test/fixtures/chat-relay-v1.json"]) {
    await copy(path);
  }
  pnpm(workspace, ["run", "test:types"]);
  const smokeFiles = runtimeFiles.filter(path =>
    path.endsWith(".js") && path !== "packages/service/cli/main.js" && !path.startsWith("packages/plugin/web/"));
  const assetLibExports = Object.keys((await json(join(workspace, "packages/asset-library/package.json"))).exports)
    .map(sub => sub === "." ? "@solarcloud7/clusterio-asset-library" : "@solarcloud7/clusterio-asset-library" + sub.slice(1));
  const serviceExportTargets = Object.entries((await json(join(workspace, "packages/service/package.json"))).exports);
  const pluginEntries = ["./packages/plugin/index.js", "./packages/plugin/controller/index.js", "./packages/plugin/ctl.js"];
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import {mkdtemp, rm} from "node:fs/promises";
    import {tmpdir} from "node:os";
    import {join, resolve} from "node:path";
    import {pathToFileURL} from "node:url";

    const assetLibExports = ${JSON.stringify(assetLibExports)};
    const serviceExportTargets = ${JSON.stringify(serviceExportTargets)};
    const pluginEntries = ${JSON.stringify(pluginEntries)};
    const smokeFiles = ${JSON.stringify(smokeFiles)};

    for (const specifier of assetLibExports) {
      const mod = await import(specifier);
      assert.ok(Object.keys(mod).length > 0, "Empty export: " + specifier);
    }
    for (const [sub, target] of serviceExportTargets) {
      const mod = await import(pathToFileURL(resolve("packages/service", target)).href);
      if (sub !== "./embedded") {
        assert.ok(Object.keys(mod).length > 0, "Empty service export: " + sub);
      }
    }
    for (const entry of pluginEntries) {
      const mod = await import(pathToFileURL(resolve(entry)).href);
      assert.ok(Object.keys(mod).length > 0, "Empty plugin entry: " + entry);
    }
    for (const rel of smokeFiles) {
      await import(pathToFileURL(resolve(rel)).href);
    }

    // One smoke call per published package against the unpacked tarballs.
    const {entityPicture} = await import("@solarcloud7/clusterio-asset-library/entities");
    const pic = entityPicture({type: "solar-panel", name: "solar-panel", picture: {filename: "__base__/a.png", width: 32, height: 32}});
    assert.equal(pic.layers.length, 1);
    assert.deepEqual(pic.gaps, []);

    const {openService} = await import(pathToFileURL(resolve("packages/service/src/index.js")).href);
    const svcDir = await mkdtemp(join(tmpdir(), "asset-service-smoke-"));
    const svc = await openService({directory: svcDir});
    try {
      assert.deepEqual(await svc.list(), []);
    } finally {
      await svc.close();
      await rm(svcDir, {recursive: true, force: true});
    }

    const {default: setupController} = await import(pathToFileURL(resolve("packages/plugin/controller/index.js")).href);
    assert.equal(typeof setupController, "function");

    // embedded.js registers a top-level process.once("message") listener.
    process.exit(0);
  `], {cwd: workspace, stdio: "inherit"});
  const helpOut = execFileSync(process.execPath, ["packages/service/cli/main.js", "--help"], {cwd: workspace, encoding: "utf8"});
  assert.ok(helpOut.includes("serve"), "service CLI --help missing usage output");
  // Reject accidental static imports of the optional renderer, ZIP backend or Clusterio.
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import {registerHooks} from "node:module";
    import {readFile} from "node:fs/promises";
    registerHooks({resolve(id, context, next) {
      if (id === "sharp" || id === "yauzl" || id.startsWith("@clusterio/")) throw Error(id);
      return next(id, context);
    }});
    const {AssetLibrary} = await import("@solarcloud7/clusterio-asset-library");
    const service = AssetLibrary.connectService({url: "http://127.0.0.1", token: "test"});
    await service.close();
    const {icons} = JSON.parse(await readFile("test/fixtures/chat-relay-v1.json"));
    const {writeFile} = await import("node:fs/promises");
    const {hash} = await import("node:crypto");
    const {png, width, height, category, type, name} = icons.find(row => row.name === "iron-plate");
    const bytes = Buffer.from(png, "base64");
    const sha256 = hash("sha256", bytes);
    await writeFile(sha256 + ".png", bytes);
    const target = {packId: 42, revision: "test"};
    await writeFile("catalog.json", JSON.stringify({schema: 1, ...target,
      sheets: [{width, height, bytes: bytes.length, sha256}],
      entries: [{category, type, name, sheet: 0, x: 0, y: 0, size: width}]}));
    const pack = await AssetLibrary.openCatalog({...target, directory: "."});
    if ((await pack.getIcon({type, name}))?.width !== 64) throw Error("Catalog reader unavailable");
  `], {cwd: workspace, stdio: "inherit"});
  if (process.argv.includes("--relay")) {
    const {runRelay} = await import("./consumers.mjs");
    await runRelay(workspace);
  }
  const tag = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME
    : "v" + versions.get("@solarcloud7/clusterio-asset-library");
  await saveTested(workspace, tag);
} finally {
  await rm(workspace, {recursive: true, force: true});
}
