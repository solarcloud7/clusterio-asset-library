import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {dirname, join, resolve} from "node:path";
import {test} from "node:test";
import {fileURLToPath} from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("repository contains zero retired factograph references outside AGENTS.md ban line", () => {
  const tracked = execFileSync("git", ["ls-files"], {cwd: REPO_ROOT, encoding: "utf8"})
    .split(/\r?\n/)
    .filter(Boolean);
  const offenders = [];
  for (const rel of tracked) {
    if (rel === "test/zero-factograph.test.js") continue;
    let text;
    try {
      text = readFileSync(join(REPO_ROOT, rel), "utf8");
    } catch {
      continue;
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
