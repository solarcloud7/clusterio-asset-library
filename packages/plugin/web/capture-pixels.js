import {PNG} from "pngjs/browser.js";

export async function decodeFrame({run, tick, file}) {
  const {png, frame} = file ? {png: await file.arrayBuffer()} : await run.load(tick);
  const header = new DataView(png);
  if (png.byteLength < 33 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a
    || header.getUint32(16) !== run.scene.width || header.getUint32(20) !== run.scene.height) {
    throw new Error("Expected a full scene PNG at " + run.scene.width + " × " + run.scene.height + ".");
  }
  if (header.getUint8(24) !== 8) throw new Error("Only 8-bit PNG samples can be compared losslessly.");
  // A canvas premultiplies alpha. Read the original channels before the browser draws them.
  const {width, data} = await new Promise((resolve, reject) => {
    new PNG().parse(new Uint8Array(png), (error, image) => error ? reject(error) : resolve(image));
  });
  return {width, data, frame};
}

// A shared world-space window keeps edge placements aligned. The count excludes off-image pixels.
export function windowFor(a, b, focus, tiles) {
  if (a.width !== b.width || a.height !== b.height || a.pixelsPerTile !== b.pixelsPerTile
    || a.center.x !== b.center.x || a.center.y !== b.center.y) throw new Error("Different cameras. Choose matching framing.");
  if (!focus) return {x: 0, y: 0, width: a.width, height: a.height};
  const span = tiles * a.pixelsPerTile;
  const start = (axis, size) => Math.round((focus[axis] - a.center[axis]) * a.pixelsPerTile + (size - span) / 2);
  const left = start("x", a.width), top = start("y", a.height);
  const x = Math.max(0, left), y = Math.max(0, top);
  return {x, y, width: Math.min(a.width, left + span) - x, height: Math.min(a.height, top + span) - y};
}

export function compare(a, b, area, tolerance) {
  const {x, y, width, height} = area;
  function pixels(image) {
    if (width === image.width) {
      const rgba = new Uint8ClampedArray(image.data.buffer, image.data.byteOffset + y * width * 4, width * height * 4);
      return new window.ImageData(rgba, width, height);
    }
    const part = new window.ImageData(width, height);
    for (let row = 0; row < height; row++) {
      const start = ((y + row) * image.width + x) * 4;
      part.data.set(image.data.subarray(start, start + width * 4), row * width * 4);
    }
    return part;
  }
  const left = pixels(a), right = pixels(b);
  const l = left.data, r = right.data;
  let changed = 0, peak = 0;
  const mask = new window.ImageData(width, height);
  for (let i = 0; i < l.length; i += 4) {
    const d = Math.max(Math.abs(l[i] - r[i]), Math.abs(l[i+1] - r[i+1]),
      Math.abs(l[i+2] - r[i+2]), Math.abs(l[i+3] - r[i+3]));
    peak = Math.max(d, peak);
    if (d > tolerance) changed++;
    mask.data[i] = d > tolerance ? 255 : l[i] >> 3;
    mask.data[i+1] = d > tolerance ? 98 : l[i+1] >> 3;
    mask.data[i+2] = d > tolerance ? 54 : l[i+2] >> 3;
    mask.data[i+3] = 255;
  }
  return {left, right, mask, changed, peak, area};
}
