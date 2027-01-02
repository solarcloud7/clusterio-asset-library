import {act} from "react";
import {afterEach, expect, test, vi} from "vitest";
import {cleanup} from "vitest-browser-react";
import {page, userEvent} from "vitest/browser";
import {ArtworkBrowser} from "../../web/artwork-browser.jsx";
import {createEventChannel, fullAccess, makePngBytes, renderWithAntd} from "./helpers.jsx";

afterEach(async () => {
  await cleanup();
  await page.viewport(1280, 900);
});

const sourceA = {id: "src-1", kind: "mod", name: "paint", version: "1.0.0", count: 3};
const fileWide = {path: "graphics/wide.png", width: 1024, height: 512, size: 4096, sha256: "1".repeat(64)};
const fileSmall = {path: "graphics/small.png", width: 32, height: 32, size: 256, sha256: "2".repeat(64)};
const fileBad = {path: "graphics/unsupported.png", width: 0, height: 0, size: 12, sha256: "3".repeat(64)};
const cleanWork = {reads: 1, definitionRuns: 0, decodes: 0, transforms: 0};

function createBrowserClient(overrides = {}) {
  return {
    listSources: vi.fn(async () => [sourceA]),
    listArtwork: vi.fn(async (id, {search = ""}) => {
      const all = [fileWide, fileSmall, fileBad];
      const files = search ? all.filter(f => f.path.includes(search)) : all;
      return {files, total: files.length};
    }),
    getSourceOriginal: vi.fn(async (id, file) => ({
      bytes: await makePngBytes(file.width || 1, file.height || 1),
      work: cleanWork,
      browserVerified: true,
    })),
    listItems: vi.fn(async () => ({
      snapshot: "s1",
      pack: {name: "Pack", revision: "a".repeat(64)},
      offset: 0,
      total: 1,
      categories: [{name: "item", count: 1}],
      items: [{category: "item", type: "item", name: "iron-plate", available: true}],
    })),
    pictures: vi.fn((snapshot, item, callback) => {
      callback({picture: {width: 32, height: 32, png: ""}});
      return () => {};
    }),
    ...overrides,
  };
}

async function openFilesTab(client) {
  const artworkEvents = createEventChannel([["items", {value: 1, updatedAtMs: 1}], ["files", {value: 1, updatedAtMs: 1}]]);
  await renderWithAntd(<ArtworkBrowser client={client} artworkEvents={artworkEvents} access={fullAccess}/>);
  await page.getByRole("tab", {name: "Files"}).click();
}

test("shows empty state when no sources exist and recovers from source load errors", async () => {
  const emptyClient = createBrowserClient({listSources: vi.fn(async () => [])});
  await openFilesTab(emptyClient);
  await expect.element(page.getByText(/No artwork has been imported yet\./)).toBeVisible();
  await cleanup();

  const failingClient = createBrowserClient({
    listSources: vi.fn(async () => { throw new Error("Service offline"); }),
  });
  await openFilesTab(failingClient);
  await expect.element(page.getByText("Couldn't load sources")).toBeVisible();
  await expect.element(page.getByText(/Service offline/)).toBeVisible();
});

test("folder browsing reads metadata only and viewer checks evidence with collapsed details", async () => {
  const client = createBrowserClient();
  await openFilesTab(client);
  await page.getByRole("button", {name: /graphics/}).click();
  await expect.element(page.getByRole("button", {name: /wide\.png/})).toBeVisible();
  expect(client.getSourceOriginal).not.toHaveBeenCalled();

  await page.getByRole("button", {name: /wide\.png/}).click();
  await expect.element(page.getByRole("region", {name: "Evidence for the latest read"})).toBeVisible();
  await expect.poll(() => document.querySelector(".al-evidence")?.dataset.state).toBe("passed");
  expect(document.querySelector(".al-evidence details")?.open).toBe(false);
  await expect.poll(() => document.querySelector("[data-fact='path']")?.textContent).toBe("graphics/wide.png");
});

test("Fit and Actual size toggle view, small images use crisp rendering, and Fetch again revokes prior blob URL", async () => {
  const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
  const client = createBrowserClient();
  await openFilesTab(client);
  await page.getByRole("button", {name: /graphics/}).click();
  await page.getByRole("button", {name: /wide\.png/}).click();

  const img = page.getByRole("region", {name: "Image preview"}).getByRole("img");
  await expect.element(img).toBeVisible();
  await expect.poll(() => {
    const el = img.element();
    return el.complete && el.naturalWidth === 1024;
  }).toBe(true);
  const stage = () => document.querySelector(".al-stage");
  expect(getComputedStyle(img.element()).objectFit).toBe("contain");
  expect(stage().scrollWidth).toBeLessThanOrEqual(stage().clientWidth);
  expect(stage().scrollHeight).toBeLessThanOrEqual(stage().clientHeight);

  await page.getByText("Actual size", {exact: true}).click();
  await expect.poll(() => {
    const rect = img.element().getBoundingClientRect();
    return [Math.round(rect.width), Math.round(rect.height)];
  }).toEqual([1024, 512]);
  expect(stage().scrollWidth).toBeGreaterThan(stage().clientWidth);
  expect(stage().scrollHeight).toBeGreaterThan(stage().clientHeight);

  await page.getByText("Fit", {exact: true}).click();
  await page.getByRole("button", {name: /small\.png/}).click();
  await expect.poll(() => {
    const el = img.element();
    return el.complete && el.naturalWidth === 32;
  }).toBe(true);
  const smallRect = img.element().getBoundingClientRect();
  expect(smallRect.width).toBeGreaterThan(32);
  expect(smallRect.height).toBeGreaterThan(32);
  expect(getComputedStyle(img.element()).imageRendering).toBe("pixelated");
  const callsBefore = revokeSpy.mock.calls.length;
  await page.getByRole("button", {name: "Fetch again"}).click();
  await expect.element(page.getByText(/Read 2 at/)).toBeVisible();
  expect(client.getSourceOriginal).toHaveBeenCalledTimes(3);
  expect(revokeSpy.mock.calls.length).toBeGreaterThan(callsBefore);
  revokeSpy.mockRestore();
});

test("handles unexpected work, missing Web Crypto, corrupt image bytes, failed read, and repair", async () => {
  let mode = "extraWork";
  const client = createBrowserClient({
    getSourceOriginal: vi.fn(async (id, file) => {
      if (mode === "extraWork") {
        return {bytes: await makePngBytes(file.width, file.height), work: {...cleanWork, decodes: 1}, browserVerified: true};
      }
      if (mode === "noCrypto") {
        return {bytes: await makePngBytes(file.width, file.height), work: cleanWork, browserVerified: false};
      }
      if (mode === "corrupt") {
        return {bytes: new Uint8Array([1, 2, 3, 4]), work: cleanWork, browserVerified: true};
      }
      if (mode === "fail") {
        throw new Error("Object missing");
      }
      return {bytes: await makePngBytes(file.width, file.height), work: cleanWork, browserVerified: true};
    }),
  });
  await openFilesTab(client);
  await page.getByRole("button", {name: /graphics/}).click();
  await page.getByRole("button", {name: /small\.png/}).click();
  const fetchAgain = page.getByRole("button", {name: "Fetch again"});

  await expect.poll(() => document.querySelector(".al-evidence")?.dataset.state).toBe("failed");
  await expect.element(page.getByText("Decodes: 1 (expected 0).")).toBeVisible();

  mode = "noCrypto";
  await fetchAgain.click();
  await expect.poll(() => document.querySelector(".al-evidence")?.dataset.state).toBe("passed");
  expect(document.querySelector("[data-check='recheck']")?.dataset.state).toBe("untested");

  mode = "corrupt";
  await fetchAgain.click();
  await expect.element(page.getByText("The bytes arrived, but this browser couldn't decode them as an image.")).toBeVisible();
  await expect.poll(() => document.querySelector(".al-evidence")?.dataset.state).toBe("failed");

  mode = "fail";
  await fetchAgain.click();
  await expect.element(page.getByText("No image to show. The latest read failed.")).toBeVisible();
  await expect.element(page.getByText(/Object missing/)).toBeVisible();

  mode = "ok";
  await fetchAgain.click();
  await expect.poll(() => document.querySelector(".al-evidence")?.dataset.state).toBe("passed");
  await expect.element(page.getByRole("region", {name: "Image preview"}).getByRole("img")).toBeVisible();
});

test("search reports matches, no matches, unsupported PNGs, and ignores late reads", async () => {
  const slow = Promise.withResolvers();
  let slowRead;
  const client = createBrowserClient({
    getSourceOriginal: vi.fn(async (id, file) => {
      if (file.path === fileWide.path) return (slowRead = slow.promise);
      return {bytes: await makePngBytes(file.width, file.height), work: cleanWork, browserVerified: true};
    }),
  });
  await openFilesTab(client);
  const search = page.getByLabelText("Search by path");
  await userEvent.fill(search, "unsupported");
  await expect.element(page.getByText("1 match")).toBeVisible();
  await page.getByRole("button", {name: /unsupported\.png/}).click();
  await expect.element(page.getByText("This PNG is unsupported or invalid and can't be shown.")).toBeVisible();

  await userEvent.fill(search, "does-not-exist");
  await expect.element(page.getByText(/No paths contain/)).toBeVisible();

  await userEvent.clear(search);
  await page.getByRole("button", {name: /graphics/}).click();
  await page.getByRole("button", {name: /wide\.png/}).click();
  await page.getByRole("button", {name: /small\.png/}).click();
  await expect.poll(() => document.querySelector("[data-fact='path']")?.textContent).toBe("graphics/small.png");

  const lateBytes = await makePngBytes(1024, 512);
  await act(async () => {
    slow.resolve({bytes: lateBytes, work: cleanWork, browserVerified: true});
    await slowRead;
    await Promise.resolve();
  });
  expect(document.querySelector("[data-fact='path']")?.textContent).toBe("graphics/small.png");
});

test("Files view indexes multi-page folders and paginates folder and search results with Show more", async () => {
  const manyFiles = Array.from({length: 250}, (_, i) => ({
    path: "graphics/icon-" + String(i).padStart(3, "0") + ".png",
    width: 32,
    height: 32,
    size: 256,
    sha256: "a".repeat(64),
  }));
  const sourceMany = {...sourceA, count: manyFiles.length};
  const client = createBrowserClient({
    listSources: vi.fn(async () => [sourceMany]),
    listArtwork: vi.fn(async (id, {search = "", offset = 0, limit = 200}) => {
      const filtered = search ? manyFiles.filter(f => f.path.includes(search)) : manyFiles;
      return {files: filtered.slice(offset, offset + limit), total: filtered.length};
    }),
  });
  await openFilesTab(client);
  await page.getByRole("button", {name: /graphics/}).click();
  await expect.poll(() => client.listArtwork.mock.calls.some(([, arg]) => arg.search === "" && arg.offset === 0)).toBe(true);
  await expect.poll(() => client.listArtwork.mock.calls.some(([, arg]) => arg.search === "" && arg.offset === 200)).toBe(true);
  await expect.element(page.getByText("250 PNGs in this folder, 250 in this source")).toBeVisible();
  expect(document.querySelectorAll(".al-files .al-row").length).toBe(200);

  await page.getByRole("button", {name: "Show more"}).click();
  await expect.poll(() => document.querySelectorAll(".al-files .al-row").length).toBe(250);

  await userEvent.fill(page.getByLabelText("Search by path"), "icon-");
  await expect.element(page.getByText("250 matches")).toBeVisible();
  expect(document.querySelectorAll(".al-files .al-row").length).toBe(200);
  expect(client.listArtwork.mock.calls.some(([, arg]) => arg.search === "icon-" && arg.offset === 200)).toBe(false);

  await page.getByRole("button", {name: "Show more"}).click();
  await expect.poll(() => document.querySelectorAll(".al-files .al-row").length).toBe(250);
  expect(client.listArtwork).toHaveBeenCalledWith(sourceMany.id, expect.objectContaining({search: "icon-", offset: 200}));
});

test("narrow viewport and tab switching keep state usable", async () => {
  await page.viewport(390, 844);
  const client = createBrowserClient();
  await openFilesTab(client);
  await page.getByRole("button", {name: /graphics/}).click();
  await page.getByRole("button", {name: /small\.png/}).click();
  await expect.element(page.getByRole("region", {name: "Evidence for the latest read"})).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

  await page.getByRole("tab", {name: "Items"}).click();
  await expect.element(page.getByText("1 in Pack")).toBeVisible();
  await page.getByRole("tab", {name: "Files"}).click();
  await expect.poll(() => document.querySelector("[data-fact='path']")?.textContent).toBe("graphics/small.png");
});
