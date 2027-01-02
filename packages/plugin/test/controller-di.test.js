import assert from "node:assert/strict";
import {test} from "node:test";
import {AsyncHook, SubscriptionController} from "@clusterio/lib";
import {LibraryCommand, plugin} from "../index.js";
import setupController from "../controller/index.js";
import {describePack} from "../controller/pack.js";
import {makePack, recorder} from "./artwork-fixture.mjs";

const revA = "a".repeat(64);
const revB = "b".repeat(64);
const game = "2.1.25";

// Setup-only in-memory connectService double (zero HTTP server, zero temp dir, zero assertions).
function fakeService({pointerImpl, selectImpl, statusImpl} = {}) {
  const listeners = new Set();
  const calls = {connect: [], pointer: 0, select: 0, retry: 0, status: 0, close: 0};
  let pointerWaiters = [];
  let statusWaiters = [];
  const notify = (list, count) => {
    const waiters = list.splice(0);
    for (const check of waiters) check(count);
  };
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
          notify(pointerWaiters, index);
        }
      },
      async select(name) {
        const index = ++calls.select;
        return selectImpl ? selectImpl(name, index) : pointerImpl(name, calls.pointer);
      },
      async retry(name) {
        const index = ++calls.retry;
        return selectImpl ? selectImpl(name, index) : pointerImpl(name, calls.pointer);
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
              return statusImpl ? await statusImpl(name, index) : await pointerImpl(name, calls.pointer);
            } finally {
              notify(statusWaiters, index);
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
  const waitFor = (getCount, waiters, label, target, signal) => {
    if (getCount() >= target) return Promise.resolve();
    const bound = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(new Error(`Timed out waiting for ${label} call ${target}`));
      const check = count => {
        if (count < target) {
          waiters.push(check);
          return;
        }
        bound.removeEventListener("abort", onAbort);
        resolve();
      };
      bound.addEventListener("abort", onAbort, {once: true});
      waiters.push(check);
    });
  };
  return {
    connectService,
    calls,
    emitChange(event = {parts: ["selections"], selections: ["clusterio.default"]}) {
      for (const listener of [...listeners]) listener(event);
    },
    waitForPointerCall: (target, signal) => waitFor(() => calls.pointer, pointerWaiters, "pointer", target, signal),
    waitForStatusCall: (target, signal) => waitFor(() => calls.status, statusWaiters, "status", target, signal),
  };
}

async function setupDI(t, {connectService, url = "http://127.0.0.1:1234", token = "controller", pollMs = 3_600_000, retryMs = 3_600_000}) {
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
  const {log, warnings, logger} = recorder();
  const provider = await setupController({controller, plugin, logger}, {token, pollMs, retryMs, connectService});
  t.after(() => hooks.shutdown.invoke());
  return {provider, hooks, command: handlers.get(LibraryCommand), log, warnings};
}

function validPointer(spec, {name = "clusterio.default", generation = "g1", revision = revA, phase = "resolved"} = {}) {
  return {
    name,
    packId: 1,
    generation,
    revision,
    phase,
    iconLimits: true,
    requirementsKey: "k1",
    missing: [],
    gaps: [],
    definitionIdentity: {game: spec.game, settingsSha256: spec.settingsSha256, mods: spec.mods},
  };
}

function waitForEvent(register, predicate, signal) {
  if (predicate()) return Promise.resolve();
  const bound = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  return new Promise((resolve, reject) => {
    const finish = (fn, value) => {
      off();
      bound.removeEventListener("abort", onAbort);
      fn(value);
    };
    const onAbort = () => finish(reject, new Error("Timed out waiting for controller state"));
    const off = register(() => { if (predicate()) finish(resolve); });
    bound.addEventListener("abort", onAbort, {once: true});
    if (predicate()) finish(resolve);
  });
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
  const {provider} = await setupDI(t, {connectService: fake.connectService});
  await waitForEvent(provider.onCatalogChanged, () => provider.catalog(1)?.revision === revA, t.signal);

  mode = "outage";
  const outageObserved = fake.waitForPointerCall(fake.calls.pointer + 1, t.signal);
  fake.emitChange();
  await outageObserved;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(provider.catalog(1)?.revision, revA);
  assert.equal(provider.status(1).available, true);

  mode = "reject";
  const rejectObserved = fake.waitForStatusCall(fake.calls.status + 1, t.signal);
  fake.emitChange();
  await rejectObserved;
  await waitForEvent(provider.onCatalogChanged, () => !provider.catalog(1), t.signal);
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
  await waitForEvent(provider.onCatalogChanged, () => provider.catalog(1)?.revision === revA, t.signal);

  let triggered = false;
  const off = provider.onCatalogChanged(() => {
    if (triggered || provider.catalog(1)?.revision !== revB) return;
    triggered = true;
    void command(new LibraryCommand("rebuild", 1), {id: 1});
  });
  t.after(off);

  const before = fake.calls.pointer;
  revision = revB;
  void command(new LibraryCommand("rebuild", 1), {id: 1});
  await fake.waitForPointerCall(before + 2, t.signal);
  assert.ok(triggered);
  assert.ok(fake.calls.pointer >= before + 2);
});

test("connectService throwing synchronously sets failed state and logs warning", async t => {
  const {provider, warnings} = await setupDI(t, {
    connectService: () => { throw new Error("Bad config"); },
  });
  assert.equal(provider.status(1).state, "failed");
  assert.equal(provider.catalog(1), undefined);
  assert.equal(warnings.length, 1);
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
  await waitForEvent(provider.onCatalogChanged, () => !!provider.catalog(1), t.signal);
  assert.equal(fake.calls.connect.length, 1);
  assert.equal(fake.calls.connect[0].url, "http://127.0.0.1:4321");
  assert.equal(fake.calls.connect[0].token, "secret-token");
  assert.equal(fake.calls.connect[0].pollMs, 12_345);
  await hooks.shutdown.invoke();
  assert.equal(fake.calls.close, 1);
});
