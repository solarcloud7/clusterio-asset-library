import {mkdir, writeFile} from "node:fs/promises";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {build} from "vite";

export async function buildViewer(path) {
  const entry = fileURLToPath(new URL("./offline.jsx", import.meta.url));
  const result = await build({configFile: false, root: dirname(entry), logLevel: "error",
    define: {"process.env.NODE_ENV": '"production"'},
    build: {write: false, lib: {entry, name: "CaptureViewer", formats: ["iife"]}}});
  const [{code}] = [result].flat().flatMap(bundle => bundle.output);
  await mkdir(dirname(path), {recursive: true});
  await writeFile(path, `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Capture viewer · Asset Library</title>
<style>body{margin:0;background:#101419}main{max-width:1540px;margin:auto;padding:clamp(10px,3vw,44px)}</style>
<main></main><script>${code.replaceAll(/<\/script/gi, "<\\/script")}</script></html>`);
}
if (import.meta.main) {
  const path = resolve("dist/capture-viewer.html");
  await buildViewer(path);
  console.log("Open " + path);
}
