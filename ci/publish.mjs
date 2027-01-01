import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {appendFile, readFile} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";
import {libraries, published, registry, releaseDir, releaseTag, verifyRelease} from "./release.mjs";

const repo = "solarcloud7/clusterio-asset-library";
const env = process.env;
const git = (...args) => execFileSync("git", args, {encoding: "utf8"}).trim();

export function checkPromotionContext(context, tag) {
  const {channel} = releaseTag(tag);
  assert.equal(context.GITHUB_REPOSITORY, repo);
  assert.equal(context.GITHUB_REF, "refs/heads/main");
  if (channel === "canary") {
    assert.equal(context.GITHUB_EVENT_NAME, "push", "Canary publish requires a push to main");
    assert.match(tag, /^v0\.0\.1-canary\.[1-9]\d*$/, "Canaries must use the isolated version line");
  } else {
    assert.equal(context.GITHUB_EVENT_NAME, "workflow_dispatch");
  }
  return tag;
}

async function github(path, method = "GET", value) {
  const upload = Buffer.isBuffer(value);
  const host = upload ? "uploads.github.com" : "api.github.com";
  const response = await fetch(`https://${host}/repos/${repo}/${path}`, {
    method, redirect: "error",
    headers: {Authorization: "Bearer " + env.GH_TOKEN,
      "Content-Type": upload ? "application/octet-stream" : "application/json"},
    body: upload ? value : JSON.stringify(value),
  });
  assert.ok(response.ok, `GitHub ${path} returned ${response.status}`);
  if (response.status !== 204) return response.json();
}

// A resumed release may already have its tag. It must still name the verified commit.
// Canary must match the current origin/main HEAD so an older rerun cannot move @canary backward.
export function checkCandidate(tag, context, readGit) {
  assert.equal(readGit("rev-parse", "HEAD"), context.GITHUB_SHA);
  readGit("merge-base", "--is-ancestor", context.GITHUB_SHA, "origin/main");
  if (releaseTag(tag).channel === "canary") {
    assert.equal(readGit("rev-parse", "origin/main"), context.GITHUB_SHA, "Refusing to publish stale canary commit");
  }
  if (readGit("tag", "--list", tag)) {
    assert.equal(readGit("rev-parse", "--verify", "refs/tags/" + tag + "^{commit}"), context.GITHUB_SHA);
  }
}

function newer(candidate, current, channel) {
  if (current === undefined) return true;
  assert.equal(releaseTag("v" + current).channel, channel);
  const numbers = version => version.split(/\.|-(?:alpha|beta|canary|rc)\./).map(BigInt);
  const old = numbers(current);
  const next = numbers(candidate);
  // One-time migration from legacy <nextPatch>-canary.<N> (e.g. 0.10.2-canary.44)
  // to isolated 0.0.1-canary.<N> requires a strictly higher canary build number.
  if (channel === "canary" && candidate.startsWith("0.0.1-canary.") && !current.startsWith("0.0.1-canary.")) {
    return next[3] > old[3];
  }
  const delta = next.map((n, i) => n - old[i]).find(n => n !== 0n);
  return delta > 0n;
}

const stableVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

export function nextStep(release, metadata) {
  const {version, channel} = release;
  let allPublished = true;
  for (const key of libraries) {
    const info = metadata[key];
    if (published(release, key, info)) continue;
    let current = info["dist-tags"][channel];
    // npm points `latest` at the first publish even when it was a prerelease.
    // Allow promoting the first stable version while keeping strict checks once any stable exists.
    if (channel === "latest" && current !== undefined && !stableVersion.test(current)
      && !Object.keys(info.versions ?? {}).some(v => stableVersion.test(v))) {
      current = undefined;
    }
    assert.ok(newer(version, current, channel), `Refusing a channel downgrade for ${key}`);
    allPublished = false;
  }
  return allPublished ? "finalize" : "publish";
}

export function submit(release, metadata = {}, runNpm = args => {
  const {GH_TOKEN, NODE_AUTH_TOKEN, NPM_TOKEN, ...npmEnv} = env;
  execFileSync("npm", args, {stdio: "inherit", env: npmEnv});
}) {
  const {channel, packages} = release;
  for (const key of libraries) {
    if (metadata[key] && published(release, key, metadata[key])) continue;
    const archive = `./${releaseDir}/${packages[key].file}`;
    runNpm(["publish", archive, "--ignore-scripts", "--access=public", "--provenance",
      "--registry=https://registry.npmjs.org/", "--tag", channel]);
  }
}

// Only the initial check can authorize a write. Registry propagation retries are read-only.
export async function publish(release, read, send, wait = delay, now = () => performance.now()) {
  const initial = await read(release);
  if (nextStep(release, initial) === "finalize") return;
  await send(release, initial);
  const deadline = now() + 8 * 60_000;
  for (let attempt = 0; attempt <= 48; attempt++) {
    if (attempt) {
      const left = deadline - now();
      if (left <= 0) break;
      await wait(Math.min(10_000, left));
    }
    if (nextStep(release, await read(release)) === "finalize") return;
  }
  throw new Error("Published version is not visible yet. Re-run failed jobs after registry propagation.");
}

export function notesFor(release) {
  return libraries.map(key => {
    const {name, integrity, shasum} = release.packages[key];
    return `[${name}@${release.version}](https://www.npmjs.com/package/${name}/v/${release.version})\n\n`
      + `- Integrity \`${integrity}\`\n- SHASUM \`${shasum}\``;
  }).join("\n\n");
}

// Listing with write access also finds a draft left by an interrupted upload.
async function findRelease(tag, api) {
  for (let page = 1; ; page++) {
    const results = await api("releases?per_page=100&page=" + page);
    const matches = results.filter(item => item.tag_name === tag);
    assert.ok(matches.length <= 1, "Conflicting GitHub releases");
    if (matches.length || results.length < 100) return matches[0];
  }
}

export async function finalize(release, assetsByKey, sha, api) {
  const {tag, channel} = release;
  const verified = [];
  for (const key of libraries) {
    const {file, integrity} = release.packages[key];
    const bytes = assetsByKey?.[key];
    assert.ok(Buffer.isBuffer(bytes), `Missing archive bytes for ${key}`);
    assert.equal("sha512-" + createHash("sha512").update(bytes).digest("base64"), integrity);
    const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
    verified.push({file, bytes, digest});
  }
  const body = notesFor(release);
  const prerelease = channel !== "latest";
  const entry = await findRelease(tag, api) ?? await api("releases", "POST", {
    tag_name: tag, target_commitish: sha, name: tag, body, prerelease, draft: true,
  });
  assert.ok(entry.tag_name === tag && entry.name === tag && entry.prerelease === prerelease
    && entry.body?.replaceAll("\r\n", "\n").trim() === body, "Inspect conflicting GitHub release");
  const path = "releases/" + entry.id;
  for (const {file, bytes, digest} of verified) {
    let asset = entry.assets.find(item => item.name === file);
    // GitHub can leave an empty placeholder when its upload server returns 502.
    if (entry.draft && asset?.state === "starter" && asset.size === 0) {
      await api("releases/assets/" + asset.id, "DELETE");
      asset = undefined;
    }
    if (!asset) {
      assert.ok(entry.draft, `Published release lacks the tested archive ${file}`);
      asset = await api(path + "/assets?name=" + file, "POST", bytes);
    }
    assert.ok(asset.name === file && asset.state === "uploaded" && asset.size === bytes.length
      && asset.digest === digest, `GitHub archive mismatch for ${file}`);
  }
  if (!entry.draft) return entry;
  const result = await api(path, "PATCH", {draft: false});
  assert.ok(result.tag_name === tag && !result.draft, "GitHub release is still a draft");
  return result;
}

if (import.meta.main) {
  const command = process.argv[2];
  assert.ok(["publish-promoted", "finalize-promoted"].includes(command));
  const tag = checkPromotionContext(env, process.argv[3]);
  checkCandidate(tag, env, git);
  const release = await verifyRelease(tag);
  if (command === "publish-promoted") {
    await publish(release, registry, submit);
  } else {
    assert.equal(nextStep(release, await registry(release)), "finalize", "Verify npm before creating a release");
    const assetsByKey = Object.fromEntries(await Promise.all(
      libraries.map(async key => [key, await readFile(releaseDir + "/" + release.packages[key].file)]),
    ));
    const result = await finalize(release, assetsByKey, env.GITHUB_SHA, github);
    console.log(result.html_url);
  }
  await appendFile(env.GITHUB_STEP_SUMMARY, notesFor(release) + "\n");
}
