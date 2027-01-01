import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {parse} from "yaml";
import {test} from "node:test";
import {gzipSync, gunzipSync} from "node:zlib";
import {inspect, libraries, normalizeGzip, published, releaseTag, validateLibrary, registry} from "../ci/release.mjs";
import {checkCandidate, checkPromotionContext, finalize, nextStep, notesFor, publish, submit} from "../ci/publish.mjs";
import {latestStableVersion, nextBetaVersion, nextCanaryVersion, nextStableVersion, parseStableVersion, repackLibraryTarball, resolveTargetVersion} from "../ci/promote.mjs";

const release = {...releaseTag("v1.2.3"), packages: {
  "asset-library": {name: "@solarcloud7/clusterio-asset-library", file: "asset-library.tgz", integrity: "sha512-first", shasum: "hash1"},
  service: {name: "@solarcloud7/factorio-asset-service", file: "service.tgz", integrity: "sha512-second", shasum: "hash2"},
  plugin: {name: "@solarcloud7/clusterio-asset-library-plugin", file: "plugin.tgz", integrity: "sha512-third", shasum: "hash3"},
}};
const {tag, version, packages} = release;

test("Windows and Linux pack identical gzip bytes before smoke testing", () => {
  const linux = gzipSync("synthetic package");
  linux[9] = 3;
  const windows = Buffer.from(linux);
  windows[9] = 10;
  assert.deepEqual(normalizeGzip(windows), linux);
  assert.deepEqual(normalizeGzip(linux), windows);
  assert.equal(gunzipSync(windows).toString(), "synthetic package");
  assert.throws(() => normalizeGzip(Buffer.alloc(20)));
  const optionalHeader = Buffer.from(linux);
  optionalHeader[3] = 2;
  assert.throws(() => normalizeGzip(optionalHeader));
});

function metadata(...live) {
  return Object.fromEntries(Object.entries(packages).map(([key, {name, integrity, shasum}]) => {
    const info = {name, "dist-tags": {latest: "1.2.2"}, versions: {}};
    if (live.includes(key)) {
      info["dist-tags"].latest = version;
      info.versions[version] = {name, version, dist: {integrity, shasum}};
    }
    return [key, info];
  }));
}

test("tags select explicit stable and prerelease channels", () => {
  assert.equal(release.channel, "latest");
  for (const channel of ["alpha", "beta", "canary", "rc"]) {
    assert.equal(releaseTag("v0.1.0-" + channel + ".2").channel, channel);
  }
  for (const bad of ["1.2.3", "v01.2.3", "v1.2.3-dev.0", "v1.2.3-rc", "v1.2.3+test", "v1.2.3/other"]) {
    assert.throws(() => releaseTag(bad));
  }
});

const serviceSamplePaths = [
  "package.json", "cli/embedded.js", "cli/main.js", "src/index.js",
  "src/definitions/rail-ids.lua", "src/packs/dashboard.js",
];
const pluginSamplePaths = [
  "package.json", "index.js", "ctl.js", "controller/index.js",
  "web/index.jsx", "dist/web/manifest.json", "dist/web/static/plugin-abc.js", "dist/web/static/plugin-abc.js.map",
];

function resolvedPkg(raw) {
  const dependencies = Object.fromEntries(Object.entries(raw.dependencies ?? {})
    .map(([name, range]) => [name, range === "workspace:*" ? raw.version : range]));
  return {...raw, dependencies};
}

test("all three lockstep packages validate manifests, files, keywords, scripts, and dependencies", async () => {
  assert.deepEqual(libraries, ["asset-library", "service", "plugin"]);
  for (const key of libraries) {
    const raw = JSON.parse(await readFile(new URL(`../packages/${key}/package.json`, import.meta.url)));
    const pkg = resolvedPkg(raw);
    const paths = key === "asset-library" ? [...pkg.files, "package.json"]
      : key === "service" ? serviceSamplePaths : pluginSamplePaths;
    const check = (changes, files = paths) => validateLibrary(key, {...pkg, ...changes}, files, pkg.version);
    check({});
    for (const changes of [
      {name: "@solarcloud7/wrong-name"},
      {private: true},
      {version: "bad"},
      {publishConfig: {access: "restricted"}},
      {scripts: {postinstall: "echo bad"}},
      {scripts: {prepare: "echo bad"}},
      {keywords: ["clusterio"]},
      {dependencies: {other: "workspace:*"}},
    ]) {
      assert.throws(() => check(changes), `expected ${key} to reject ${JSON.stringify(changes)}`);
    }
    if (key === "plugin") {
      assert.throws(() => check({keywords: ["clusterio", "factorio", "clusterio-library"]}));
      assert.throws(() => check({peerDependencies: {}}));
      assert.throws(() => check({}, paths.filter(p => !p.startsWith("dist/web/static/"))));
      assert.throws(() => check({}, [...paths, "vite.config.js"]));
    } else {
      assert.throws(() => check({keywords: ["clusterio", "factorio", "clusterio-library", "clusterio-plugin"]}));
      assert.throws(() => check({exports: {".": "./internal.js"}}));
      assert.throws(() => check({}, [...paths, "extra.txt"]));
    }
    if (key === "asset-library") {
      assert.throws(() => check({scripts: {}}));
      assert.throws(() => check({}, paths.slice(1)));
    }
    if (key === "service") {
      assert.throws(() => check({}, paths.filter(p => p !== "src/definitions/rail-ids.lua")));
      assert.throws(() => check({dependencies: {...pkg.dependencies, "@solarcloud7/clusterio-asset-library": "0.0.1"}}));
    }
  }
});

const context = {
  GITHUB_REPOSITORY: "solarcloud7/clusterio-asset-library", GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main", GITHUB_SHA: "a".repeat(40),
};

function topLevelAndClauses(expression) {
  assert.equal(typeof expression, "string", "expected job-level if expression");
  const trimmed = expression.trim().replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, "$1");
  const clauses = [];
  let depth = 0, inString = false, start = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inString) {
      if (ch === "'") {
        if (trimmed[i + 1] === "'") i++;
        else inString = false;
      }
      continue;
    }
    if (ch === "'") inString = true;
    else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && trimmed.slice(i, i + 2) === "||") {
      assert.fail(`unexpected top-level || in promotion guard: ${expression}`);
    } else if (depth === 0 && trimmed.slice(i, i + 2) === "&&") {
      clauses.push(trimmed.slice(start, i).trim());
      i++;
      start = i + 1;
    }
  }
  assert.equal(depth, 0, `unbalanced parentheses in: ${expression}`);
  assert.equal(inString, false, `unterminated string in: ${expression}`);
  clauses.push(trimmed.slice(start).trim());
  return clauses;
}

function assertPromotionGuard(name, job) {
  const clauses = topLevelAndClauses(job.if);
  assert.ok(clauses.includes("!cancelled()"), `${name} must declare job-level !cancelled()`);
  const deps = Array.isArray(job.needs) ? job.needs : typeof job.needs === "string" ? [job.needs] : [];
  assert.ok(deps.length > 0, `${name} must declare needs`);
  for (const dep of deps) {
    assert.ok(
      clauses.includes(`needs.${dep}.result == 'success'`),
      `${name} must check needs.${dep}.result == 'success'`,
    );
  }
}

test("only main dispatch can promote the tested artifact through both approvals", async () => {
  const [ci, workflow] = await Promise.all(["ci", "publish"].map(async name =>
    parse(await readFile(new URL("../.github/workflows/" + name + ".yml", import.meta.url), "utf8"))));
  for (const key of libraries) {
    const pkg = JSON.parse(await readFile(new URL(`../packages/${key}/package.json`, import.meta.url)));
    assert.equal(pkg.repository.url, `git+https://github.com/${context.GITHUB_REPOSITORY}.git`);
    assert.equal(pkg.repository.directory, `packages/${key}`);
  }
  const archiveStep = ci.jobs.package.steps.find(step => step.id === "archive");
  for (const file of ["asset-library.tgz", "service.tgz", "plugin.tgz", "release.json"]) {
    assert.ok(archiveStep.with.path.includes("dist/asset-library/" + file), "CI archive missing " + file);
  }
  assert.deepEqual(Object.keys(workflow.on).sort(), ["push", "workflow_dispatch"]);
  assert.deepEqual(workflow.on.push, {branches: ["main"]});
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.bump.options, ["patch", "minor", "major"]);
  assert.equal(workflow.on.workflow_dispatch.inputs.bump.default, "patch");
  assert.equal(workflow.on.workflow_dispatch.inputs.version.required, false);
  const {jobs} = workflow;
  assert.equal(jobs.checks.uses, "./.github/workflows/ci.yml");
  assert.equal(jobs.checks.if, `github.repository == '${context.GITHUB_REPOSITORY}' && (github.event_name == 'workflow_dispatch' || github.event_name == 'push') && github.ref == 'refs/heads/main'`);
  assert.equal(jobs["publish-canary"].if, `github.repository == '${context.GITHUB_REPOSITORY}' && github.event_name == 'push' && github.ref == 'refs/heads/main'`);
  assert.equal(jobs["publish-canary"].needs, "checks");
  assert.equal(jobs["publish-canary"].environment, "npm-publish");
  assert.deepEqual(jobs["publish-canary"].permissions, {contents: "read", "id-token": "write"});
  assert.equal(
    jobs["plan-promotion"].if,
    `!cancelled() && needs.checks.result == 'success' && github.repository == '${context.GITHUB_REPOSITORY}' && github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'`,
  );
  assert.equal(jobs["plan-promotion"].needs, "checks");
  assertPromotionGuard("plan-promotion", jobs["plan-promotion"]);
  const steps = ci.jobs.package.steps;
  const tested = steps.findIndex(step => step.run === "pnpm run test:package");
  assert.ok(tested >= 0 && steps.findIndex(step => step.id === "archive") > tested);
  const expression = value => "$" + "{{ " + value + " }}";
  assert.equal(ci.on.workflow_call.outputs.artifact_id.value, expression("jobs.package.outputs.artifact_id"));
  assert.equal(ci.jobs.package.outputs.artifact_id, expression("steps.archive.outputs.artifact-id"));

  for (const file of [ci, workflow]) {
    assert.deepEqual(file.permissions, {contents: "read"});
    for (const job of Object.values(file.jobs)) {
      for (const step of job.steps ?? []) if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/);
    }
  }
  for (const job of [...Object.values(ci.jobs), jobs.checks, jobs["plan-promotion"]]) {
    assert.deepEqual(job.permissions ?? ci.permissions, {contents: "read"});
  }
  assert.equal(Object.keys(jobs).length, 9);
  // Standalone CI and publish's reusable checks run on the same ref and event.
  assert.notEqual(ci.name, workflow.name);
  assert.equal(ci.concurrency.group, "checks-" + ["github.workflow", "github.event_name", "github.ref"].map(expression).join("-"));
  // Only dispatches share a lock across planning, approval, soak and promotion.
  // A push can check its own commit while a promotion waits for approval.
  const queue = group => ({group, queue: "max", "cancel-in-progress": false});
  assert.deepEqual(workflow.concurrency, queue(expression(
    "github.event_name == 'workflow_dispatch' && 'asset-library-npm' || format('asset-library-checks-{0}', github.run_id)")));
  assert.deepEqual(jobs["publish-canary"].concurrency, queue("asset-library-npm-publish-canary"));
  assert.equal(jobs["publish-beta"].concurrency, undefined);
  assert.equal(jobs["publish-production"].concurrency, undefined);
  const artifact = job => job.steps.find(step => step.uses?.startsWith("actions/download-artifact@")).with["artifact-ids"];
  assert.equal(artifact(jobs["publish-canary"]), expression("needs.checks.outputs.artifact_id"));
  for (const channel of ["beta", "production"]) {
    const gate = jobs["approve-" + channel], npm = jobs["publish-" + channel], github = jobs["release-" + channel];
    assert.equal(gate.environment, "approve-" + channel);
    assert.equal(gate.permissions, undefined);
    assert.deepEqual(gate.needs, channel === "beta" ? "plan-promotion" : ["plan-promotion", "release-beta"]);
    for (const [name, job] of [["approve-" + channel, gate], ["publish-" + channel, npm], ["release-" + channel, github]]) {
      assertPromotionGuard(name, job);
      assert.equal(job["continue-on-error"], undefined);
    }
    assert.deepEqual(npm.needs, ["checks", "plan-promotion", "approve-" + channel]);
    assert.equal(npm.environment, "npm-publish");
    assert.deepEqual(npm.permissions, {contents: "read", "id-token": "write"});
    assert.equal(artifact(npm), expression("needs.checks.outputs.artifact_id"));
    const uploadStep = npm.steps.find(step => step.id === "upload-" + (channel === "beta" ? "beta" : "prod"));
    for (const file of ["asset-library.tgz", "service.tgz", "plugin.tgz", "release.json"]) {
      assert.ok(uploadStep.with.path.includes("dist/asset-library/" + file), `${channel} upload missing ${file}`);
    }
    assert.deepEqual(github.needs, ["plan-promotion", "publish-" + channel]);
    assert.deepEqual(github.permissions, {contents: "write"});
    assert.equal(artifact(github), expression("needs.publish-" + channel + ".outputs.artifact_id"));
  }
});

test("promotion helpers validate versions, increment betas, and require main workflow_dispatch", () => {
  assert.equal(parseStableVersion("0.10.2"), "0.10.2");
  assert.equal(parseStableVersion("v0.10.2"), "0.10.2");
  for (const bad of ["0.10.2-beta.1", "latest", "1.2", ""]) assert.throws(() => parseStableVersion(bad));
  assert.equal(nextBetaVersion("0.10.2", [], []), "0.10.2-beta.1");
  assert.equal(nextBetaVersion("0.10.2", ["0.10.2-beta.1"], ["v0.10.2-beta.3"]), "0.10.2-beta.4");
  assert.equal(latestStableVersion(["0.10.1", "0.11.0-beta.1"], ["v0.9.0", "v0.11.0-beta.2"]), "0.10.1");
  assert.equal(nextStableVersion("patch", ["0.10.1", "0.11.0-beta.1"], []), "0.10.2");
  assert.equal(nextStableVersion("minor", ["0.10.1", "0.11.0-beta.1"], []), "0.11.0");
  assert.equal(nextStableVersion("major", ["0.10.1"], ["v0.10.2"]), "1.0.0");
  assert.equal(resolveTargetVersion({bump: "minor", version: ""}, ["0.10.1"], []), "0.11.0");
  assert.equal(resolveTargetVersion({bump: "patch", version: "0.12.0"}, ["0.10.1"], []), "0.12.0");
  assert.equal(nextCanaryVersion(["0.10.1"], [], 42), "0.0.1-canary.42");
  assert.equal(nextCanaryVersion(["0.10.1", "0.0.1-canary.50"], [], 42), "0.0.1-canary.51");
  assert.equal(nextCanaryVersion(["0.10.1", "0.10.2-canary.44"], [], 42), "0.0.1-canary.45");
  const migrated = ["0.10.1", "0.10.2-canary.44", "0.0.1-canary.45"];
  assert.throws(() => nextBetaVersion("0.10.2", migrated), /canary.*minor/);
  assert.equal(nextBetaVersion("0.11.0", migrated), "0.11.0-beta.1");
  assert.equal(nextBetaVersion("0.11.1", [...migrated, "0.11.0"]), "0.11.1-beta.1");
  assert.throws(() => nextStableVersion("preminor", ["0.10.1"], []));
  assert.equal(checkPromotionContext(context, "v0.10.2-beta.1"), "v0.10.2-beta.1");
  assert.equal(checkPromotionContext({...context, GITHUB_EVENT_NAME: "push"}, "v0.0.1-canary.42"), "v0.0.1-canary.42");
  assert.throws(() => checkPromotionContext(context, "v0.0.1-canary.42"));
  assert.throws(() => checkPromotionContext({...context, GITHUB_EVENT_NAME: "push"}, "v0.10.2-canary.45"));
  for (const patch of [
    {GITHUB_EVENT_NAME: "push"}, {GITHUB_EVENT_NAME: "pull_request"}, {GITHUB_EVENT_NAME: "workflow_run"},
    {GITHUB_REF: "refs/tags/" + tag},
    {GITHUB_REF: "refs/heads/feature"},
    {GITHUB_REPOSITORY: "fork/repo"},
  ]) {
    assert.throws(() => checkPromotionContext({...context, ...patch}, "v0.10.2-beta.1"));
  }
});

test("a published version must match hashes, identity, channel, and handle HTTP 404 for first publish", async t => {
  assert.equal(nextStep(release, metadata()), "publish");
  assert.equal(nextStep(release, metadata("asset-library")), "publish");
  assert.equal(nextStep(release, metadata("asset-library", "service", "plugin")), "finalize");
  for (const mutate of [
    info => { info.versions[version].dist.integrity = "wrong"; },
    info => { info.versions[version].dist.shasum = "wrong"; },
    info => { info.versions[version].name = "wrong"; },
    info => { info.versions[version].version = "wrong"; },
    info => { info["dist-tags"].latest = "other"; },
  ]) {
    const result = metadata("asset-library", "service", "plugin");
    mutate(result.plugin);
    assert.throws(() => nextStep(release, result));
  }
  t.mock.method(globalThis, "fetch", async () => new Response(null, {status: 404}));
  const firstPublish = await registry(release);
  for (const key of libraries) {
    assert.deepEqual(firstPublish[key], {name: packages[key].name, "dist-tags": {}, versions: {}, unpublished: true});
    assert.equal(published(release, key, firstPublish[key]), false);
  }
  assert.equal(nextStep(release, firstPublish), "publish");

  t.mock.method(globalThis, "fetch", async () => new Response(null, {status: 500}));
  await assert.rejects(registry(release), /500/);
});

test("partial-publish resume publishes only remaining packages in strict lockstep order via publish()", async () => {
  let state = metadata("asset-library");
  assert.equal(nextStep(release, state), "publish");
  const publishedArchives = [];
  await publish(
    release,
    async () => state,
    (rel, initial) => {
      submit(rel, initial, args => publishedArchives.push(args[1]));
      state = metadata("asset-library", "service", "plugin");
    },
    async () => {},
  );
  assert.deepEqual(publishedArchives, ["./dist/asset-library/service.tgz", "./dist/asset-library/plugin.tgz"]);
});

test("first stable promotion allows prerelease latest dist-tag only when no stable version exists yet", () => {
  const stableRelease = {...release, tag: "v0.11.0", version: "0.11.0", channel: "latest"};
  const canaryFirst = {
    "asset-library": {name: packages["asset-library"].name, "dist-tags": {latest: "0.10.1"}, versions: {"0.10.1": {}}},
    service: {name: packages.service.name, "dist-tags": {latest: "0.0.1-canary.53", canary: "0.0.1-canary.53"}, versions: {"0.0.1-canary.53": {}}},
    plugin: {name: packages.plugin.name, "dist-tags": {latest: "0.0.0-stage"}, versions: {"0.0.0-stage": {}}},
  };
  assert.equal(nextStep(stableRelease, canaryFirst), "publish");

  // Once a stable version exists in versions, a prerelease latest dist-tag must still fail loudly.
  const corruptedStable = {
    ...canaryFirst,
    service: {
      name: packages.service.name,
      "dist-tags": {latest: "0.0.1-canary.53"},
      versions: {"0.10.1": {}, "0.0.1-canary.53": {}},
    },
  };
  assert.throws(() => nextStep(stableRelease, corruptedStable));
});

test("old or conflicting tags cannot downgrade any npm channel", () => {
  for (const channel of ["latest", "alpha", "beta", "canary", "rc"]) {
    const previous = channel === "latest" ? "1.10.0" : "1.2.3-" + channel + ".10";
    const candidate = channel === "latest" ? version : "1.2.3-" + channel + ".2";
    const state = metadata();
    const tags = state["asset-library"]["dist-tags"];
    tags[channel] = previous;
    const request = {...release, channel, version: candidate};
    assert.throws(() => nextStep(request, state), /downgrade/);
    tags[channel] = candidate;
    assert.throws(() => nextStep(request, state), /downgrade/);
    delete tags[channel];
    assert.equal(nextStep(request, state), "publish");
  }
});

test("a lost npm response or a late registry update never triggers a second publish", async () => {
  let attempts = 0, visible = false;
  const read = async () => visible ? metadata("asset-library", "service", "plugin") : metadata();
  await assert.rejects(publish(release, read, () => {
    attempts++;
    visible = true;
    throw Error("connection closed");
  }), /connection closed/);
  await publish(release, read, () => attempts++);
  assert.equal(attempts, 1);
  visible = false;
  let polls = 0;
  await publish(release, read, () => attempts++, async () => { if (++polls === 2) visible = true; });
  assert.equal(attempts, 2);
  assert.equal(polls, 2);
  visible = false;
  await assert.rejects(publish(release, read, () => attempts++, async () => {}), /visible/);
  assert.equal(attempts, 3);
});

test("canary permits one-time migration from legacy nextPatch-canary to higher 0.0.1-canary", () => {
  const legacyState = metadata();
  legacyState["asset-library"]["dist-tags"].canary = "0.10.2-canary.44";
  assert.equal(nextStep({...release, channel: "canary", version: "0.0.1-canary.45"}, legacyState), "publish");
  assert.throws(() => nextStep({...release, channel: "canary", version: "0.0.1-canary.44"}, legacyState), /downgrade/);
  assert.throws(() => nextStep({...release, channel: "canary", version: "0.0.1-canary.40"}, legacyState), /downgrade/);

  const migratedState = metadata();
  migratedState["asset-library"]["dist-tags"].canary = "0.0.1-canary.45";
  assert.equal(nextStep({...release, channel: "canary", version: "0.0.1-canary.46"}, migratedState), "publish");
  assert.throws(() => nextStep({...release, channel: "canary", version: "0.0.1-canary.45"}, migratedState), /downgrade/);
  assert.throws(() => nextStep({...release, channel: "canary", version: "0.0.1-canary.44"}, migratedState), /downgrade/);
});

test("a promotion checks main history and refuses an existing tag on another commit", () => {
  const check = ({head = context.GITHUB_SHA, main = context.GITHUB_SHA, existing, ancestor = true, targetTag = tag}) =>
    checkCandidate(targetTag, context, (...args) => {
      const command = args.join(" ");
      if (command === "rev-parse HEAD") return head;
      if (command === "rev-parse origin/main") return main;
      if (command === "tag --list " + targetTag) return existing ? targetTag : "";
      if (command === "rev-parse --verify refs/tags/" + targetTag + "^{commit}") return existing;
      assert.equal(command, "merge-base --is-ancestor " + context.GITHUB_SHA + " origin/main");
      assert.ok(ancestor);
    });
  check({});
  check({main: "newer-main"});
  check({existing: context.GITHUB_SHA});
  check({targetTag: "v0.0.1-canary.45", main: context.GITHUB_SHA});
  assert.throws(() => check({targetTag: "v0.0.1-canary.45", main: "newer-main"}), /stale canary/);
  for (const change of [{head: "moved"}, {existing: "other"}, {ancestor: false}]) assert.throws(() => check(change));
});

test("beta and production repack all three lockstep tarballs, rewrite internal deps, and reject mismatched manifests", async t => {
  const dir = await mkdtemp(join(tmpdir(), "test-promotion-"));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const pkgByKey = {};
  const pathsByKey = {};
  for (const key of libraries) {
    const raw = JSON.parse(await readFile(new URL(`../packages/${key}/package.json`, import.meta.url)));
    const pkg = resolvedPkg(raw);
    pkgByKey[key] = pkg;
    const relPaths = key === "asset-library" ? [...pkg.files, "package.json"]
      : key === "service" ? serviceSamplePaths : pluginSamplePaths;
    const tarPaths = relPaths.map(p => "package/" + p);
    pathsByKey[key] = tarPaths;
    const stage = join(dir, "stage-" + key);
    for (const p of tarPaths) {
      await mkdir(dirname(join(stage, p)), {recursive: true});
      await writeFile(join(stage, p), p === "package/package.json" ? JSON.stringify(pkg) : p);
    }
    execFileSync("tar", ["-czf", join(dir, key + ".tgz"), "-C", stage, ...tarPaths]);
  }
  const manifest = await inspect(dir, "v" + pkgByKey["asset-library"].version);
  await writeFile(join(dir, "release.json"), JSON.stringify(manifest));
  for (const targetVersion of ["1.2.3-beta.1", "1.2.3"]) {
    const out = join(dir, targetVersion);
    const promoted = await repackLibraryTarball(dir, "v" + targetVersion, out);
    assert.equal(promoted.version, targetVersion);
    assert.deepEqual(await repackLibraryTarball(dir, "v" + targetVersion, out), promoted);
    for (const key of libraries) {
      assert.equal((await readFile(join(out, key + ".tgz"))).readUInt32LE(4), 0);
      const unpacked = join(out, "unpacked-" + key);
      await mkdir(unpacked);
      execFileSync("tar", ["-xzf", join(out, key + ".tgz"), "-C", unpacked]);
      const rewritten = JSON.parse(await readFile(join(unpacked, "package/package.json"), "utf8"));
      assert.equal(rewritten.version, targetVersion);
      if (key === "service") assert.equal(rewritten.dependencies["@solarcloud7/clusterio-asset-library"], targetVersion);
      if (key === "plugin") {
        assert.equal(rewritten.dependencies["@solarcloud7/clusterio-asset-library"], targetVersion);
        assert.equal(rewritten.dependencies["@solarcloud7/factorio-asset-service"], targetVersion);
      }
      for (const p of pathsByKey[key]) {
        if (p !== "package/package.json") assert.equal(await readFile(join(unpacked, p), "utf8"), p);
      }
    }
  }
  manifest.packages.plugin.integrity = "wrong";
  await writeFile(join(dir, "release.json"), JSON.stringify(manifest));
  await assert.rejects(repackLibraryTarball(dir, tag, join(dir, "invalid")), /metadata does not match/);
});

test("a partial GitHub release resumes from the matching draft across all three verified tarballs", async () => {
  const bytesByKey = {
    "asset-library": Buffer.from("library tarball bytes"),
    service: Buffer.from("service tarball bytes"),
    plugin: Buffer.from("plugin tarball bytes"),
  };
  const sha512 = buf => "sha512-" + createHash("sha512").update(buf).digest("base64");
  const input = {
    ...release,
    packages: Object.fromEntries(libraries.map(k => [k, {...packages[k], integrity: sha512(bytesByKey[k])}])),
  };
  const notes = notesFor(input);
  for (const key of libraries) assert.ok(notes.includes(packages[key].name));
  const writes = [];
  let entry, failServiceOnce = true, failPublish = true;
  async function api(path, method = "GET", value) {
    if (method === "GET") return entry ? [entry] : [];
    writes.push(method + " " + path);
    if (path === "releases") {
      assert.equal(value.draft, true);
      assert.equal(value.tag_name, tag);
      assert.equal(value.target_commitish, context.GITHUB_SHA);
      return entry = {...value, id: 42, assets: []};
    }
    if (path === "releases/assets/9") {
      assert.equal(method, "DELETE");
      entry.assets = entry.assets.filter(a => a.id !== 9);
      return;
    }
    if (path.startsWith("releases/42/assets?name=")) {
      assert.equal(method, "POST");
      const file = path.split("?name=")[1];
      const key = libraries.find(k => packages[k].file === file);
      assert.deepEqual(value, bytesByKey[key]);
      if (file === "service.tgz" && failServiceOnce) {
        failServiceOnce = false;
        entry.assets.push({id: 9, name: file, state: "starter", size: 0});
        throw Error("502");
      }
      const asset = {name: file, state: "uploaded", size: value.length,
        digest: "sha256:" + createHash("sha256").update(value).digest("hex")};
      entry.assets.push(asset);
      return asset;
    }
    assert.equal(path, "releases/42");
    assert.equal(method, "PATCH");
    assert.deepEqual(value, {draft: false});
    if (failPublish) {
      failPublish = false;
      throw Error("lost connection");
    }
    return Object.assign(entry, value);
  }
  const run = (data = bytesByKey) => finalize(input, data, context.GITHUB_SHA, api);
  await assert.rejects(run({...bytesByKey, plugin: Buffer.from("modified")}));
  assert.equal(writes.length, 0);
  await assert.rejects(run(), /502/);
  await assert.rejects(run(), /lost connection/);
  const pluginAsset = entry.assets.find(a => a.name === "plugin.tgz");
  const {digest} = pluginAsset;
  pluginAsset.digest = "wrong";
  await assert.rejects(run(), /archive mismatch/);
  assert.ok(entry.draft);
  pluginAsset.digest = digest;
  assert.equal((await run()).draft, false);
  await run();
  assert.deepEqual(writes, [
    "POST releases",
    "POST releases/42/assets?name=asset-library.tgz",
    "POST releases/42/assets?name=service.tgz",
    "DELETE releases/assets/9",
    "POST releases/42/assets?name=service.tgz",
    "POST releases/42/assets?name=plugin.tgz",
    "PATCH releases/42",
    "PATCH releases/42",
  ]);
  entry.body = "someone else's release";
  await assert.rejects(run(), /conflicting/);
});

test("registry visibility can take eight minutes and propagation retries are read-only", async () => {
  for (const visibleAt of [120_000, 475_000, Infinity]) {
    let elapsed = 0, writes = 0, reads = 0;
    const read = async () => {
      reads++;
      return elapsed >= visibleAt ? metadata("asset-library", "service", "plugin") : metadata();
    };
    const result = publish(release, read, () => writes++, async ms => { elapsed += ms; }, () => elapsed);
    if (visibleAt === Infinity) await assert.rejects(result, /visible/);
    else await result;
    assert.equal(writes, 1);
    assert.ok(reads > 2);
    assert.equal(elapsed, Math.min(480_000, Math.ceil(visibleAt / 10_000) * 10_000));
  }
});
