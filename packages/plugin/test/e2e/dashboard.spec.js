import {hash} from "node:crypto";
import {PNG} from "pngjs";
import {archive, mod} from "../../../../test/fixtures/installation.mjs";
import {announcer} from "../../controller/events.js";
import {partsOf} from "../../controller/status.js";
import {ArtworkRequest, LibraryStatusEvent, LibraryStatusRequest} from "../../index.js";
import {artworkFixture, packFixture} from "../artwork-fixture.mjs";
import {cluster} from "../cluster.mjs";
import {subscriptions} from "../dashboard-site.mjs";
import {client as clientRow, pack, status} from "../status-replies.mjs";
import {expect, test} from "./fixtures.mjs";

function makeSheet(width, height) {
  const png = new PNG({width, height});
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x % 128 - 64;
      const dy = y % 128 - 64;
      const inside = dx * dx + dy * dy < 55 ** 2;
      png.data.set([90 + x / width * 160, 130, 230 - y / height * 160, inside ? 255 : 0], (y * width + x) * 4);
    }
  }
  return PNG.sync.write(png);
}

test("Clusterio shell loads built plugin and enforces browse permission on sidebar", async ({page, site, obs}) => {
  await page.exposeFunction("controllerSend", async (data, permission) => {
    if (permission === "subscribe") return undefined;
    if (data.action === "sources") return {sources: []};
    return {state: "no_pack", error: "No default mod pack."};
  });

  await page.goto(site.url + "/?permissions=");
  await expect(page.getByRole("button", {name: "Toggle navigation menu"})).toBeVisible();
  await expect(page.getByRole("link", {name: "Asset Library"})).toHaveCount(0);

  await page.goto(site.url);
  await page.getByRole("link", {name: "Asset Library"}).click();
  await expect(page).toHaveURL(/\/asset-library$/);
  await expect(page.getByText("No artwork has been imported yet.")).toBeVisible();
  expect(obs.problems).toEqual([]);
});

test("real service and controller browse original with passing evidence and origin isolation", async ({page, site, obs, scope}) => {
  const {control, service, http} = await artworkFixture(scope);
  const sheetBytes = makeSheet(256, 128);
  const bytes = await archive(3, {"graphics/signal-sheet.png": sheetBytes}, mod, `${mod.name}_${mod.version}`);
  await service.importMod({...mod, sha1: hash("sha1", bytes)}, [bytes]);

  const subscribe = subscriptions(page, control);
  await page.exposeFunction("controllerSend", (data, permission) =>
    permission === "subscribe" ? subscribe(data) : control.send(new ArtworkRequest(data)));

  await page.goto(site.url + "/asset-library");
  await page.getByRole("tab", {name: "Files"}).click();
  await page.getByRole("button", {name: /graphics/}).click();
  await page.getByRole("button", {name: /signal-sheet\.png/}).click();

  const evidence = page.getByRole("region", {name: "Evidence for the latest read"});
  await expect(evidence).toHaveAttribute("data-state", "passed");
  expect(await evidence.locator("details").evaluate(el => el.open)).toBe(false);
  await expect(evidence.locator("[data-check='decodes']")).toHaveAttribute("data-state", "passed");
  await expect(evidence.locator("[data-check='transforms']")).toHaveAttribute("data-state", "passed");
  expect([...obs.origins]).toEqual([new URL(site.url).origin]);
  expect([...obs.origins]).not.toContain(new URL(http.url).origin);
  expect(obs.problems).toEqual([]);
});

test("real service and controller items load, search, survive restart, and clear on permission loss", async ({page, site, obs, scope}) => {
  const f = await packFixture(scope, {
    items: {
      item: {item: ["iron-plate", "copper-plate"]},
      fluid: {fluid: ["water"]},
      recipe: {recipe: ["iron-plate"]},
    },
  });
  await f.available();

  const subscribe = subscriptions(page, f.control);
  await page.exposeFunction("controllerSend", (data, permission) =>
    permission === "subscribe" ? subscribe(data) : f.control.send(new ArtworkRequest(data)));

  await page.goto(site.url + "/asset-library");
  const items = page.getByRole("region", {name: "Items"});
  await expect(items.getByRole("status")).toHaveText("4 in Test pack 1");

  await page.getByLabel("Search by name").fill("copper");
  await expect(items.getByRole("status")).toHaveText("1 match in Test pack 1");
  await items.getByRole("button", {name: /copper-plate/}).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.waitForFunction(() => document.querySelector("[role=dialog]")?.contains(document.activeElement));
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await f.http.close();
  await f.restart();
  await page.getByLabel("Search by name").fill("");
  await expect(items.getByRole("status")).toHaveText("4 in Test pack 1");
  await items.getByRole("button", {name: /water/}).click();
  await expect(page.getByRole("img", {name: "water icon"})).toBeVisible();
  await expect.poll(() => page.getByRole("img", {name: "water icon"}).evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await page.waitForFunction(() => document.querySelector("[role=dialog]")?.contains(document.activeElement));
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  f.allow([]);
  await page.evaluate(() => window.connection.allow([]));
  await expect(page.getByRole("link", {name: "Asset Library"})).toHaveCount(0);
  await expect(page.getByText("You don't have permission to see these items")).toBeVisible();
  await expect(items.locator(".al-tile")).toHaveCount(0);
  expect([...obs.origins]).toEqual([new URL(site.url).origin]);
  expect(obs.problems).toEqual([]);
});

test("live status events push with frozen clock and recover after disconnect", async ({page, site, obs}) => {
  await page.clock.install();
  const {open, controller} = cluster();
  const events = announcer(controller, LibraryStatusEvent, () => {});
  const tab = open();
  const subscribe = subscriptions(page, tab.control);

  const at = "2026-12-22T19:44:14.440Z";
  const volume = {path: "/factorio-versions", kind: "volume", name: "factorio-versions", freeBytes: 80_000_000_000};
  const makeReply = (appName, checked) => status({
    clients: [clientRow({location: "/factorio-versions/2.1.25"})],
    selected: pack({
      packId: 12,
      name: "Live Pack",
      declaredTarget: "2.1",
      runtimeVersion: "2.1.25",
      applications: [{name: appName, coverage: {state: "complete", checked, requiredGaps: 0, optionalGaps: 0}}],
    }),
    exports: [{packId: 12, version: "2.1.25", state: "ready", exportedAt: at, reason: null}],
    choices: [],
    downloads: {blocked: null, problem: null, account: true, username: "engineer", accountTestedAt: at,
      accountError: null, accountRefused: false, accountChecking: false, movable: true, storage: volume, current: null},
  });

  await page.exposeFunction("controllerSend", async (data, permission) => {
    if (permission === "subscribe") return data[0].endsWith(":LibraryStatusEvent") && subscribe(data);
    if (permission === ArtworkRequest.permission) return {state: "no_pack", error: "No pack."};
    return undefined;
  });

  events.set(partsOf(makeReply("atlas", 10)));
  const permissions = [ArtworkRequest.permission, LibraryStatusRequest.permission].join(",");
  await page.goto(site.url + "/asset-library?permissions=" + permissions);
  await expect(page.locator("[data-section='apps']")).toContainText("atlas");
  await page.clock.pauseAt(Date.now() + 60_000);

  events.set(partsOf(makeReply("relay", 20)));
  await expect(page.locator("[data-section='apps']")).toContainText("relay");

  await page.evaluate(() => window.connection.change("close"));
  await expect(page.getByRole("heading", {name: "Connecting"})).toBeVisible();
  events.set(partsOf(makeReply("recovered-app", 30)));
  await page.evaluate(() => window.connection.change("connect"));
  await expect(page.locator("[data-section='apps']")).toContainText("recovered-app");
  expect(obs.problems).toEqual([]);
});
