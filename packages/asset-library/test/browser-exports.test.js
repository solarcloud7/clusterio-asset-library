import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {dirname, posix, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const importPattern = /(?:^|\n)\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?["']([^"']+)["']/g;

async function collectImports(entryRel) {
  const visited = new Set();
  const external = new Set();
  const queue = [resolve(pkgRoot, entryRel)];
  while (queue.length) {
    const file = queue.pop();
    const rel = "/" + file.slice(pkgRoot.length + 1).replaceAll("\\", "/");
    if (visited.has(rel)) continue;
    visited.add(rel);
    const source = await readFile(file, "utf8");
    for (const [, specifier] of source.matchAll(importPattern)) {
      if (!specifier.startsWith(".")) {
        external.add(specifier);
        continue;
      }
      const next = resolve(dirname(file), specifier);
      queue.push(next);
    }
  }
  return {
    files: [...visited].sort(),
    external: [...external].sort(),
  };
}

test("browser selector entry points stay zero-dependency with only documented transitive modules", async () => {
  const machines = await collectImports("machines/index.js");
  assert.deepEqual(machines.external, []);
  assert.deepEqual(
    machines.files.filter(path => !path.startsWith("/machines/")),
    ["/images/layers.js", "/pipes/index.js"],
  );

  const vehicles = await collectImports("vehicles/index.js");
  assert.deepEqual(vehicles.external, []);
  assert.deepEqual(
    vehicles.files.filter(path => !/^\/(vehicles|machines)\//.test(path)),
    ["/images/layers.js", "/pipes/index.js"],
  );

  const natural = await collectImports("natural/index.js");
  assert.deepEqual(natural.external, []);
  assert.deepEqual(
    natural.files.filter(path => !path.startsWith("/natural/")),
    ["/images/layers.js"],
  );

  for (const rel of ["rails/index.js", "rails/elevated.js", "rails/signals.js"]) {
    const rails = await collectImports(rel);
    assert.deepEqual(rails.external, [], rel);
    assert.ok(rails.files.every(path => posix.dirname(path) === "/rails"), rel + ": " + rails.files.join(", "));
  }
});
