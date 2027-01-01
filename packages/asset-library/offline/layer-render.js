import {readFileSync} from "node:fs";
import {lstat, mkdir, readFile} from "node:fs/promises";
import {join} from "node:path";
import {PNG} from "pngjs";
import {textureSize} from "../images/image.js";
import {color} from "../images/layers.js";
import {digest} from "../reader/catalog.js";
import {publish, verifyRenderedImage} from "./cache.js";
import {openSources} from "./sources.js";

const CACHE_FORMAT = "layer-png-v1";
const MAX_CACHE_PNG_BYTES = 32 * 1024 ** 2;
const MAX_CANVAS_SIDE = 4096;
const MAX_DECODED_BYTES = 256 * 1024 * 1024;
const SUPPORTED_BLENDS = new Set(["normal", "additive"]);
const PACKAGE_VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

/** @type {Promise<any> | undefined} */
let sharpPromise;
function loadSharp() {
  return sharpPromise ??= import("sharp").then(mod => mod.default, cause => {
    sharpPromise = undefined;
    throw new Error("Rendering sprite layers requires Sharp. Install optional dependencies on the build host.", {cause});
  });
}

function unresolvedColor(layer) {
  if (layer.runtimeTint) return "runtimeTint";
  if (layer.applyTint) return `applyTint:${layer.applyTint}`;
  if (layer.recipeTint) return `recipeTint:${layer.recipeTint}`;
  if (layer.moduleTint) return `moduleTint:${layer.moduleTint}`;
  return null;
}

function parseTint(value) {
  if (value === undefined) return [1, 1, 1, 1];
  if (Array.isArray(value)) {
    if (value.length < 3 || value.length > 4 || value.some(v => typeof v !== "number" || !Number.isFinite(v))) return null;
  } else if (typeof value === "object" && value !== null) {
    for (const k of ["r", "g", "b", "a"]) {
      if (value[k] !== undefined && (typeof value[k] !== "number" || !Number.isFinite(value[k]))) return null;
    }
  } else {
    return null;
  }
  const rgba = color(value);
  return rgba.every(v => typeof v === "number" && Number.isFinite(v)) ? rgba : null;
}

const isByteBuffer = v => v instanceof Uint8Array || v instanceof Uint8ClampedArray;

// Sharp and pngjs agree on plain 8-bit PNGs without embedded ICC profiles or tRNS chunks.
// Fall back to pngjs for 16-bit, sub-8-bit, iCCP, or tRNS inputs so `{roots}` stays byte-for-byte
// identical to `{sources: await AssetLibrary.openSources(roots)}`.
function sharpMatchesPngjs(bytes) {
  if (bytes[24] !== 8) return false;
  for (let at = 8; at + 8 <= bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (type === "iCCP" || type === "tRNS") return false;
    if (type === "IDAT") return true;
  }
  return false;
}

/**
 * Straight-alpha or additive RGBA compositing of a rectangular source onto a destination buffer.
 */
export function compositeLayer(dst, dstW, dstH, src, srcW, srcH, dx, dy, tint = [1, 1, 1, 1], blend = "normal") {
  if (!isByteBuffer(dst) || !isByteBuffer(src)) throw new TypeError("dst and src must be byte buffers");
  if (![dstW, dstH, srcW, srcH].every(n => Number.isSafeInteger(n) && n > 0)
    || !Number.isSafeInteger(dx) || !Number.isSafeInteger(dy)
    || dst.length < dstW * dstH * 4 || src.length < srcW * srcH * 4) {
    throw new RangeError("Invalid composite dimensions or offsets");
  }
  if (!SUPPORTED_BLENDS.has(blend)) throw new RangeError(`Unsupported blend mode: ${String(blend)}`);
  const parsedTint = parseTint(tint);
  if (!parsedTint) throw new RangeError("Invalid tint");
  const [tr, tg, tb, ta] = parsedTint;
  const additive = blend === "additive";
  const y0 = Math.max(0, -dy), y1 = Math.min(srcH, dstH - dy);
  const x0 = Math.max(0, -dx), x1 = Math.min(srcW, dstW - dx);
  for (let sy = y0; sy < y1; sy++) {
    const rowDst = (sy + dy) * dstW, rowSrc = sy * srcW;
    for (let sx = x0; sx < x1; sx++) {
      const si = (rowSrc + sx) * 4;
      const sa = (src[si + 3] / 255) * ta;
      if (sa <= 0) continue;
      const di = (rowDst + sx + dx) * 4;
      const da = dst[di + 3] / 255;
      if (additive) {
        const outA = Math.min(1, da + sa);
        dst[di] = Math.min(255, Math.round((src[si] * tr * sa + dst[di] * da) / outA));
        dst[di + 1] = Math.min(255, Math.round((src[si + 1] * tg * sa + dst[di + 1] * da) / outA));
        dst[di + 2] = Math.min(255, Math.round((src[si + 2] * tb * sa + dst[di + 2] * da) / outA));
        dst[di + 3] = Math.round(outA * 255);
        continue;
      }
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      const inv = 1 / outA, daFactor = da * (1 - sa);
      dst[di] = Math.round((src[si] * tr * sa + dst[di] * daFactor) * inv);
      dst[di + 1] = Math.round((src[si + 1] * tg * sa + dst[di + 1] * daFactor) * inv);
      dst[di + 2] = Math.round((src[si + 2] * tb * sa + dst[di + 2] * daFactor) * inv);
      dst[di + 3] = Math.round(outA * 255);
    }
  }
}

async function boundedFile(path, maxBytes) {
  try {
    const info = await lstat(path);
    return info.isFile() && info.size <= maxBytes ? await readFile(path) : null;
  } catch {
    return null;
  }
}

async function readVerifiedPng(path, expectedSha, expectedW, expectedH) {
  const bytes = await boundedFile(path, MAX_CACHE_PNG_BYTES);
  if (!bytes || digest(bytes) !== expectedSha) return null;
  try {
    const size = textureSize(bytes);
    return size.width === expectedW && size.height === expectedH ? bytes : null;
  } catch {
    return null;
  }
}

async function readCache(recipesDir, objectsDir, key, expectedW, expectedH, allowEmpty) {
  const record = await boundedFile(join(recipesDir, key), 128);
  if (record?.length !== 128) return null;
  const sha256 = record.toString("utf8", 0, 64);
  if (!/^[0-9a-f]{64}$/.test(sha256) || record.toString("utf8", 64) !== digest(key + sha256)) return null;
  const bytes = await readVerifiedPng(join(objectsDir, `${sha256}.png`), sha256, expectedW, expectedH);
  if (!bytes) return null;
  try {
    const decoded = PNG.sync.read(bytes);
    const {opaquePixels} = verifyRenderedImage(decoded, {width: expectedW, height: expectedH}, {allowEmpty});
    return {width: decoded.width, height: decoded.height, data: decoded.data, opaquePixels};
  } catch {
    return null;
  }
}

async function writeCache(recipesDir, objectsDir, key, image, allowEmpty) {
  verifyRenderedImage(image, {width: image.width, height: image.height}, {allowEmpty});
  const png = PNG.sync.write({width: image.width, height: image.height, data: image.data});
  const sha256 = digest(png);
  const filename = `${sha256}.png`;
  if (!await readVerifiedPng(join(objectsDir, filename), sha256, image.width, image.height)) {
    await publish(objectsDir, filename, png);
  }
  await publish(recipesDir, key, sha256 + digest(key + sha256));
}

function validGeometry(layer) {
  const r = layer?.region;
  return Boolean(
    layer && typeof layer === "object" && typeof layer.filename === "string" && layer.filename
    && r && typeof r === "object"
    && Number.isSafeInteger(r.left) && Number.isSafeInteger(r.top) && r.left >= 0 && r.top >= 0
    && Number.isSafeInteger(r.width) && Number.isSafeInteger(r.height) && r.width > 0 && r.height > 0
    && Number.isFinite(layer.x) && Number.isFinite(layer.y)
    && Number.isFinite(layer.width) && Number.isFinite(layer.height) && layer.width > 0 && layer.height > 0,
  );
}

/**
 * Create a reusable offline layer renderer with optional verified PNG disk caching.
 * @param {import("./index.js").LayerRendererOptions} options
 */
export async function createLayerRenderer(options) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("createLayerRenderer requires an options object");
  }
  const {
    roots, sources, cacheDirectory, getSourceDigest, cacheVersion = null,
    maxDecodedBytes = MAX_DECODED_BYTES,
  } = /** @type {any} */ (options);
  if (Boolean(roots) === Boolean(sources)) throw new TypeError("Specify either roots or sources");
  if (roots && (typeof roots !== "object" || Array.isArray(roots))) throw new TypeError("Invalid roots");
  if (sources && typeof sources.getTexture !== "function") throw new TypeError("Invalid sources");
  if (roots && getSourceDigest !== undefined) throw new TypeError("getSourceDigest cannot be combined with roots");
  if (cacheDirectory && !roots && typeof getSourceDigest !== "function") {
    throw new TypeError("cacheDirectory requires roots or getSourceDigest");
  }
  if (!Number.isSafeInteger(maxDecodedBytes) || maxDecodedBytes < 0) {
    throw new RangeError("maxDecodedBytes must be a non-negative safe integer");
  }

  const sharp = await loadSharp();
  const rawSources = roots ? openSources(roots) : null;
  const recipesDir = cacheDirectory ? join(cacheDirectory, "recipes") : null;
  const objectsDir = cacheDirectory ? join(cacheDirectory, "objects") : null;
  if (recipesDir && objectsDir) {
    try {
      await Promise.all([mkdir(recipesDir, {recursive: true}), mkdir(objectsDir, {recursive: true})]);
    } catch (error) {
      await rawSources?.close().catch(() => {});
      throw error;
    }
  }

  const textureCache = new Map();
  const pendingTextures = new Map();
  let textureCacheBytes = 0;
  const stats = {hits: 0, misses: 0, rendered: 0};
  let closed = false;

  async function loadTexture(filename, expectedDigest) {
    const cacheKey = expectedDigest ? `${filename}\0${expectedDigest}` : filename;
    if (textureCache.has(cacheKey)) {
      const cached = textureCache.get(cacheKey);
      textureCache.delete(cacheKey);
      textureCache.set(cacheKey, cached);
      return cached;
    }
    if (pendingTextures.has(cacheKey)) return pendingTextures.get(cacheKey);
    const loading = (async () => {
      let tex = null;
      if (rawSources) {
        const bytes = await rawSources.readTexture(filename);
        if (bytes !== undefined) {
          if (expectedDigest && digest(bytes) !== expectedDigest) {
            throw new Error(`Source changed during render: ${filename}`);
          }
          const {width, height} = textureSize(bytes);
          let data;
          if (sharpMatchesPngjs(bytes)) {
            const decoded = await sharp(bytes, {limitInputPixels: false})
              .ensureAlpha().raw().toBuffer({resolveWithObject: true});
            if (decoded.info.width !== width || decoded.info.height !== height || decoded.data.length !== width * height * 4) {
              throw new Error(`Decoded texture dimensions mismatch: ${filename}`);
            }
            data = decoded.data;
          } else {
            const decoded = PNG.sync.read(bytes);
            if (decoded.width !== width || decoded.height !== height || decoded.data.length !== width * height * 4) {
              throw new Error(`Decoded texture dimensions mismatch: ${filename}`);
            }
            data = decoded.data;
          }
          tex = {width, height, data};
        }
      } else {
        const img = await sources.getTexture(filename);
        if (img !== undefined) {
          const data = Buffer.from(await img.toRGBA());
          verifyRenderedImage({width: img.width, height: img.height, data}, {width: img.width, height: img.height});
          tex = {width: img.width, height: img.height, data};
        }
      }
      if (!tex) return null;
      if (!closed && maxDecodedBytes > 0 && tex.data.byteLength <= maxDecodedBytes) {
        const prev = textureCache.get(cacheKey);
        if (prev) {
          textureCacheBytes -= prev.data.byteLength;
          textureCache.delete(cacheKey);
        }
        while (textureCacheBytes + tex.data.byteLength > maxDecodedBytes && textureCache.size) {
          const oldestKey = textureCache.keys().next().value;
          textureCacheBytes -= textureCache.get(oldestKey).data.byteLength;
          textureCache.delete(oldestKey);
        }
        textureCache.set(cacheKey, tex);
        textureCacheBytes += tex.data.byteLength;
      }
      return tex;
    })().finally(() => {
      if (pendingTextures.get(cacheKey) === loading) pendingTextures.delete(cacheKey);
    });
    pendingTextures.set(cacheKey, loading);
    return loading;
  }

  async function render(layers, {sourcePixelsPerTile = 64, pixelsPerTile = 64, allowEmpty = false} = {}) {
    if (closed) throw new Error("Layer renderer closed");
    if (!Array.isArray(layers)) throw new TypeError("layers must be an array");
    if (!(sourcePixelsPerTile > 0) || !Number.isFinite(sourcePixelsPerTile)
      || !(pixelsPerTile > 0) || !Number.isFinite(pixelsPerTile)) {
      throw new RangeError("Pixel scales must be positive finite numbers");
    }
    if (!layers.length) return {error: "empty-layers", unresolvedColors: []};

    const unresolvedColors = [];
    const resolved = [];
    for (const layer of layers) {
      const path = typeof layer?.path === "string" && layer.path ? layer.path : "layer";
      if (!validGeometry(layer)) return {error: `invalid-layer:${path}`, unresolvedColors};
      const unresolved = unresolvedColor(layer);
      if (unresolved) {
        unresolvedColors.push({path, color: unresolved});
        continue;
      }
      if (layer.tintAsOverlay === true) return {error: `unsupported-tint-overlay:${path}`, unresolvedColors};
      const blend = layer.blend ?? "normal";
      if (!SUPPORTED_BLENDS.has(blend)) return {error: `unsupported-blend:${path}`, unresolvedColors};
      const parsedTint = parseTint(layer.tint);
      if (!parsedTint) return {error: `invalid-tint:${path}`, unresolvedColors};
      resolved.push({...layer, parsedTint, resolvedBlend: blend});
    }
    if (!resolved.length) return {error: "all-layers-unresolved-color", unresolvedColors};

    let halfW = 0, halfH = 0;
    for (const layer of resolved) {
      const rx = Math.round(layer.x), ry = Math.round(layer.y);
      const rw = Math.max(1, Math.round(layer.width)), rh = Math.max(1, Math.round(layer.height));
      halfW = Math.max(halfW, Math.abs(rx), Math.abs(rx + rw));
      halfH = Math.max(halfH, Math.abs(ry), Math.abs(ry + rh));
    }
    const scaleRatio = pixelsPerTile / sourcePixelsPerTile;
    const align = scaleRatio === 0.5 ? 4 : 2;
    const canvasW = Math.max(align, Math.ceil((halfW * 2) / align) * align);
    const canvasH = Math.max(align, Math.ceil((halfH * 2) / align) * align);
    const outW = pixelsPerTile === sourcePixelsPerTile ? canvasW : Math.max(2, Math.round((canvasW * scaleRatio) / 2) * 2);
    const outH = pixelsPerTile === sourcePixelsPerTile ? canvasH : Math.max(2, Math.round((canvasH * scaleRatio) / 2) * 2);
    if (Math.max(canvasW, canvasH, outW, outH) > MAX_CANVAS_SIDE) return {error: "canvas-exceeds-limit", unresolvedColors};

    let cacheKey = null;
    let sourceDigests = null;
    if (recipesDir && objectsDir) {
      const resolveDigest = rawSources ? f => rawSources.digestTexture(f) : getSourceDigest;
      const uniqueFiles = [...new Set(resolved.map(l => l.filename))];
      const uniqueDigests = await Promise.all(uniqueFiles.map(f => resolveDigest(f)));
      const digestByFile = new Map(uniqueFiles.map((f, i) => [f, uniqueDigests[i]]));
      sourceDigests = resolved.map(l => digestByFile.get(l.filename));
      if (sourceDigests.every(d => typeof d === "string" && d.length > 0)) {
        cacheKey = digest(JSON.stringify({
          format: CACHE_FORMAT,
          packageVersion: PACKAGE_VERSION,
          cacheVersion,
          sharpVersion: sharp.versions?.sharp ?? null,
          vipsVersion: sharp.versions?.vips ?? null,
          sourcePixelsPerTile,
          pixelsPerTile,
          allowEmpty,
          layers: resolved.map((l, i) => ({
            filename: l.filename,
            sourceDigest: sourceDigests[i],
            region: {left: l.region.left, top: l.region.top, width: l.region.width, height: l.region.height},
            x: l.x, y: l.y, width: l.width, height: l.height, tint: l.parsedTint, blend: l.resolvedBlend,
          })),
        }));
        const hit = await readCache(recipesDir, objectsDir, cacheKey, outW, outH, allowEmpty);
        if (hit) {
          stats.hits++;
          return {...hit, unresolvedColors, cached: true};
        }
      }
      stats.misses++;
    }

    const canvas = Buffer.alloc(canvasW * canvasH * 4);
    const cx = canvasW / 2, cy = canvasH / 2;
    for (let i = 0; i < resolved.length; i++) {
      const layer = resolved[i];
      const tex = await loadTexture(layer.filename, sourceDigests?.[i] ?? null);
      if (!tex) return {error: `missing-texture:${layer.filename}`, unresolvedColors};
      const {region} = layer;
      if (region.left + region.width > tex.width || region.top + region.height > tex.height) {
        return {error: `invalid-region:${layer.filename}`, unresolvedColors};
      }
      let buf = tex.data;
      if (region.left !== 0 || region.top !== 0 || region.width !== tex.width || region.height !== tex.height) {
        buf = await sharp(buf, {raw: {width: tex.width, height: tex.height, channels: 4}})
          .extract({left: region.left, top: region.top, width: region.width, height: region.height})
          .raw().toBuffer();
      }
      const targetW = Math.max(1, Math.round(layer.width)), targetH = Math.max(1, Math.round(layer.height));
      if (region.width !== targetW || region.height !== targetH) {
        buf = await sharp(buf, {raw: {width: region.width, height: region.height, channels: 4}})
          .resize(targetW, targetH, {kernel: "lanczos3", fit: "fill"})
          .raw().toBuffer();
      }
      compositeLayer(canvas, canvasW, canvasH, buf, targetW, targetH,
        cx + Math.round(layer.x), cy + Math.round(layer.y), layer.parsedTint, layer.resolvedBlend);
    }

    if (!allowEmpty && verifyRenderedImage({width: canvasW, height: canvasH, data: canvas}, {width: canvasW, height: canvasH}).opaquePixels === 0) {
      return {error: "empty-transparent-image", unresolvedColors};
    }
    const outData = pixelsPerTile === sourcePixelsPerTile
      ? canvas
      : await sharp(canvas, {raw: {width: canvasW, height: canvasH, channels: 4}})
        .resize(outW, outH, {kernel: "lanczos3", fit: "fill"}).ensureAlpha().raw().toBuffer();
    const {opaquePixels} = verifyRenderedImage({width: outW, height: outH, data: outData}, {width: outW, height: outH});
    if (!allowEmpty && opaquePixels === 0) return {error: "empty-transparent-image", unresolvedColors};

    stats.rendered++;
    const result = {width: outW, height: outH, data: outData, opaquePixels, unresolvedColors, cached: false};
    if (cacheKey && recipesDir && objectsDir) await writeCache(recipesDir, objectsDir, cacheKey, result, allowEmpty);
    return result;
  }

  async function close() {
    closed = true;
    pendingTextures.clear();
    textureCache.clear();
    textureCacheBytes = 0;
    await rawSources?.close();
  }

  return Object.freeze({render, get stats() { return Object.freeze({...stats}); }, close});
}
