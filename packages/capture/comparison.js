import {hash} from "node:crypto";
import {mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";

// Packed RGB after presentation. Count the union of visible artwork on both sides.
export function compareRegion(game, actual, {width, height, background, left = 0, right = width, top = 0, bottom = height, tolerance = 3}) {
  if (![width, height, left, right, top, bottom, tolerance].every(Number.isSafeInteger)
      || left < 0 || right > width || right <= left || top < 0 || bottom > height || bottom <= top || tolerance < 0 || tolerance > 255) {
    throw new Error("Invalid comparison region or tolerance");
  }
  if ([game, actual, background].some(bytes => bytes.length !== width * height * 3)) {
    throw new Error("Incorrect RGB dimensions");
  }
  let measured = 0, changed = 0, peak = 0;
  for (let y = top; y < bottom; y++) {
    const end = 3 * (width * y + right);
    for (let i = 3 * (width * y + left); i < end; i += 3) {
      if (game[i] === background[i] && actual[i] === background[i]
        && game[i+1] === background[i+1] && actual[i+1] === background[i+1]
        && game[i+2] === background[i+2] && actual[i+2] === background[i+2]) continue;
      measured++;
      const error = Math.max(Math.abs(actual[i] - game[i]), Math.abs(actual[i+1] - game[i+1]), Math.abs(actual[i+2] - game[i+2]));
      if (error > tolerance) changed++;
      peak = Math.max(peak, error);
    }
  }
  if (!measured) throw new Error("Empty game comparison");
  return {measured, changed, peak};
}

export async function writeScores(file, rows) {
  if (!rows.length) throw new Error("No comparisons to report");
  await writeFile(file, JSON.stringify(rows, null, 2));
  return rows.every(row => row.changed === 0);
}

// A report never changes the game evidence. Store each distinct rendered PNG once per run.
export async function writeComparisons(folder, results) {
  await mkdir(folder, {recursive: true});
  const saved = new Set(), pairs = [];
  for (const {app, scene, evidence, tick, png, scores, note} of results) {
    const render = hash("sha256", png);
    if (!saved.has(render)) {
      await writeFile(join(folder, render + ".png"), png, {flag: "wx"});
      saved.add(render);
    }
    const summary = Object.entries(scores).map(([name, s]) =>
      name + " · " + s.changed + " of " + s.measured + " visible pixels above RGB 3, peak " + s.peak);
    pairs.push({label: [app, scene, "tick " + tick].join(" · "), a: {evidence, tick},
      b: {evidence, tick, render, label: app}, note: [note, ...summary].join(". ")});
  }
  await writeFile(join(folder, "comparisons.json"), JSON.stringify(pairs, null, 2), {flag: "wx"});
}

// Keep changed results, and reopen the previous report on an identical replay.
export async function publishComparisons(root, results) {
  const reports = join(root, "reports");
  await mkdir(reports, {recursive: true});
  const stage = await mkdtemp(join(root, ".report-"));
  try {
    await writeComparisons(stage, results);
    const id = hash("sha256", await readFile(join(stage, "comparisons.json")));
    const folder = join(reports, id);
    try { await rename(stage, folder); }
    catch (error) {
      if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(error.code)) throw error;
      for (const file of await readdir(stage)) {
        if (!(await readFile(join(stage, file))).equals(await readFile(join(folder, file)))) {
          throw new Error("Damaged saved result: " + file);
        }
      }
    }
    return folder;
  } finally { await rm(stage, {recursive: true, force: true}); }
}
