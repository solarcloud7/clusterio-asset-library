import {afterEach, expect, test, vi} from "vitest";
import {cleanup} from "vitest-browser-react";
import {page, userEvent} from "vitest/browser";
import {Connections} from "../../web/connections.jsx";
import {fullAccess, renderWithAntd, viewerAccess} from "./helpers.jsx";

afterEach(async () => { await cleanup(); });

const at = "2026-12-22T19:44:14.440Z";
const volume = {path: "/factorio-versions", kind: "volume", name: "factorio-versions", freeBytes: 80_000_000_000};
const baseDownloads = (overrides = {}) => ({
  blocked: null,
  problem: null,
  account: false,
  username: null,
  accountTestedAt: null,
  accountError: null,
  accountRefused: false,
  accountChecking: false,
  movable: true,
  storage: volume,
  current: null,
  ...overrides,
});

function createClient(overrides = {}) {
  return {
    checkAccount: vi.fn(async () => ({})),
    saveAccount: vi.fn(async () => ({})),
    moveFolder: vi.fn(async () => ({})),
    ...overrides,
  };
}

test("tests an account before saving it, rejects invalid accounts, and never leaves the token in the DOM", async () => {
  const client = createClient({
    checkAccount: vi.fn()
      .mockResolvedValueOnce({error: "Account rejected"})
      .mockResolvedValueOnce({}),
  });
  await renderWithAntd(<Connections downloads={baseDownloads()} client={client} access={fullAccess}/>);

  await page.getByRole("button", {name: "Add account"}).click();
  await userEvent.fill(page.getByLabelText("Factorio username"), "engineer");
  await userEvent.fill(page.getByLabelText("Factorio token"), "super-secret-token");
  await page.getByRole("button", {name: "Test and save"}).click();

  await expect.element(page.getByRole("alert")).toHaveTextContent("Account rejected");
  expect(client.saveAccount).not.toHaveBeenCalled();

  await page.getByRole("button", {name: "Test and save"}).click();
  expect(client.saveAccount).toHaveBeenCalledWith({username: "engineer", token: "super-secret-token"});
  await expect.element(page.getByLabelText("Factorio token")).not.toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain("super-secret-token");
});

test("supports retrying a saved account error via Test again", async () => {
  const client = createClient();
  const downloads = baseDownloads({account: true, username: "engineer", accountError: "Rate limited", accountTestedAt: at});
  await renderWithAntd(<Connections downloads={downloads} client={client} access={fullAccess}/>);

  await expect.element(page.getByText("Rate limited")).toBeVisible();
  await page.getByRole("button", {name: "Test again"}).click();
  expect(client.checkAccount).toHaveBeenCalledWith(undefined);
});

test("read-only viewers see no account or folder mutation controls", async () => {
  const client = createClient();
  const downloads = baseDownloads({account: true, username: "engineer", accountError: "Rate limited"});
  await renderWithAntd(<Connections downloads={downloads} client={client} access={viewerAccess}/>);

  for (const name of ["Add account", "Change", "Test again", "Change folder"]) {
    await expect.element(page.getByRole("button", {name})).not.toBeInTheDocument();
  }
});

test("storage recommends a Docker volume for ephemeral or read-only paths and validates folder changes", async () => {
  const client = createClient({
    moveFolder: vi.fn()
      .mockResolvedValueOnce({error: "Folder is read-only"})
      .mockResolvedValueOnce({}),
  });
  for (const storage of [
    {path: "/app/versions", kind: "container", name: null, freeBytes: 5_000_000_000},
    {path: "/mnt/tmp", kind: "unnamed", name: null, freeBytes: 5_000_000_000},
  ]) {
    await renderWithAntd(<Connections downloads={baseDownloads({storage})} client={client} access={fullAccess}/>);
    await expect.element(page.getByText("Lost when the container is replaced")).toBeVisible();
    await expect.element(page.getByText("Use a Docker volume")).toBeVisible();
    await cleanup();
  }

  await renderWithAntd(
    <Connections downloads={baseDownloads({problem: "read_only", blocked: "Cannot write to folder."})} client={client} access={fullAccess}/>,
  );
  await expect.element(page.getByText("Cannot write to folder.")).toBeVisible();
  await expect.element(page.getByText("Use a Docker volume")).toBeVisible();

  await page.getByRole("button", {name: "Change"}).click();
  const input = page.getByLabelText("Folder for Factorio versions");
  await userEvent.fill(input, "/new/versions");
  await page.getByRole("button", {name: "Save"}).click();
  await expect.element(page.getByRole("alert")).toHaveTextContent("Folder is read-only");

  await userEvent.fill(input, "/writable/versions");
  await page.getByRole("button", {name: "Save"}).click();
  expect(client.moveFolder).toHaveBeenLastCalledWith("/writable/versions");
});
