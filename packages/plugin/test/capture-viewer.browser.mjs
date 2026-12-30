import assert from "node:assert/strict";
import {mkdir, mkdtemp, readFile, rename, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import test from "node:test";
import {chromium} from "playwright";
import {comparisonFixture, checkComparison} from "./capture-fixture.mjs";
import {buildViewer} from "../viewer/build.mjs";
import {serveViewer} from "../viewer/local.mjs";
import {writeComparisons} from "../../capture/comparison.js";

test("the local launcher discovers the collection and reports without exposing private inputs", async t => {
  const root = await mkdtemp(join(tmpdir(), "capture-local-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const folder = await comparisonFixture(root);
  await mkdir(join(root, "notes", "generated"), {recursive: true});
  await rename(join(root, "comparisons.json"), join(root, "notes", "generated", "comparisons.json"));
  await writeFile(join(folder, "driver.lua"), "not for browsers");
  const html = join(root, "index.html");
  await buildViewer(html);
  const {server, url} = await serveViewer(root, await readFile(html));
  t.after(() => server.close());
  assert.equal((await fetch(new URL("/inventory", url))).status, 404);
  const paths = await (await fetch(url + "inventory")).json();
  assert.equal(paths.some(path => path.includes("driver")), false);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(url);
  await page.getByText("1 changed pixel", {exact: true}).waitFor();
  const {evidence} = JSON.parse(await readFile(join(folder, "manifest.json")));
  await writeComparisons(join(root, "reports", "run"), [{app: "Sample", scene: "Two poses", tick: 50,
    evidence, png: await readFile(join(folder, "50.png")), scores: {}, note: "Example"}]);
  await page.getByText("Refresh collection").click();
  await page.getByText(/2 saved comparisons/).waitFor();
  await page.getByLabel("Saved comparison").selectOption({label: "Sample · Two poses · tick 50"});
  await page.getByText("0 changed pixels", {exact: true}).waitFor();
  await page.getByText(/Saved render/).waitFor();
});

test("a remembered read-only collection reopens on the same origin until forgotten", async t => {
  const root = await mkdtemp(join(tmpdir(), "capture-permission-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const folder = await comparisonFixture(root);
  const html = join(root, "index.html");
  await buildViewer(html);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route("https://viewer.invalid/", route => route.fulfill({path: html, contentType: "text/html"}));
  await page.goto("https://viewer.invalid/");
  const files = {};
  for (const name of ["manifest.json", "50.png", "60.png", "50.json", "60.json"]) {
    files[name] = (await readFile(join(folder, name))).toString("base64");
  }
  // Use a real browser directory handle and IndexedDB, replacing only the native OS picker.
  await page.evaluate(async ({files, key}) => {
    const dir = await navigator.storage.getDirectory();
    const captures = await dir.getDirectoryHandle("captures", {create: true});
    const run = await captures.getDirectoryHandle(key, {create: true});
    for (const [name, data] of Object.entries(files)) {
      const file = await run.getFileHandle(name, {create: true});
      const writer = await file.createWritable();
      await writer.write(Uint8Array.fromBase64(data));
      await writer.close();
    }
    window.showDirectoryPicker = async () => dir;
  }, {files, key: folder.split(/[\\/]/).at(-1)});
  await page.getByText("Remember collection").click();
  await page.getByText("1 changed pixel", {exact: true}).waitFor();
  await page.reload();
  await page.getByText("1 changed pixel", {exact: true}).waitFor();
  await page.getByText("Forget collection").click();
  await page.getByText("Remember collection").waitFor();
  await page.reload();
  await page.getByText("Remember collection").waitFor();
  assert.equal(await page.locator("canvas").count(), 0);
});

test("offline comparisons stay local, preserve native pixels and clear a damaged frame", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "capture-view-"));
  t.after(() => rm(tmp, {recursive: true, force: true}));
  const dir = join(tmp, "proof"), folder = await comparisonFixture(dir);
  const html = join(tmp, "index.html");
  await buildViewer(html);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({offline: true, deviceScaleFactor: 2});
  const problems = [];
  page.setDefaultTimeout(5_000);
  page.on("pageerror", e => problems.push(e.message));
  page.on("request", req => { if (!req.url().startsWith("file:")) problems.push(req.url()); });
  await page.goto(pathToFileURL(html).href);
  await checkComparison(page, dir);
  const a = page.locator("canvas").first();
  assert.equal(await a.evaluate(c => c.width / c.getBoundingClientRect().width), 2);
  await page.getByRole("button", {name: "2×"}).click();
  assert.equal(await a.evaluate(c => c.width / c.getBoundingClientRect().width), 1);
  await page.getByRole("combobox", {name: "Tick B"}).selectOption("50");
  await page.getByText("0 changed pixels", {exact: true}).waitFor();
  await page.getByLabel("Tolerance").selectOption("0");
  await page.getByLabel("Comparison PNG").setInputFiles(join(folder, "60.png"));
  await page.getByText("1 changed pixel", {exact: true}).waitFor();
  await page.getByText(/External PNG.*Unverified/).waitFor();
  await page.getByRole("button", {name: "Fit", exact: true}).click();
  assert.equal(await page.locator(".cv-metrics strong").innerText(), "1 changed pixel");
  await page.getByRole("button", {name: "Remove PNG"}).click();
  await page.getByText("0 changed pixels", {exact: true}).waitFor();
  await page.getByLabel("Comparison PNG").setInputFiles({name: "bad.png", mimeType: "image/png", buffer: Buffer.alloc(16)});
  await page.getByText(/Expected a full scene PNG/).waitFor();
  assert.equal(await page.locator("canvas").count(), 0);
  await writeFile(join(folder, "60.png"), "damaged");
  await page.getByLabel("Open capture folder").setInputFiles(dir);
  await page.getByText(/Digest mismatch.*60.png/).waitFor();
  assert.equal(await page.locator("canvas").count(), 0);
  const file = join(folder, "manifest.json");
  await writeFile(file, (await readFile(file, "utf8")).replace("Two poses", "Untrusted"));
  await page.getByLabel("Open capture folder").setInputFiles(dir);
  await page.getByText(/Capture identity mismatch/).waitFor();
  assert.equal(await page.locator("canvas").count(), 0);

  // Independent runs can have the same request key and different observations or pixels.
  const repeats = join(tmp, "repeats");
  await comparisonFixture(join(repeats, "first"));
  await comparisonFixture(join(repeats, "second"), 133);
  await page.getByLabel("Open capture folder").setInputFiles(repeats);
  await page.getByText("1 changed pixel", {exact: true}).waitFor();
  const capture = name => page.getByRole("combobox", {name: "Capture " + name});
  const initial = await capture("A").inputValue();
  const other = (await capture("B").locator("option").evaluateAll(opts => opts.map(o => o.value))).find(v => v !== initial);
  await capture("B").selectOption(other);
  await page.getByRole("combobox", {name: "Tick B"}).selectOption("50");
  await page.getByText("Peak Δ 40", {exact: true}).waitFor();
  assert.deepEqual(problems, []);
});
