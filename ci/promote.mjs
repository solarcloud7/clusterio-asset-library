import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {appendFile, copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {inspect, libraries, normalizeGzip, releaseTag, verifyRelease} from "./release.mjs";

const packageName = "@solarcloud7/clusterio-asset-library";
const internalDependencies = new Set([
  "@solarcloud7/clusterio-asset-library",
  "@solarcloud7/factorio-asset-service",
]);
const stableVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const bumpKinds = new Set(["patch", "minor", "major"]);

export function parseStableVersion(raw) {
  const version = String(raw ?? "").trim().replace(/^v/, "");
  assert.ok(stableVersion.test(version), `Expected a stable semantic version like 0.10.2, got ${JSON.stringify(raw)}`);
  return version;
}

function compareStable(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

export function latestStableVersion(publishedVersions = [], existingTags = [], fallbackVersion = "0.0.0") {
  const stables = [];
  for (const raw of [...publishedVersions, ...existingTags.map(t => t.replace(/^v/, ""))]) {
    if (stableVersion.test(raw)) stables.push(raw);
  }
  if (!stables.length) return parseStableVersion(fallbackVersion);
  stables.sort(compareStable);
  return stables.at(-1);
}

export function nextStableVersion(bump, publishedVersions = [], existingTags = [], fallbackVersion = "0.0.0") {
  assert.ok(bumpKinds.has(bump), `Expected bump kind patch, minor or major, got ${JSON.stringify(bump)}`);
  const [major, minor, patch] = latestStableVersion(publishedVersions, existingTags, fallbackVersion).split(".").map(Number);
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function resolveTargetVersion({bump = "patch", version = ""} = {}, publishedVersions = [], existingTags = [], fallbackVersion = "0.0.0") {
  const override = String(version ?? "").trim();
  if (override) return parseStableVersion(override);
  return nextStableVersion(bump, publishedVersions, existingTags, fallbackVersion);
}

export function nextBetaVersion(baseVersion, publishedVersions = [], existingTags = []) {
  const base = parseStableVersion(baseVersion);
  // A legacy canary at the same base version outranks a beta in caret ranges.
  assert.ok(!publishedVersions.some(v => v.startsWith(base + "-canary.") && canaryPattern.test(v)),
    `A published canary shares ${base}. Choose a minor or major bump for the first promotion.`);
  const prefix = `${base}-beta.`;
  let max = 0;
  for (const entry of [...publishedVersions, ...existingTags.map(t => t.replace(/^v/, ""))]) {
    if (!entry.startsWith(prefix)) continue;
    const rest = entry.slice(prefix.length);
    if (/^[1-9]\d*$/.test(rest)) max = Math.max(max, Number(rest));
  }
  return `${base}-beta.${max + 1}`;
}

const canaryPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)-canary\.([1-9]\d*)$/;

// Canary uses 0.0.1-canary.<N> so it never satisfies ^<nextPatch>-beta.1 (in SemVer
// "beta" < "canary" alphabetically) and stays above any legacy 0.0.0-stage release.
export function nextCanaryVersion(publishedVersions = [], existingTags = [], runNumber = 1) {
  let max = 0;
  for (const entry of publishedVersions) {
    const match = canaryPattern.exec(entry);
    if (match) max = Math.max(max, Number(match[1]));
  }
  const run = Number.isInteger(Number(runNumber)) && Number(runNumber) > 0 ? Number(runNumber) : 1;
  return `0.0.1-canary.${Math.max(max + 1, run)}`;
}

// Re-stamp package/package.json's "version" and lockstep internal dependencies inside
// all already-verified tarballs, normalize gzip headers, and re-run strict validation without rebuilding.
export async function repackLibraryTarball(sourceDir, targetTag, outDir) {
  const info = releaseTag(targetTag);
  const verified = await verifyRelease(undefined, sourceDir);
  const work = await mkdtemp(join(tmpdir(), "asset-library-repack-"));
  try {
    for (const key of libraries) {
      const file = key + ".tgz";
      const sourceArchive = join(sourceDir, file);
      const stage = join(work, key);
      await mkdir(stage, {recursive: true});
      // Keep the tested file list and order. Recursing into package/ adds directory
      // entries that fail the exact-file check in inspect().
      const paths = execFileSync("tar", ["-tzf", sourceArchive], {encoding: "utf8"}).trimEnd().split(/\r?\n/);
      execFileSync("tar", ["-xzf", sourceArchive, "-C", stage]);
      const pkgPath = join(stage, "package", "package.json");
      const {mtime} = await stat(pkgPath);
      const pkg = JSON.parse(await readFile(pkgPath, "utf8"));
      assert.equal(pkg.name, verified.packages[key].name, `Unexpected package inside ${file}`);
      pkg.version = info.version;
      if (pkg.dependencies && typeof pkg.dependencies === "object") {
        for (const dep of Object.keys(pkg.dependencies)) {
          if (internalDependencies.has(dep)) pkg.dependencies[dep] = info.version;
        }
      }
      await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
      await utimes(pkgPath, mtime, mtime);
      const repacked = join(work, file);
      execFileSync("tar", ["--format=ustar", "-czf", repacked, "-C", stage, ...paths]);
      // Some tar implementations timestamp the gzip header. A retry after npm
      // accepted the archive must produce the same integrity value.
      const bytes = normalizeGzip(await readFile(repacked));
      bytes.writeUInt32LE(0, 4);
      await writeFile(repacked, bytes);
    }
    const release = await inspect(work, targetTag);
    await mkdir(outDir, {recursive: true});
    for (const key of libraries) {
      const file = key + ".tgz";
      await copyFile(join(work, file), join(outDir, file));
    }
    await writeFile(join(outDir, "release.json"), JSON.stringify(release, null, 2) + "\n");
    return release;
  } finally {
    await rm(work, {recursive: true, force: true});
  }
}

async function fetchNpmVersions() {
  const response = await fetch("https://registry.npmjs.org/" + packageName.replace("/", "%2f"), {
    redirect: "error", signal: AbortSignal.timeout(15_000), headers: {"Cache-Control": "no-cache"},
  });
  if (response.status === 404) return [];
  assert.ok(response.ok, `${packageName} returned HTTP ${response.status}`);
  const data = await response.json();
  return Object.keys(data.versions ?? {});
}

function listGitTags() {
  return execFileSync("git", ["tag", "--list"], {encoding: "utf8"})
    .split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "resolve") {
    const [arg0, arg1] = args;
    const isBump = bumpKinds.has(arg0);
    const npmVersions = await fetchNpmVersions();
    const gitTags = listGitTags();
    const base = isBump
      ? resolveTargetVersion({bump: arg0, version: arg1 ?? ""}, npmVersions, gitTags)
      : parseStableVersion(arg0);
    assert.ok(!npmVersions.includes(base), `${packageName}@${base} is already published on npm`);
    const betaVersion = nextBetaVersion(base, npmVersions, gitTags);
    const outputs = [
      `base_version=${base}`,
      `beta_version=${betaVersion}`,
      `beta_tag=v${betaVersion}`,
      `prod_tag=v${base}`,
    ];
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, outputs.join("\n") + "\n");
    console.log(outputs.join("\n"));
  } else if (command === "canary") {
    const npmVersions = await fetchNpmVersions();
    const gitTags = listGitTags();
    const canaryVersion = nextCanaryVersion(npmVersions, gitTags, args[0] ?? process.env.GITHUB_RUN_NUMBER ?? 1);
    const outputs = [
      `canary_version=${canaryVersion}`,
      `canary_tag=v${canaryVersion}`,
    ];
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, outputs.join("\n") + "\n");
    console.log(outputs.join("\n"));
  } else if (command === "repack") {
    const [targetTag, sourceDir, outDir] = args;
    assert.ok(targetTag && sourceDir && outDir, "Usage: node ci/promote.mjs repack <vX.Y.Z[-beta.N]> <sourceDir> <outDir>");
    const release = await repackLibraryTarball(sourceDir, targetTag, outDir);
    const summary = libraries.map(k => `${release.packages[k].name}@${release.version} ${release.packages[k].integrity}`).join(", ");
    console.log(`Repacked (${release.channel}): ${summary}`);
  } else {
    throw new Error("Usage: node ci/promote.mjs <resolve|repack> ...");
  }
}
