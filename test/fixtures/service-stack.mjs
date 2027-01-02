import {execFileSync} from "node:child_process";
import {chmodSync} from "node:fs";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {listen, openService} from "../../packages/service/src/index.js";
import {archive, installation} from "./installation.mjs";
import {scenario} from "./lifecycle.mjs";

const windows = process.platform === "win32";
const schemaUrl = new URL("../../contracts/asset-service.v1.json", import.meta.url);

// Setup-only helper: opens a service, HTTP listener, and optional client with teardown via t.after.
export async function openStack(t, {
  baseFixture = scenario,
  run,
  prepare,
  serviceOptions = {},
  tokens = {readToken: "read"},
  clientToken = tokens.readToken,
  clientOptions = {},
  start = listen,
  connect = AssetLibrary.connectService,
  importInstallation = true,
  importMod = true,
  selectName = "default",
} = {}) {
  const f = await baseFixture(t);
  await prepare?.(f);
  const resolvedOptions = {
    ...(f.options ?? {directory: join(f.dir, "store")}),
    ...(run ? {run} : {}),
    ...serviceOptions,
  };
  let service = await openService(resolvedOptions);
  let http = await start(service, tokens);
  const sessions = [];
  const openClient = (token = clientToken, options = clientOptions) => {
    const session = connect({url: http.url, token, ...options});
    sessions.push(session);
    return session;
  };
  const closeActive = async () => {
    for (const session of sessions.splice(0)) await session.close();
    await http.close();
    await service.close();
  };
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await closeActive();
  };
  t.after(close);
  if (importInstallation) {
    await service.importInstallation(f.registration ?? {directory: f.client, executable: f.executable, game: f.game});
  }
  if (importMod && f.paint && f.bytes) {
    await service.importMod(f.paint, [f.bytes]);
  }
  if (selectName && f.spec) {
    await service.select(selectName, f.spec);
  }
  let client = clientToken ? openClient() : undefined;
  const snapshot = client && selectName && f.spec ? await client.principal().snapshot() : undefined;
  return {
    ...f,
    get service() { return service; },
    get http() { return http; },
    get client() { return client; },
    snapshot,
    openClient,
    close,
    async restart({keepPort = false} = {}) {
      const port = Number(new URL(http.url).port);
      await closeActive();
      service = await openService(resolvedOptions);
      http = await start(service, {...tokens, ...(keepPort ? {port} : {})});
      client = clientToken ? openClient() : undefined;
      return {service, http, client};
    },
  };
}

export async function openInstallStack(t, options = {}) {
  return openStack(t, {baseFixture: installation, importMod: false, selectName: null, ...options});
}

export async function loadServiceSchema() {
  return JSON.parse(await readFile(schemaUrl, "utf8"));
}

export function packMod(files, info, folder = info.name + "_" + info.version, red = 11) {
  return archive(red, files, info, folder);
}

// Forbid adding anything to an empty folder, the way each system does it. It can still be deleted.
export function lockFolder(folder) {
  const icacls = (...args) => execFileSync(join(process.env.SystemRoot, "System32", "icacls.exe"), [folder, ...args], {stdio: "ignore"});
  if (windows) icacls("/deny", "*S-1-1-0:(WD,AD)");
  else chmodSync(folder, 0o555);
  return () => windows ? icacls("/remove:d", "*S-1-1-0") : chmodSync(folder, 0o755);
}

export function waitForCatalog(provider, id = 1, parentSignal, timeoutMs = 5000) {
  if (provider.catalog(id)) return Promise.resolve();
  const signal = parentSignal ? AbortSignal.any([parentSignal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  return new Promise((resolve, reject) => {
    const finish = (fn, value) => {
      off();
      signal.removeEventListener("abort", onAbort);
      fn(value);
    };
    const onAbort = () => finish(reject, new Error(`Timed out waiting for catalog ${id}: ${JSON.stringify(provider.status(id))}`));
    const off = provider.onCatalogChanged(() => {
      if (provider.catalog(id)) finish(resolve);
    });
    signal.addEventListener("abort", onAbort, {once: true});
    if (provider.catalog(id)) finish(resolve);
  });
}
