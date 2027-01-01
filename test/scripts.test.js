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
// These need a real game, so somebody has to start them.
const manual = ["test:principal", "test:artwork"];

test("every test file is run by a script, and CI runs that script", () => {
  const automatic = Object.keys(scripts).filter(name => name.startsWith("test:") && scripts[name].includes("--test"));
  const run = new Set(automatic.flatMap(name => scripts[name].split(" ").filter(part => /\.(m?js)$/.test(part) && !part.includes("fixtures"))
    .flatMap(pattern => globSync(pattern, {cwd: root}))).map(path => path.replaceAll("\\", "/")));
  const tests = files.filter(path => /\.(test|browser)\.m?[jt]s$/.test(path) || /\.m?js$/.test(path) && /from "node:test"/.test(read(path)));
  assert.ok(tests.length > 40);
  assert.deepEqual(tests.filter(path => !run.has(path)), [], "No script runs these tests");
  const workflow = read(".github/workflows/ci.yml");
  for (const name of Object.keys(scripts).filter(name => name.startsWith("test:"))) {
    if (manual.includes(name) || name === "test:relay") continue;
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

test("documentation has unique doc basenames, canonical titles, zero FG Mermaid nodes, and valid relative links", () => {
  const mdFiles = tracked.filter(path => path.endsWith(".md"));
  const docBasenames = new Map();
  const badTitles = [];
  const fgNodes = [];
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
    const prose = stripFencedBlocks(text);

    for (const match of prose.matchAll(/^#{1,6}\s+Factorio Asset Library\b.*$/gim)) {
      badTitles.push(`${rel}: ${match[0]}`);
    }

    for (const [, diagram] of text.matchAll(/^```mermaid\n([\s\S]*?)^```$/gm)) {
      if (/\bFG(?:\[|\s)/.test(diagram)) fgNodes.push(`${rel}: Mermaid diagram contains FG node ID`);
    }
    const proseNoCode = prose.replace(/`[^`\n]+`/g, "");
    if (/\bFG\[/.test(proseNoCode)) fgNodes.push(`${rel}: contains FG[ node reference`);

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
  assert.deepEqual(badTitles, [], `Non-canonical title found:\n${badTitles.join("\n")}`);
  assert.deepEqual(fgNodes, [], `Retired FG Mermaid node ID found:\n${fgNodes.join("\n")}`);
  assert.deepEqual(brokenLinks, [], `Broken relative markdown links:\n${brokenLinks.join("\n")}`);
});
