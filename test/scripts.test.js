import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync, globSync, readFileSync} from "node:fs";
import {basename, dirname, resolve} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";

const root = new URL("..", import.meta.url);
const rootPath = fileURLToPath(root);
const read = path => readFileSync(new URL(path, root), "utf8");
const {scripts} = JSON.parse(read("package.json"));
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {cwd: root, encoding: "utf8"})
  .trim().split(/\r?\n/).filter(Boolean);
const tracked = execFileSync("git", ["ls-files"], {cwd: root, encoding: "utf8"})
  .trim().split(/\r?\n/).filter(Boolean);
test("every test file is run by a script, and CI runs that script", () => {
  const automatic = Object.keys(scripts).filter(name => name.startsWith("test:") && scripts[name].includes("--test"));
  const run = new Set(automatic.flatMap(name => scripts[name].split(" ").filter(part => /\.(m?js)$/.test(part) && !part.includes("fixtures"))
    .flatMap(pattern => globSync(pattern, {cwd: root}))).map(path => path.replaceAll("\\", "/")));
  for (const [script, pattern] of [
    ["test:browser:selectors", "packages/asset-library/test/browser/*.browser.test.js"],
    ["test:ui", "packages/plugin/test/ui/*.browser.test.jsx"],
    ["test:e2e", "packages/plugin/test/e2e/*.spec.js"],
  ]) {
    if (scripts[script]?.includes("vitest") || scripts[script]?.includes("playwright")) {
      for (const path of globSync(pattern, {cwd: root})) run.add(path.replaceAll("\\", "/"));
    }
  }
  const tests = files.filter(path => /\.(test|browser|spec)\.m?[jt]s$/.test(path) || /\.browser\.test\.jsx$/.test(path) || /\.m?js$/.test(path) && /from "node:test"/.test(read(path)));
  assert.ok(tests.length > 40);
  assert.deepEqual(tests.filter(path => !run.has(path)), [], "No script runs these tests");
  const workflow = read(".github/workflows/ci.yml");
  for (const name of Object.keys(scripts).filter(name => name.startsWith("test:"))) {
    assert.ok(workflow.includes("pnpm run " + name), "CI doesn't run " + name);
  }
});

test("each script starts a file that exists", () => {
  for (const [name, command] of Object.entries(scripts)) for (const part of command.split(" ")) {
    if (/\.(m?[jt]s)$/.test(part)) assert.ok(globSync(part, {cwd: root}).length, name + " needs " + part);
  }
});

function stripFencedBlocks(markdown) {
  return markdown.replaceAll("\r\n", "\n").replace(/^```[^\n]*\n[\s\S]*?^```$/gm, "");
}

function headingSlugs(markdown) {
  const slugs = new Set();
  const counts = new Map();
  for (const [, raw] of stripFencedBlocks(markdown).matchAll(/^#{1,6}\s+(.+)$/gm)) {
    const clean = raw
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/ /g, "-");
    const seen = counts.get(clean) ?? 0;
    counts.set(clean, seen + 1);
    slugs.add(seen === 0 ? clean : `${clean}-${seen}`);
  }
  return slugs;
}

test("documentation has unique doc basenames and valid relative links", () => {
  const mdFiles = tracked.filter(path => path.endsWith(".md"));
  const docBasenames = new Map();
  const brokenLinks = [];
  const slugCache = new Map();
  const slugsFor = absPath => {
    if (!slugCache.has(absPath)) slugCache.set(absPath, headingSlugs(readFileSync(absPath, "utf8")));
    return slugCache.get(absPath);
  };

  for (const rel of mdFiles) {
    if (rel.startsWith("docs/")) {
      const name = basename(rel);
      if (name !== "README.md") {
        const list = docBasenames.get(name) ?? [];
        list.push(rel);
        docBasenames.set(name, list);
      }
    }
    const text = read(rel).replaceAll("\r\n", "\n");
    const proseNoCode = stripFencedBlocks(text).replace(/`[^`\n]+`/g, "");

    const baseDir = dirname(resolve(rootPath, rel));
    for (const [, rawTarget] of proseNoCode.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      if (/^(?:https?:|mailto:|data:)/i.test(rawTarget)) continue;
      const hashIndex = rawTarget.indexOf("#");
      const filePart = hashIndex === -1 ? rawTarget : rawTarget.slice(0, hashIndex);
      const anchor = hashIndex === -1 ? "" : decodeURIComponent(rawTarget.slice(hashIndex + 1));
      const targetPath = filePart ? resolve(baseDir, filePart) : resolve(rootPath, rel);
      if (!existsSync(targetPath)) {
        brokenLinks.push(`${rel} -> ${rawTarget} (missing target)`);
        continue;
      }
      if (anchor && targetPath.endsWith(".md") && !slugsFor(targetPath).has(anchor)) {
        brokenLinks.push(`${rel} -> ${rawTarget} (missing heading #${anchor})`);
      }
    }
  }

  const duplicates = [...docBasenames.entries()].filter(([, list]) => list.length > 1)
    .map(([name, list]) => `${name}: ${list.join(", ")}`);
  assert.deepEqual(duplicates, [], `Duplicate .md basenames under docs/:\n${duplicates.join("\n")}`);
  assert.deepEqual(brokenLinks, [], `Broken relative markdown links:\n${brokenLinks.join("\n")}`);
});
