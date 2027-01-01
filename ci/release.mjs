import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdir, readFile, copyFile, writeFile} from "node:fs/promises";
import {join} from "node:path";

export const libraries = ["asset-library", "service", "plugin"];
export const releaseDir = "dist/asset-library";
const lifecycleScripts = new Set([
  "preinstall", "install", "postinstall",
  "preuninstall", "uninstall", "postuninstall",
  "prepare", "prepublish", "prepublishOnly",
]);
const serviceRequiredFiles = [
  "package.json", "src/index.js", "cli/main.js", "cli/embedded.js",
  "src/definitions/rail-ids.lua", "src/packs/dashboard.js",
];
const pluginRequiredFiles = [
  "package.json", "index.js", "controller/index.js", "dist/web/manifest.json",
];
const files = [
  "README.md",
  "belts/index.d.ts",
  "belts/index.js",
  "client/connection.js",
  "client/events.js",
  "client/plants.js",
  "client/remote.d.ts",
  "client/remote.js",
  "client/transport.js",
  "entities/index.d.ts",
  "entities/index.js",
  "entities/rotated.js",
  "errors.js",
  "images/core.js",
  "images/image.js",
  "images/layers.js",
  "index.d.ts",
  "index.js",
  "machines/assemblies.js",
  "machines/connections.js",
  "machines/direct.js",
  "machines/extras.js",
  "machines/fluids.js",
  "machines/fourway.js",
  "machines/frames.js",
  "machines/idle.js",
  "machines/index.d.ts",
  "machines/index.js",
  "machines/leftovers.js",
  "machines/options.js",
  "machines/order.js",
  "machines/reasons.js",
  "machines/special.js",
  "machines/tints.js",
  "natural/growth.js",
  "natural/index.d.ts",
  "natural/index.js",
  "natural/plant-pixels.js",
  "natural/plant-time.js",
  "natural/plants.js",
  "natural/sheet.js",
  "natural/trees.js",
  "offline/cache.js",
  "offline/definitions.js",
  "offline/exporter.js",
  "offline/index.d.ts",
  "offline/index.js",
  "offline/layer-render.js",
  "offline/render.js",
  "offline/sources.js",
  "offline/textures.js",
  "package.json",
  "pipes/index.d.ts",
  "pipes/index.js",
  "provider.d.ts",
  "provider.js",
  "rails/elevated.d.ts",
  "rails/elevated.js",
  "rails/index.d.ts",
  "rails/index.js",
  "rails/signals.d.ts",
  "rails/signals.js",
  "reader/catalog.js",
  "reader/internal.js",
  "reader/selection.js",
  "testing.d.ts",
  "testing.js",
  "vehicles/index.d.ts",
  "vehicles/index.js",
  "vehicles/places.js",
  "vehicles/ramps.js",
  "vehicles/reasons.js",
  "vehicles/sheets.js",
];

// pnpm uses the build OS in byte 9 of its gzip header. Standardize on the
// Linux runner's value before testing, hashing or retaining the archive.
export function normalizeGzip(bytes) {
  assert.ok(bytes.length >= 18 && bytes.readUInt32BE() === 0x1f8b0800, "Expected a plain gzip header");
  bytes[9] = 3;
  return bytes;
}

export function releaseTag(tag) {
  const match = /^v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(alpha|beta|canary|rc)\.(?:0|[1-9]\d*))?)$/.exec(tag);
  assert.ok(match, "Expected vX.Y.Z with optional -alpha.N, -beta.N, -canary.N or -rc.N");
  return {tag, version: match[1], channel: match[2] ?? "latest"};
}

export function validateLibrary(key, pkg, paths, version) {
  assert.ok(libraries.includes(key), "Unexpected release package");
  assert.equal(pkg.version, version);
  assert.ok(!pkg.private, "Expected a public package");
  assert.deepEqual(pkg.publishConfig, {access: "public", registry: "https://registry.npmjs.org/"});
  if (pkg.scripts !== undefined) {
    assert.ok(pkg.scripts && typeof pkg.scripts === "object" && !Array.isArray(pkg.scripts), "Invalid scripts");
    for (const name of Object.keys(pkg.scripts)) {
      assert.ok(!lifecycleScripts.has(name), `Disallowed lifecycle script ${name} in ${key}`);
    }
  }
  assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.every(k => typeof k === "string" && k), `Expected keywords in ${key}`);
  assert.ok(pkg.keywords.includes("clusterio") && pkg.keywords.includes("factorio"), `Expected clusterio/factorio keywords in ${key}`);
  if (key === "plugin") {
    assert.ok(pkg.keywords.includes("clusterio-plugin"), "Expected clusterio-plugin keyword on plugin");
  } else {
    assert.ok(pkg.keywords.includes("clusterio-library") && !pkg.keywords.includes("clusterio-plugin"),
      `Expected clusterio-library without clusterio-plugin in ${key}`);
  }

  if (key === "asset-library") {
    assert.equal(pkg.name, "@solarcloud7/clusterio-asset-library");
    assert.ok(!pkg.scripts, "Expected a public library without scripts");
    assert.deepEqual(paths.toSorted(), files, `Unexpected contents of ${key}`);
    assert.deepEqual(pkg.exports, {".": "./index.js", "./provider": "./provider.js",
      "./offline": "./offline/index.js", "./belts": "./belts/index.js", "./entities": "./entities/index.js", "./machines": "./machines/index.js",
      "./natural": "./natural/index.js", "./pipes": "./pipes/index.js", "./testing": "./testing.js",
      "./rails": "./rails/index.js",
      "./rails/elevated": "./rails/elevated.js", "./rails/signals": "./rails/signals.js",
      "./vehicles": "./vehicles/index.js"});
    assert.deepEqual(pkg.dependencies, {pngjs: "7.0.0", yauzl: "3.4.0"});
    assert.deepEqual(pkg.optionalDependencies, {sharp: "0.35.6"});
    return;
  }

  if (key === "service") {
    assert.equal(pkg.name, "@solarcloud7/factorio-asset-service");
    assert.deepEqual(pkg.exports, {".": "./src/index.js", "./embedded": "./cli/embedded.js", "./packs": "./src/packs/dashboard.js"});
    assert.deepEqual(pkg.dependencies, {
      "@solarcloud7/clusterio-asset-library": version,
      pngjs: "7.0.0",
      sharp: "0.35.6",
      yauzl: "3.4.0",
    });
    for (const path of paths) {
      const allowed = path === "package.json" || path === "src/definitions/rail-ids.lua"
        || /^(cli|src(\/(acquisition|api|assets|definitions|storage|packs|processing))?)\/[\w-]+\.js$/.test(path);
      assert.ok(allowed, `Unexpected file in service: ${path}`);
    }
    for (const required of serviceRequiredFiles) {
      assert.ok(paths.includes(required), `Missing required file in service: ${required}`);
    }
    return;
  }

  assert.equal(pkg.name, "@solarcloud7/clusterio-asset-library-plugin");
  assert.equal(pkg.main, "index.js");
  assert.deepEqual(pkg.peerDependencies, {"@clusterio/lib": "^2.1.2"});
  assert.deepEqual(pkg.dependencies, {
    "@sinclair/typebox": "^0.34.52",
    "@solarcloud7/clusterio-asset-library": version,
    "@solarcloud7/factorio-asset-service": version,
  });
  for (const path of paths) {
    const allowed = path === "package.json"
      || /^(README\.md|[\w-]+\.js)$/.test(path)
      || /^controller\/[\w-]+\.js$/.test(path)
      || /^web\/[\w-]+\.(js|jsx|css)$/.test(path)
      || /^dist\/web\/(manifest\.json|static\/[\w-]+\.js(\.map)?)$/.test(path);
    assert.ok(allowed, `Unexpected file in plugin: ${path}`);
  }
  for (const required of pluginRequiredFiles) {
    assert.ok(paths.includes(required), `Missing required file in plugin: ${required}`);
  }
  assert.ok(paths.some(p => /^dist\/web\/static\/[\w-]+\.js$/.test(p)), "Missing built web static bundle in plugin");
}

export async function inspect(directory, tag) {
  const info = releaseTag(tag);
  const packages = {};
  for (const key of libraries) {
    const file = key + ".tgz";
    const archive = join(directory, file);
    const tar = (...args) => execFileSync("tar", args, {encoding: "utf8"});
    const paths = tar("-tzf", archive).trimEnd().split(/\r?\n/).map(path => {
      assert.ok(path.startsWith("package/"));
      return path.slice("package/".length);
    });
    const pkg = JSON.parse(tar("-xOf", archive, "package/package.json"));
    validateLibrary(key, pkg, paths, info.version);
    const bytes = await readFile(archive);
    const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64");
    const shasum = createHash("sha1").update(bytes).digest("hex");
    packages[key] = {name: pkg.name, file, integrity, shasum};
  }
  return {...info, packages};
}

export async function saveTested(workspace, tag) {
  const release = await inspect(workspace, tag);
  await mkdir(releaseDir, {recursive: true});
  for (const {file, integrity, shasum} of Object.values(release.packages)) {
    await copyFile(join(workspace, file), join(releaseDir, file));
    console.log(`${file}  ${integrity}  SHASUM ${shasum}`);
  }
  await writeFile(join(releaseDir, "release.json"), JSON.stringify(release, null, 2) + "\n");
}

export async function verifyRelease(tag, directory = releaseDir) {
  const saved = JSON.parse(await readFile(join(directory, "release.json"), "utf8"));
  const release = await inspect(directory, tag ?? saved.tag);
  assert.deepEqual(release, saved, "Release metadata does not match the tested archives");
  return release;
}

export async function registry(release, keys = libraries) {
  const result = {};
  for (const key of keys) {
    const {name} = release.packages[key];
    const response = await fetch("https://registry.npmjs.org/" + name.replace("/", "%2f"), {redirect: "error",
      signal: AbortSignal.timeout(15_000), headers: {"Cache-Control": "no-cache"}});
    if (response.status === 404) {
      result[key] = {name, "dist-tags": {}, versions: {}, unpublished: true};
      continue;
    }
    assert.ok(response.ok, `${name} returned HTTP ${response.status}. Check public registry access.`);
    result[key] = await response.json();
  }
  return result;
}

export function published({packages, version, channel}, key, info) {
  const pkg = packages[key];
  assert.ok(info?.name === pkg.name && info.versions && info["dist-tags"], `Invalid registry data for ${pkg.name}`);
  const record = info.versions[version];
  if (!record) return false;
  assert.equal(record.name, pkg.name);
  assert.equal(record.version, version);
  assert.equal(record.dist.integrity, pkg.integrity, `Integrity mismatch for ${pkg.name}`);
  assert.equal(record.dist.shasum, pkg.shasum, `SHASUM mismatch for ${pkg.name}`);
  assert.equal(info["dist-tags"][channel], version, `Check the ${channel} tag for ${pkg.name}`);
  return true;
}

if (import.meta.main) {
  const release = await verifyRelease(process.argv[2]);
  const option = process.argv[3];
  if (option) {
    assert.equal(option, "--check-public");
    const info = await registry(release);
    for (const key of libraries) assert.ok(published(release, key, info[key]), key + " is not yet public");
  }
  console.log(JSON.stringify(release, null, 2));
}
