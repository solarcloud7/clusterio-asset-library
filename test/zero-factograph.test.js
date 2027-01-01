import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {dirname, join, relative, resolve} from "node:path";
import {test} from "node:test";
import {fileURLToPath} from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set([".git", "node_modules", "dist", ".vscode"]);

function listFiles(dir) {
  if (existsSync(join(dir, ".git"))) {
    return execFileSync("git", ["ls-files"], {cwd: dir, encoding: "utf8"})
      .split(/\r?\n/)
      .filter(Boolean);
  }
  const out = [];
  const walk = current => {
    for (const entry of readdirSync(current, {withFileTypes: true})) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(current, entry.name));
      } else if (entry.isFile()) {
        out.push(relative(dir, join(current, entry.name)).replaceAll("\\", "/"));
      }
    }
  };
  walk(dir);
  return out;
}

test("repository contains zero retired factograph references outside AGENTS.md ban line", () => {
  const tracked = listFiles(REPO_ROOT);
  const offenders = [];
  for (const rel of tracked) {
    if (rel === "test/zero-factograph.test.js") continue;
    if (rel.toLowerCase().includes("factograph")) {
      offenders.push(`${rel}: path contains retired name`);
    }
    let text;
    try {
      text = readFileSync(join(REPO_ROOT, rel), "utf8");
    } catch (err) {
      if (err?.code === "ENOENT") continue;
      throw err;
    }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.toLowerCase().includes("factograph")) continue;
      if (rel === "AGENTS.md" && line.includes("ZERO `factograph`")) continue;
      offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
    }
  }
  assert.deepEqual(offenders, [], `Retired factograph reference found:\n${offenders.join("\n")}`);
});
