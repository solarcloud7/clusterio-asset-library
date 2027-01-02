import {act} from "react";
import {afterEach, expect, test, vi} from "vitest";
import {cleanup} from "vitest-browser-react";
import {page, userEvent} from "vitest/browser";
import {Items} from "../../web/items.jsx";
import {makePngBase64, renderWithAntd} from "./helpers.jsx";

afterEach(async () => {
  await cleanup();
  await page.viewport(1280, 900);
});

const packA = {name: "Space Age", revision: "a".repeat(64)};
const packB = {name: "Bob's Pack", revision: "b".repeat(64)};
const sampleItems = [
  {category: "item", type: "item", name: "iron-plate", available: true},
  {category: "item", type: "item", name: "copper-plate", available: true},
  {category: "fluid", type: "fluid", name: "crude-oil", available: false},
];

function createItemsClient(overrides = {}) {
  return {
    listItems: vi.fn(async ({search = "", category = ""}) => {
      const needle = search.toLowerCase().replace(/[\s_-]+/g, "");
      const filtered = sampleItems.filter(item =>
        (!category || item.category === category)
        && (!needle || item.name.toLowerCase().replace(/[\s_-]+/g, "").includes(needle)));
      return {
        snapshot: "snap-1",
        pack: packA,
        offset: 0,
        total: filtered.length,
        categories: [{name: "item", count: 2}, {name: "fluid", count: 1}],
        items: filtered,
      };
    }),
    pictures: vi.fn((snapshot, item, callback) => {
      let active = true;
      makePngBase64(32, 32, [90, 170, 240, 255]).then(png => {
        if (active) callback({picture: {width: 32, height: 32, png}});
      });
      return () => { active = false; };
    }),
    ...overrides,
  };
}

test("renders grid, shows missing picture label, and narrows by search and category", async () => {
  const client = createItemsClient();
  const onFirst = vi.fn();
  await renderWithAntd(<Items client={client} turn="true/1" onFirst={onFirst}/>);

  await expect.element(page.getByText("3 in Space Age")).toBeVisible();
  await expect.element(page.getByText("No picture")).toBeVisible();
  await expect.element(page.getByRole("button", {name: /iron-plate/})).toBeVisible();
  expect(onFirst).toHaveBeenCalledWith(undefined);

  const search = page.getByLabelText("Search by name");
  await userEvent.fill(search, "iron plate");
  await expect.element(page.getByText("1 match in Space Age")).toBeVisible();
  await expect.element(page.getByRole("button", {name: /copper-plate/})).not.toBeInTheDocument();

  await userEvent.clear(search);
  await expect.element(page.getByText("3 in Space Age")).toBeVisible();
  await page.getByText("All", {exact: true}).click();
  await page.getByText("Fluids (1)", {exact: true}).click();
  await expect.element(page.getByText("Fluids: 1 in Space Age")).toBeVisible();
  await expect.element(page.getByRole("button", {name: /crude-oil/})).toBeVisible();
});

test("late search reply cannot overwrite the newer search result", async () => {
  const slow = Promise.withResolvers();
  const client = createItemsClient({
    listItems: vi.fn(({search = ""}) => {
      if (search === "old") return slow.promise;
      if (search === "new") {
        return Promise.resolve({
          snapshot: "snap-1",
          pack: packA,
          offset: 0,
          total: 1,
          categories: [{name: "item", count: 1}],
          items: [sampleItems[0]],
        });
      }
      return Promise.resolve({
        snapshot: "snap-1",
        pack: packA,
        offset: 0,
        total: sampleItems.length,
        categories: [{name: "item", count: 2}, {name: "fluid", count: 1}],
        items: sampleItems,
      });
    }),
  });
  await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.element(page.getByText("3 in Space Age")).toBeVisible();

  const search = page.getByLabelText("Search by name");
  await userEvent.fill(search, "old");
  await expect.poll(() => client.listItems.mock.calls.some(([arg]) => arg.search === "old")).toBe(true);
  await userEvent.fill(search, "new");
  await expect.element(page.getByText("1 match in Space Age")).toBeVisible();

  const callsBeforeLateReply = client.listItems.mock.calls.length;
  await act(async () => {
    slow.resolve({
      snapshot: "snap-1",
      pack: packA,
      offset: 0,
      total: 1,
      categories: [{name: "item", count: 1}],
      items: [sampleItems[1]],
    });
    await slow.promise;
  });
  await expect.element(page.getByRole("button", {name: /iron-plate/})).toBeVisible();
  await expect.element(page.getByRole("button", {name: /copper-plate/})).not.toBeInTheDocument();
  expect(client.listItems).toHaveBeenCalledTimes(callsBeforeLateReply);
});

test("keyboard Enter opens item modal and Escape closes it returning focus to the tile", async () => {
  const client = createItemsClient();
  await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  const tile = page.getByRole("button", {name: /iron-plate/});
  await expect.element(tile).toBeVisible();

  tile.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.element(page.getByRole("img", {name: "iron-plate icon"})).toBeVisible();
  await expect.poll(() => document.querySelector("[data-fact='icon-size']")?.textContent).toBe("32 × 32 px");
  await expect.poll(() => page.getByRole("dialog").element().contains(document.activeElement)).toBe(true);

  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.poll(() => document.activeElement).toBe(tile.element());
});

test("background reload while modal is open keeps ItemDetails mounted and focus intact (PR #79)", async () => {
  const reload = Promise.withResolvers();
  let calls = 0;
  const client = createItemsClient({
    listItems: vi.fn(({snapshot}) => {
      calls++;
      if (calls === 1) {
        return Promise.resolve({
          snapshot: "snap-1",
          pack: packA,
          offset: 0,
          total: sampleItems.length,
          categories: [{name: "item", count: 2}, {name: "fluid", count: 1}],
          items: sampleItems,
        });
      }
      if (snapshot === "snap-1") {
        return Promise.reject(Object.assign(new Error("Pack changed"), {state: "changed"}));
      }
      return reload.promise;
    }),
  });
  const {rerender} = await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.element(page.getByText("3 in Space Age")).toBeVisible();

  const tile = page.getByRole("button", {name: /iron-plate/});
  tile.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.poll(() => document.querySelector("[data-fact='pack']")?.textContent).toBe("Space Age");

  // Trigger background reload with same revision while modal stays open.
  await rerender(<Items client={client} turn="true/2" onFirst={() => {}}/>);
  await expect.poll(() => calls >= 3).toBe(true);
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.poll(() => document.querySelector("[data-fact='pack']")?.textContent).toBe("Space Age");

  reload.resolve({
    snapshot: "snap-2",
    pack: packA,
    offset: 0,
    total: sampleItems.length,
    categories: [{name: "item", count: 2}, {name: "fluid", count: 1}],
    items: sampleItems,
  });
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.poll(() => document.querySelector("[data-fact='revision']")?.textContent).toBe(packA.revision);
  await expect.poll(() => page.getByRole("dialog").element().contains(document.activeElement)).toBe(true);

  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.poll(() => document.activeElement).toBe(tile.element());
});

test("displays pack-changed banner when pack revision changes", async () => {
  let currentPack = packA;
  const client = createItemsClient({
    listItems: vi.fn(async ({snapshot}) => {
      if (snapshot && currentPack === packB) {
        throw Object.assign(new Error("Changed"), {state: "changed"});
      }
      return {
        snapshot: currentPack === packA ? "snap-a" : "snap-b",
        pack: currentPack,
        offset: 0,
        total: sampleItems.length,
        categories: [{name: "item", count: 2}, {name: "fluid", count: 1}],
        items: sampleItems,
      };
    }),
  });
  const {rerender} = await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.element(page.getByText("3 in Space Age")).toBeVisible();

  currentPack = packB;
  await rerender(<Items client={client} turn="true/2" onFirst={() => {}}/>);
  await expect.element(page.getByText("The pack changed, so its items were loaded again.")).toBeVisible();
  await expect.element(page.getByText("3 in Bob's Pack")).toBeVisible();
  await expect.poll(() => client.pictures.mock.calls.some(([snap]) => snap === "snap-b")).toBe(true);
});

test("renders problem states and supports retry after transient failure", async () => {
  for (const [state, message, expected] of [
    ["no_pack", "No default mod pack.", /No default mod pack\./],
    ["resolving", "Preparing artwork…", /Preparing artwork…/],
    ["unconfigured", "Library is not configured.", /Library is not configured\./],
    [undefined, "Permission denied", /You don't have permission to see these items/],
  ]) {
    const client = createItemsClient({
      listItems: vi.fn(async () => { throw Object.assign(new Error(message), state ? {state} : {}); }),
    });
    await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
    await expect.element(page.getByText(expected)).toBeVisible();
    await cleanup();
  }

  let fail = true;
  const client = createItemsClient({
    listItems: vi.fn(async () => {
      if (fail) throw new Error("Service unreachable");
      return {snapshot: "snap-1", pack: packA, offset: 0, total: 1, categories: [{name: "item", count: 1}], items: [sampleItems[0]]};
    }),
  });
  await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.element(page.getByText("Couldn't load items")).toBeVisible();
  fail = false;
  await page.getByRole("button", {name: "Try again"}).click();
  await expect.element(page.getByText("1 in Space Age")).toBeVisible();
});

test("failed item pictures recover on Try again without unmounting tiles", async () => {
  let failPictures = true;
  const client = createItemsClient({
    pictures: vi.fn((snapshot, item, callback) => {
      let active = true;
      if (failPictures) {
        queueMicrotask(() => { if (active) callback({error: new Error("Service unreachable")}); });
      } else {
        makePngBase64(32, 32, [90, 170, 240, 255]).then(png => {
          if (active) callback({picture: {width: 32, height: 32, png}});
        });
      }
      return () => { active = false; };
    }),
  });
  await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.element(page.getByText("Some pictures couldn't be loaded")).toBeVisible();
  await expect.element(page.getByText("Couldn't load").first()).toBeVisible();
  const ironTile = page.getByRole("button", {name: /iron-plate/}).element();

  failPictures = false;
  await page.getByRole("button", {name: "Try again"}).click();
  await expect.element(page.getByText("Some pictures couldn't be loaded")).not.toBeInTheDocument();
  await expect.element(page.getByText("Couldn't load")).not.toBeInTheDocument();
  await expect.poll(() => !!ironTile.querySelector("img")).toBe(true);
  expect(page.getByRole("button", {name: /iron-plate/}).element()).toBe(ironTile);
});

test("same-revision repair restores missing artwork when a fresh list reply arrives", async () => {
  let repaired = false;
  let calls = 0;
  const client = createItemsClient({
    listItems: vi.fn(async ({snapshot}) => {
      calls++;
      if (repaired && snapshot === "snap-1") {
        throw Object.assign(new Error("Pack changed"), {state: "changed"});
      }
      const items = sampleItems.map(item =>
        item.name === "crude-oil" ? {...item, available: repaired} : item);
      return {
        snapshot: repaired ? "snap-2" : "snap-1",
        pack: packA,
        offset: 0,
        total: items.length,
        categories: [{name: "item", count: 2}, {name: "fluid", count: 1}],
        items,
      };
    }),
  });
  const {rerender} = await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.element(page.getByText("No picture")).toBeVisible();
  const crudeTile = page.getByRole("button", {name: /crude-oil/}).element();

  repaired = true;
  await rerender(<Items client={client} turn="true/2" onFirst={() => {}}/>);
  await expect.poll(() => calls >= 3).toBe(true);
  await expect.element(page.getByText("No picture")).not.toBeInTheDocument();
  await expect.poll(() => !!crudeTile.querySelector("img")).toBe(true);
  expect(page.getByRole("button", {name: /crude-oil/}).element()).toBe(crudeTile);
});

test("revoking permission clears loaded items and removes old tiles", async () => {
  let denied = false;
  const client = createItemsClient({
    listItems: vi.fn(async () => {
      if (denied) throw new Error("Permission denied");
      return {
        snapshot: "snap-1",
        pack: packA,
        offset: 0,
        total: sampleItems.length,
        categories: [{name: "item", count: 2}, {name: "fluid", count: 1}],
        items: sampleItems,
      };
    }),
  });
  const {rerender} = await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.element(page.getByText("3 in Space Age")).toBeVisible();
  await expect.element(page.getByRole("button", {name: /iron-plate/})).toBeVisible();

  denied = true;
  await rerender(<Items client={client} turn="false/2" onFirst={() => {}}/>);
  await expect.element(page.getByText("You don't have permission to see these items")).toBeVisible();
  await expect.element(page.getByRole("button", {name: /iron-plate/})).not.toBeInTheDocument();
  expect(document.querySelectorAll(".al-tile").length).toBe(0);
});

test("Show more appends pages with offset and snapshot while preserving loaded pictures and not retrying failed ones", async () => {
  const manyItems = Array.from({length: 150}, (_, i) => ({
    category: "item",
    type: "item",
    name: "item-" + String(i).padStart(3, "0"),
    available: true,
  }));
  const pictureCalls = new Map();
  const pngPromise = makePngBase64(32, 32, [90, 170, 240, 255]);
  const client = createItemsClient({
    listItems: vi.fn(async ({offset = 0, limit = 120}) => ({
      snapshot: "snap-pages",
      pack: packA,
      offset,
      total: manyItems.length,
      categories: [{name: "item", count: manyItems.length}],
      items: manyItems.slice(offset, offset + limit),
    })),
    pictures: vi.fn((snapshot, item, callback) => {
      let active = true;
      pictureCalls.set(item.name, (pictureCalls.get(item.name) ?? 0) + 1);
      if (item.name === "item-000") {
        queueMicrotask(() => { if (active) callback({error: new Error("Disk busy")}); });
      } else {
        pngPromise.then(png => {
          if (active) callback({picture: {width: 32, height: 32, png}});
        });
      }
      return () => { active = false; };
    }),
  });
  await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.element(page.getByText("150 in Space Age")).toBeVisible();
  await expect.element(page.getByText("Some pictures couldn't be loaded")).toBeVisible();
  await expect.poll(() => document.querySelectorAll(".al-tile").length).toBe(120);
  const item001Tile = page.getByRole("button", {name: /item-001/}).element();
  await expect.poll(() => !!item001Tile.querySelector("img")).toBe(true);
  const item000Calls = pictureCalls.get("item-000");
  const item001Calls = pictureCalls.get("item-001");

  await page.getByRole("button", {name: "Show more"}).click();
  await expect.poll(() => document.querySelectorAll(".al-tile").length).toBe(150);
  expect(client.listItems).toHaveBeenCalledWith(expect.objectContaining({offset: 120, snapshot: "snap-pages"}));
  expect(item001Tile.querySelector("img")).toBeTruthy();
  expect(pictureCalls.get("item-001")).toBe(item001Calls);
  expect(pictureCalls.get("item-000")).toBe(item000Calls);
});

test("off-screen item pictures wait until scrolled into view", async () => {
  await page.viewport(1280, 600);
  const manyItems = Array.from({length: 120}, (_, i) => ({
    category: "item",
    type: "item",
    name: "item-" + String(i).padStart(3, "0"),
    available: true,
  }));
  const requested = new Set();
  const pngPromise = makePngBase64(32, 32, [90, 170, 240, 255]);
  const client = createItemsClient({
    listItems: vi.fn(async () => ({
      snapshot: "snap-lazy",
      pack: packA,
      offset: 0,
      total: manyItems.length,
      categories: [{name: "item", count: manyItems.length}],
      items: manyItems,
    })),
    pictures: vi.fn((snapshot, item, callback) => {
      let active = true;
      requested.add(item.name);
      pngPromise.then(png => {
        if (active) callback({picture: {width: 32, height: 32, png}});
      });
      return () => { active = false; };
    }),
  });
  await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.element(page.getByText("120 in Space Age")).toBeVisible();
  await expect.poll(() => requested.has("item-000")).toBe(true);
  expect(requested.has("item-119")).toBe(false);

  document.querySelector(".al-grid li:last-child button").scrollIntoView();
  await expect.poll(() => requested.has("item-119")).toBe(true);
  await expect.poll(() => !!document.querySelector(".al-grid li:last-child img")).toBe(true);
});

test("opening an item from a replaced pack reloads the list when fresh picture reports changed", async () => {
  let calls = 0;
  const pngPromise = makePngBase64(32, 32, [90, 170, 240, 255]);
  const client = createItemsClient({
    listItems: vi.fn(async () => {
      calls++;
      const current = calls === 1 ? packA : packB;
      return {
        snapshot: calls === 1 ? "snap-a" : "snap-b",
        pack: current,
        offset: 0,
        total: sampleItems.length,
        categories: [{name: "item", count: 2}, {name: "fluid", count: 1}],
        items: sampleItems,
      };
    }),
    pictures: vi.fn((snapshot, item, callback, options) => {
      let active = true;
      if (options?.fresh && snapshot === "snap-a") {
        queueMicrotask(() => {
          if (active) callback({error: Object.assign(new Error("Pack changed"), {state: "changed"})});
        });
      } else {
        pngPromise.then(png => {
          if (active) callback({picture: {width: 32, height: 32, png}});
        });
      }
      return () => { active = false; };
    }),
  });
  await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.element(page.getByText("3 in Space Age")).toBeVisible();
  await page.getByRole("button", {name: /iron-plate/}).click();
  await expect.element(page.getByText("The pack changed, so its items were loaded again.")).toBeVisible();
  await expect.element(page.getByText("3 in Bob's Pack")).toBeVisible();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

test("background reload while modal is open past page 1 keeps shown pages, tile, and focus intact", async () => {
  const manyItems = Array.from({length: 150}, (_, i) => ({
    category: "item",
    type: "item",
    name: "item-" + String(i).padStart(3, "0"),
    available: true,
  }));
  const pngPromise = makePngBase64(32, 32, [90, 170, 240, 255]);
  let phase = "initial";
  let calls = 0;
  const client = createItemsClient({
    listItems: vi.fn(async ({offset = 0, limit = 120, snapshot}) => {
      calls++;
      if (phase === "reloading" && snapshot === "snap-1") {
        throw Object.assign(new Error("Pack changed"), {state: "changed"});
      }
      return {
        snapshot: phase === "reloading" ? "snap-2" : "snap-1",
        pack: packA,
        offset,
        total: manyItems.length,
        categories: [{name: "item", count: manyItems.length}],
        items: manyItems.slice(offset, offset + limit),
      };
    }),
    pictures: vi.fn((snapshot, item, callback) => {
      let active = true;
      pngPromise.then(png => {
        if (active) callback({picture: {width: 32, height: 32, png}});
      });
      return () => { active = false; };
    }),
  });
  const {rerender} = await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.poll(() => document.querySelectorAll(".al-tile").length).toBe(120);
  await page.getByRole("button", {name: "Show more"}).click();
  await expect.poll(() => document.querySelectorAll(".al-tile").length).toBe(150);

  const tile125 = page.getByRole("button", {name: /item-125/}).element();
  tile125.scrollIntoView();
  tile125.focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.poll(() => page.getByRole("dialog").element().contains(document.activeElement)).toBe(true);

  phase = "reloading";
  await rerender(<Items client={client} turn="true/2" onFirst={() => {}}/>);
  await expect.poll(() => calls >= 5).toBe(true);
  await expect.poll(() => document.querySelectorAll(".al-tile").length).toBe(150);
  expect(page.getByRole("button", {name: /item-125/}).element()).toBe(tile125);
  await expect.element(page.getByRole("dialog")).toBeVisible();

  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.poll(() => document.activeElement).toBe(tile125);
});

test("changing pack revision past page 1 keeps shown items without a stale Show more button", async () => {
  const manyItems = Array.from({length: 150}, (_, i) => ({
    category: "item",
    type: "item",
    name: "item-" + String(i).padStart(3, "0"),
    available: true,
  }));
  const pngPromise = makePngBase64(32, 32, [90, 170, 240, 255]);
  let currentPack = packA;
  const client = createItemsClient({
    listItems: vi.fn(async ({offset = 0, limit = 120, snapshot}) => {
      if (currentPack === packB && snapshot === "snap-a") {
        throw Object.assign(new Error("Pack changed"), {state: "changed"});
      }
      return {
        snapshot: currentPack === packA ? "snap-a" : "snap-b",
        pack: currentPack,
        offset,
        total: manyItems.length,
        categories: [{name: "item", count: manyItems.length}],
        items: manyItems.slice(offset, offset + limit),
      };
    }),
    pictures: vi.fn((snapshot, item, callback) => {
      let active = true;
      pngPromise.then(png => {
        if (active) callback({picture: {width: 32, height: 32, png}});
      });
      return () => { active = false; };
    }),
  });
  const {rerender} = await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.poll(() => document.querySelectorAll(".al-tile").length).toBe(120);
  await page.getByRole("button", {name: "Show more"}).click();
  await expect.poll(() => document.querySelectorAll(".al-tile").length).toBe(150);
  await expect.element(page.getByRole("button", {name: "Show more"})).not.toBeInTheDocument();

  currentPack = packB;
  await rerender(<Items client={client} turn="true/2" onFirst={() => {}}/>);
  await expect.element(page.getByText("The pack changed, so its items were loaded again.")).toBeVisible();
  await expect.element(page.getByText("150 in Bob's Pack")).toBeVisible();
  expect(document.querySelectorAll(".al-tile").length).toBe(150);
  await expect.element(page.getByRole("button", {name: "Show more"})).not.toBeInTheDocument();
});

test("narrow viewport keeps item search and modal usable without overflow", async () => {
  await page.viewport(390, 844);
  const client = createItemsClient();
  await renderWithAntd(<Items client={client} turn="true/1" onFirst={() => {}}/>);
  await expect.element(page.getByLabelText("Search by name")).toBeVisible();
  await page.getByRole("button", {name: /iron-plate/}).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
});
