import {hash} from "node:crypto";
import {mkdir, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {PNG} from "pngjs";

const sha = data => hash("sha256", data);
export async function comparisonFixture(root, color = 93) {
  const scene = {name: "Two poses", center: {x: 0, y: 0}, width: 256, height: 192, pixelsPerTile: 32,
    frames: [50, 60], entities: [{name: "fixture", direction: 4, x: 0, y: 0}]};
  const request = {scene, original: {game: "2.1", prototypeChecksum: 100}};
  const key = sha(JSON.stringify(request)), folder = join(root, "captures", key);
  await mkdir(folder, {recursive: true});
  const files = {};
  async function store(name, bytes) {
    await writeFile(join(folder, name), bytes);
    files[name] = sha(bytes);
  }
  const png = new PNG({width: scene.width, height: scene.height});
  png.data.fill(255);
  for (const tick of scene.frames) {
    // These translucent greens can collapse to one value on a premultiplied canvas.
    png.data.set([color, tick === 60 ? 82 : 83, 70, 238], 4 * (96 * scene.width + 128));
    await store(tick + ".png", PNG.sync.write(png));
    await store(tick + ".json", JSON.stringify({screenshotTick: tick, observationTick: tick,
      entities: [{...scene.entities[0], unit: 5}], observed: [{unit: 5, status: "idle"}]}));
  }
  const manifest = {schema: 1, request, files}, evidence = sha(JSON.stringify(manifest));
  await store("manifest.json", JSON.stringify({...manifest, evidence}));
  await writeFile(join(root, "comparisons.json"), JSON.stringify([{label: "Check pose",
    a: {evidence, tick: 50}, b: {evidence, tick: 60}, focus: scene.entities[0]}]));
  return folder;
}

export async function checkComparison(page, directory) {
  await page.getByLabel("Open capture folder").setInputFiles(directory);
  await page.getByText("1 changed pixel", {exact: true}).waitFor();
  await page.getByLabel("Saved comparison").selectOption({label: "Check pose"});
  await page.getByText("1 changed pixel", {exact: true}).waitFor();
  await page.getByRole("button", {name: "Difference", exact: true}).click();
  await page.getByLabel("Tolerance").selectOption("3");
  await page.getByText("0 changed pixels", {exact: true}).waitFor();
}
