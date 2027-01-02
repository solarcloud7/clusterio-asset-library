import {afterEach, expect, test, vi} from "vitest";
import {cleanup} from "vitest-browser-react";
import {page} from "vitest/browser";
import {Overview} from "../../web/overview.jsx";
import {statusFixtures} from "../status-fixtures.mjs";
import {client as clientRow, pack, status} from "../status-replies.mjs";
import {fullAccess, renderWithAntd, viewerAccess} from "./helpers.jsx";
import {resetClusterState, setClusterState} from "./web-ui-stub.jsx";

afterEach(async () => {
  await cleanup();
  resetClusterState();
  await page.viewport(1280, 900);
});

const at = "2026-12-22T19:44:14.440Z";
const volume = {path: "/factorio-versions", kind: "volume", name: "factorio-versions", freeBytes: 80_000_000_000};
const baseDownloads = (overrides = {}) => ({
  blocked: null, problem: null, account: true, username: "engineer", accountTestedAt: at,
  accountError: null, accountRefused: false, accountChecking: false, movable: true, storage: volume, current: null,
  ...overrides,
});
const modPacks = [
  {id: 12, name: "My Pack", factorioVersion: "2.1"},
  {id: 13, name: "Old Pack", factorioVersion: "2.0.76"},
];
const instances = [
  {id: 101, name: "Alpha", status: "running", factorioVersion: "2.1.25"},
  {id: 102, name: "Beta", status: "running", modPackId: 13, factorioVersion: "2.0.76"},
];

function createStatusClient(overrides = {}) {
  return {
    listReleases: vi.fn(async () => ["2.1.26", "2.1.25", "2.0.76"].map(version => ({version, stable: version !== "2.1.26"}))),
    downloadClient: vi.fn(async () => ({})),
    exportArtwork: vi.fn(async () => ({})),
    chooseInstance: vi.fn(async () => ({})),
    select: vi.fn(async () => ({})),
    checkAccount: vi.fn(async () => ({})),
    saveAccount: vi.fn(async () => ({})),
    moveFolder: vi.fn(async () => ({})),
    ...overrides,
  };
}

function readyStatus(overrides = {}) {
  return status({
    clients: [clientRow({location: "/factorio-versions/2.1.25"})],
    selected: pack({packId: 12, declaredTarget: "2.1", runtimeVersion: "2.1.25"}),
    exports: [
      {packId: 12, version: "2.1.25", state: "ready", exportedAt: at, reason: null},
      {packId: 13, version: "2.0.76", state: "ready", exportedAt: at, reason: null},
    ],
    choices: [{instanceId: 102, version: "2.1.25", packId: 13}],
    downloads: baseDownloads(),
    apps: [{name: "atlas", coverage: {state: "complete", checked: 214, requiredGaps: 0, optionalGaps: 0}}],
    ...overrides,
  });
}

test("lists default, instances, custom override reset, earlier exports, and apps", async () => {
  setClusterState({instances, modPacks});
  const client = createStatusClient();
  const onView = vi.fn();
  const shown = readyStatus({
    selected: pack({
      packId: 12,
      declaredTarget: "2.1",
      runtimeVersion: "2.1.25",
      applications: [{name: "atlas", coverage: {state: "complete", checked: 214, requiredGaps: 0, optionalGaps: 0}}],
    }),
  });
  await renderWithAntd(<Overview state={{status: shown, shown}} client={client} access={fullAccess} onView={onView}/>);

  await expect.poll(() => !!document.querySelector("tr[data-row='default']")).toBe(true);
  await expect.poll(() => !!document.querySelector("tr[data-row='Alpha']")).toBe(true);
  await expect.poll(() => !!document.querySelector("tr[data-row='Beta']")).toBe(true);
  await expect.poll(() => !!document.querySelector("[data-section='earlier']")).toBe(true);
  await expect.poll(() => document.querySelector("[data-section='apps']")?.textContent).toContain("atlas");

  await page.getByRole("button", {name: "Reset Beta to its server"}).click();
  expect(client.chooseInstance).toHaveBeenCalledWith(102);

  await page.getByRole("button", {name: "View artwork for Default"}).click();
  expect(onView).toHaveBeenCalledWith({version: "2.1.25", packId: 12});
});

test("download button starts download, progress renders while downloading, and export error stays visible", async () => {
  setClusterState({instances, modPacks});
  const client = createStatusClient({exportArtwork: vi.fn(async () => ({error: "Export busy"}))});
  const missing = readyStatus({clients: [], downloads: baseDownloads()});
  const {rerender} = await renderWithAntd(<Overview state={{status: missing, shown: missing}} client={client} access={fullAccess} onView={() => {}}/>);

  await page.getByRole("button", {name: "Download Factorio 2.1.25"}).first().click();
  expect(client.downloadClient).toHaveBeenCalledWith("2.1.25", 12);

  const downloading = readyStatus({
    clients: [],
    downloads: baseDownloads({current: statusFixtures.downloading.downloads.current}),
  });
  await rerender(<Overview state={{status: downloading, shown: downloading}} client={client} access={fullAccess} onView={() => {}}/>);
  await expect.element(page.getByRole("progressbar", {name: "Factorio 2.1.25 download"}).first()).toBeVisible();

  const installed = readyStatus();
  await rerender(<Overview state={{status: installed, shown: installed}} client={client} access={fullAccess} onView={() => {}}/>);
  await expect.element(page.getByRole("img", {name: "Factorio 2.1.25 is installed"}).first()).toBeVisible();

  await page.getByRole("button", {name: "Export artwork for Default"}).click();
  await expect.element(page.getByRole("alert")).toHaveTextContent("Export busy");
});

test("read-only viewer has disabled selectors and action buttons", async () => {
  setClusterState({instances, modPacks});
  const shown = readyStatus();
  await renderWithAntd(<Overview state={{status: shown, shown}} client={createStatusClient()} access={viewerAccess} onView={() => {}}/>);

  await expect.element(page.getByRole("combobox", {name: "Factorio version for Alpha"})).toBeDisabled();
  await expect.element(page.getByRole("button", {name: "Export artwork for Alpha"})).toBeDisabled();
});

test("renders subscription error and every agreed status fixture without crashing", async () => {
  setClusterState({instances, modPacks});
  const client = createStatusClient();
  await renderWithAntd(<Overview state={{error: "Subscription refused"}} client={client} access={fullAccess} onView={() => {}}/>);
  await expect.element(page.getByText("Couldn't load the library status")).toBeVisible();
  await expect.element(page.getByText("Subscription refused")).toBeVisible();
  await cleanup();

  for (const [name, fixture] of Object.entries(statusFixtures)) {
    const shown = fixture.ok ? fixture : undefined;
    await renderWithAntd(<Overview state={{status: fixture, shown}} client={client} access={fullAccess} onView={() => {}}/>);
    await expect.element(page.getByRole("region", {name: "Library status"}), name).toBeVisible();
    await cleanup();
  }
});

test("selector widths stay compact across representative viewports and narrow table contains overflow", async () => {
  setClusterState({instances, modPacks});
  const shown = readyStatus();
  await renderWithAntd(<Overview state={{status: shown, shown}} client={createStatusClient()} access={fullAccess} onView={() => {}}/>);

  for (const width of [1920, 1280, 390]) {
    await page.viewport(width, 900);
    await expect.poll(() => document.querySelector("tr[data-row='Alpha'] .al-version")?.getBoundingClientRect().width ?? 999).toBeLessThanOrEqual(240);
  }
  await expect.poll(() => document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  await expect.poll(() => {
    const panel = document.querySelector("[data-section='instances']");
    return panel ? panel.scrollWidth > panel.clientWidth : false;
  }).toBe(true);
  expect(getComputedStyle(document.querySelector("[data-section='instances']")).overflowX).toBe("auto");
});
