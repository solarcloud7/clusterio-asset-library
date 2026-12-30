import {randomBytes} from "node:crypto";
import {createServer} from "node:http";
import {once} from "node:events";
import {readFile, readdir} from "node:fs/promises";
import {join, resolve} from "node:path";
import {collectionRoot} from "../../capture/collection.js";
import {buildViewer} from "./build.mjs";

async function list(directory) {
  try { return await readdir(directory, {withFileTypes: true}); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
}

// List only display artifacts. No dumps, blueprints, driver files, secrets or arbitrary path endpoint.
async function inventory(root) {
  const files = new Map();
  for (const group of ["captures", "review/captures", "notes", "reports"]) {
    const capture = group.endsWith("captures");
    for (const dir of await list(join(root, group))) {
      if (!dir.isDirectory() || !(capture ? /^[a-f0-9]{64}$/ : /^[\w-]+$/).test(dir.name)) continue;
      const folder = group + "/" + dir.name;
      const items = await list(join(root, folder));
      if (!items.some(f => f.isFile() && f.name === (capture ? "manifest.json" : "comparisons.json"))) continue;
      for (const item of items) {
        const allowed = capture ? /^(manifest\.json|(?:empty|[0-9]+)\.(png|json))$/ : /^(comparisons\.json|[a-f0-9]{64}\.png)$/;
        if (item.isFile() && allowed.test(item.name)) files.set(folder + "/" + item.name, join(root, folder, item.name));
      }
    }
  }
  return files;
}

export async function serveViewer(directory, page) {
  const prefix = "/" + randomBytes(24).toString("hex") + "/";
  let files = new Map(), host;
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    if (req.method !== "GET" || req.headers.host !== host || !req.url.startsWith(prefix)
        || !["same-origin", "none", undefined].includes(req.headers["sec-fetch-site"])) {
      return res.writeHead(404).end();
    }
    const name = req.url.slice(prefix.length);
    try {
      if (!name) return res.writeHead(200, {"Content-Type": "text/html; charset=utf-8"}).end(page);
      if (name === "inventory") {
        files = await inventory(directory);
        return res.writeHead(200, {"Content-Type": "application/json"}).end(JSON.stringify([...files.keys()]));
      }
      const file = files.get(name);
      if (file) {
        const bytes = await readFile(file);
        return res.writeHead(200, {"Content-Type": "application/octet-stream"}).end(bytes);
      }
      res.writeHead(404).end();
    } catch { res.writeHead(500).end(); }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  host = "127.0.0.1:" + server.address().port;
  return {server, url: "http://" + host + prefix};
}

if (import.meta.main) {
  const html = resolve("dist/capture-viewer.html");
  await buildViewer(html);
  const {url} = await serveViewer(collectionRoot(), await readFile(html));
  console.log("Open " + url + " in a local browser. Stop with Ctrl+C.");
}
