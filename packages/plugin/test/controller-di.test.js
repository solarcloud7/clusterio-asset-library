import assert from "node:assert/strict";
import {EventEmitter, once} from "node:events";
import {test} from "node:test";
import {AsyncHook, SubscriptionController} from "@clusterio/lib";
import {LibraryCommand, plugin} from "../index.js";
import setupController from "../controller/index.js";
import {describePack} from "../controller/pack.js";
import {waitForCatalog} from "../../../test/fixtures/service-stack.mjs";
import {makePack, recorder} from "./artwork-fixture.mjs";

const revA = "a".repeat(64);
const revB = "b".repeat(64);
const game = "2.1.25";

// Setup-only in-memory connectService double (zero HTTP server, zero temp dir, zero assertions).
function fakeService({pointerImpl} = {}) {
  const listeners = new Set();
  const events = new EventEmitter();
  const calls = {connect: [], pointer: 0, select: 0, retry: 0, status: 0, close: 0};
  const connectService = options => {
    calls.connect.push(options);
    return {
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async pointer(name) {
        const index = ++calls.pointer;
        try {
          return await pointerImpl(name, index);
        } finally {
          events.emit(`pointer:${index}`);
        }
      },
      async select(name) {
        calls.select++;
        return pointerImpl(name, calls.pointer);
      },
      async retry(name) {
        calls.retry++;
        return pointerImpl(name, calls.pointer);
      },
      async remove() { return {}; },
      async list() { return []; },
      async dashboard() { return {}; },
      async listSources() { return []; },
      async openRevision() { throw new Error("Unexpected openRevision"); },
      forPack(name) {
        return {
          async status() {
            const index = ++calls.status;
            try {
              return await pointerImpl(name, calls.pointer);
            } finally {
              events.emit(`status:${index}`);
            }
          },
        };
      },
      async close() {
        calls.close++;
        listeners.clear();
      },
    };
  };
  return {
    connectService,
    calls,
    events,
    emitChange(event = {parts: ["selections"], selections: ["clusterio.default"]}) {
      for (const listener of [...listeners]) listener(event);
    },
  };
}

async function setupDI(t, {connectService, url = "http://127.0.0.1:1234", token = "controller", pollMs = 3_600_000}) {
  const hooks = Object.fromEntries(["controllerConfigFieldChanged", "modPacksUpdated", "modsUpdated", "shutdown"]
    .map(key => [key, new AsyncHook()]));
  const pack = makePack(1, game);
  const fields = {"controller.default_mod_pack_id": 1, "asset_library.service_url": url};
  const handlers = new Map();
  const controller = {
    config: {get: key => fields[key]},
    hooks,
    modPacks: new Map([[1, pack]]),
    instances: new Map(),
    subscriptions: new SubscriptionController(),
    modStore: {getMod: () => undefined},
    handle(type, fn) { handlers.set(type, fn); },
    sendTo() { throw new Error("Unexpected host access"); },
  };
  const {log, warnings, logger: baseLogger} = recorder();
  const logEvents = new EventEmitter();
  const logger = {
    ...baseLogger,
    warn(text, ...rest) {
      baseLogger.warn(text, ...rest);
      logEvents.emit("warn", text);
    },
  };
  const provider = await setupController({controller, plugin, logger}, {token, pollMs, retryMs: 3_600_000, connectService});
  t.after(() => hooks.shutdown.invoke());
  return {provider, hooks, command: handlers.get(LibraryCommand), log, warnings, logEvents};
}

function validPointer(spec, {name = "clusterio.default", generation = "g1", revision = revA} = {}) {
  return {
    name,
    packId: 1,
    generation,
    revision,
    phase: "resolved",
    iconLimits: true,
    requirementsKey: "k1",
    missing: [],
    gaps: [],
    definitionIdentity: {game: spec.game, settingsSha256: spec.settingsSha256, mods: spec.mods},
  };
}

test("outage retains verified publication while non-outage rejection withdraws it", async t => {
  let mode = "ok";
  const spec = describePack(makePack(1, game));
  const fake = fakeService({
    pointerImpl: async name => {
      if (mode === "outage") throw Object.assign(new Error("Offline"), {code: "UNREACHABLE", cause: {code: "ECONNREFUSED"}});
      if (mode === "reject") throw Object.assign(new Error("Denied"), {status: 403, code: "FORBIDDEN"});
      return validPointer(spec, {name});
    },
  });
  const {provider, logEvents} = await setupDI(t, {connectService: fake.connectService});
  await waitForCatalog(provider, 1, t.signal);
  assert.equal(provider.catalog(1)?.revision, revA);

  const signal = AbortSignal.any([t.signal, AbortSignal.timeout(5000)]);
  mode = "outage";
  const outageLogged = once(logEvents, "warn", {signal});
  fake.emitChange();
  await outageLogged;
  assert.equal(provider.catalog(1)?.revision, revA);
  assert.equal(provider.status(1).available, true);
  assert.equal(provider.status(1).state, "waiting");

  const catalogEvents = new EventEmitter();
  const off = provider.onCatalogChanged(() => { if (!provider.catalog(1)) catalogEvents.emit("withdrawn"); });
  t.after(off);
  mode = "reject";
  const withdrawn = once(catalogEvents, "withdrawn", {signal});
  fake.emitChange();
  await withdrawn;
  assert.equal(provider.catalog(1), undefined);
  assert.equal(provider.status(1).state, "failed");
});

test("synchronous rebuild inside onCatalogChanged while busy clears triggers a follow-up sync", async t => {
  let revision = revA;
  const spec = describePack(makePack(1, game));
  const fake = fakeService({
    pointerImpl: async name => validPointer(spec, {name, revision, generation: revision === revA ? "g1" : "g2"}),
  });
  const {provider, command} = await setupDI(t, {connectService: fake.connectService});
  await waitForCatalog(provider, 1, t.signal);

  let triggered = false;
  const off = provider.onCatalogChanged(() => {
    if (triggered || provider.catalog(1)?.revision !== revB) return;
    triggered = true;
    void command(new LibraryCommand("rebuild", 1), {id: 1});
  });
  t.after(off);

  const before = fake.calls.pointer;
  const signal = AbortSignal.any([t.signal, AbortSignal.timeout(5000)]);
  const followUp = once(fake.events, `pointer:${before + 2}`, {signal});
  revision = revB;
  void command(new LibraryCommand("rebuild", 1), {id: 1});
  await followUp;
  assert.ok(triggered);
});

test("connectService throwing synchronously sets failed state and logs warning", async t => {
  const {provider, warnings} = await setupDI(t, {
    connectService: () => { throw new Error("Bad config"); },
  });
  assert.equal(provider.status(1).state, "failed");
  assert.equal(provider.catalog(1), undefined);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /The address or token of the Asset Library is invalid\./);
});

test("connectService receives configured url, token, and pollMs and closes cleanly on shutdown", async t => {
  const spec = describePack(makePack(1, game));
  const fake = fakeService({
    pointerImpl: async name => validPointer(spec, {name}),
  });
  const {provider, hooks} = await setupDI(t, {
    connectService: fake.connectService,
    url: "http://127.0.0.1:4321",
    token: "secret-token",
    pollMs: 12_345,
  });
  await waitForCatalog(provider, 1, t.signal);
  assert.equal(fake.calls.connect.length, 1);
  assert.equal(fake.calls.connect[0].url, "http://127.0.0.1:4321");
  assert.equal(fake.calls.connect[0].token, "secret-token");
  assert.equal(fake.calls.connect[0].pollMs, 12_345);
  await hooks.shutdown.invoke();
  assert.equal(fake.calls.close, 1);
});
