import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {appendFile, copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {inspect, normalizeGzip, releaseTag, verifyRelease} from "./release.mjs";

const packageName = "@solarcloud7/clusterio-asset-library";
const stableVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

export function parseStableVersion(raw) {
  const version = String(raw ?? "").trim().replace(/^v/, "");
  assert.ok(stableVersion.test(version), `Expected a stable semantic version like 0.10.2, got ${JSON.stringify(raw)}`);
  return version;
}

export function nextBetaVersion(baseVersion, publishedVersions = [], existingTags = []) {
  const base = parseStableVersion(baseVersion);
  const prefix = `${base}-beta.`;
  let max = 0;
  for (const entry of [...publishedVersions, ...existingTags.map(t => t.replace(/^v/, ""))]) {
    if (!entry.startsWith(prefix)) continue;
    const rest = entry.slice(prefix.length);
    if (/^[1-9]\d*$/.test(rest)) max = Math.max(max, Number(rest));
  }
  return `${base}-beta.${max + 1}`;
}

// Re-stamp ONLY package/package.json's "version" inside an already-verified tarball,
// normalize the gzip header, and re-run strict library validation without rebuilding.
export async function repackLibraryTarball(sourceDir, targetTag, outDir) {
  const info = releaseTag(targetTag);
  await verifyRelease(undefined, sourceDir);
  const work = await mkdtemp(join(tmpdir(), "asset-library-repack-"));
  try {
    const sourceArchive = join(sourceDir, "asset-library.tgz");
    // Keep the tested file list and order. Recursing into package/ adds directory
    // entries that fail the exact-file check in inspect().
    const paths = execFileSync("tar", ["-tzf", sourceArchive], {encoding: "utf8"}).trimEnd().split(/\r?\n/);
    execFileSync("tar", ["-xzf", sourceArchive, "-C", work]);
    const pkgPath = join(work, "package", "package.json");
    const {mtime} = await stat(pkgPath);
    const pkg = JSON.parse(await readFile(pkgPath, "utf8"));
    assert.equal(pkg.name, packageName, "Unexpected package inside archive");
    pkg.version = info.version;
    await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
    await utimes(pkgPath, mtime, mtime);
    const repacked = join(work, "asset-library.tgz");
    execFileSync("tar", ["--format=ustar", "-czf", repacked, "-C", work, ...paths]);
    // Some tar implementations timestamp the gzip header. A retry after npm
    // accepted the archive must produce the same integrity value.
    const bytes = normalizeGzip(await readFile(repacked));
    bytes.writeUInt32LE(0, 4);
    await writeFile(repacked, bytes);
    const release = await inspect(work, targetTag);
    await mkdir(outDir, {recursive: true});
    await copyFile(repacked, join(outDir, "asset-library.tgz"));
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
    const base = parseStableVersion(args[0]);
    const npmVersions = await fetchNpmVersions();
    assert.ok(!npmVersions.includes(base), `${packageName}@${base} is already published on npm`);
    const betaVersion = nextBetaVersion(base, npmVersions, listGitTags());
    const outputs = [
      `base_version=${base}`,
      `beta_version=${betaVersion}`,
      `beta_tag=v${betaVersion}`,
      `prod_tag=v${base}`,
    ];
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, outputs.join("\n") + "\n");
    console.log(outputs.join("\n"));
  } else if (command === "repack") {
    const [targetTag, sourceDir, outDir] = args;
    assert.ok(targetTag && sourceDir && outDir, "Usage: node ci/promote.mjs repack <vX.Y.Z[-beta.N]> <sourceDir> <outDir>");
    const release = await repackLibraryTarball(sourceDir, targetTag, outDir);
    console.log(`Repacked ${packageName}@${release.version} (${release.channel}) ${release.packages["asset-library"].integrity}`);
  } else {
    throw new Error("Usage: node ci/promote.mjs <resolve|repack> ...");
  }
}
