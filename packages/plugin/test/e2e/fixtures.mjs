// Setup and observability fixtures only (zero assertions).
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test as base, expect} from "@playwright/test";
import {buildSite, startServer} from "../dashboard-site.mjs";

export function createTestScope() {
  const cleanups = [];
  const controller = new AbortController();
  return {
    signal: controller.signal,
    after(fn) { cleanups.push(fn); },
    async close() {
      controller.abort();
      const errors = [];
      for (const fn of cleanups.splice(0).reverse()) {
        try {
          await fn();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, "Multiple test cleanups failed");
    },
  };
}

export const test = base.extend({
  site: [async ({}, use) => {
    const output = await mkdtemp(join(tmpdir(), "dashboard-e2e-"));
    const built = await buildSite(output);
    const server = await startServer(built);
    try {
      await use({url: server.url});
    } finally {
      await server.close();
      await rm(output, {recursive: true, force: true, maxRetries: 4});
    }
  }, {scope: "worker"}],
  obs: async ({page}, use) => {
    const problems = [];
    const origins = new Set();
    page.on("pageerror", error => problems.push(error.stack ?? String(error)));
    page.on("console", message => {
      if (message.type() === "error") problems.push(message.text());
    });
    page.on("request", request => {
      if (/^http/.test(request.url())) origins.add(new URL(request.url()).origin);
    });
    await use({problems, origins});
  },
  scope: async ({}, use) => {
    const scope = createTestScope();
    try {
      await use(scope);
    } finally {
      await scope.close();
    }
  },
});

export {expect};
