import {expect, test} from "vitest";
import {rampWheels, vehiclePicture} from "../../vehicles/index.js";

test("an offline browser draws a wagon from generated sheets at expected positions", () => {
  const sheet = (id, direction_count) => ({filename: id, size: 32, direction_count});
  const prototype = {
    joint_distance: 4,
    wheels: {rotated: sheet("wheel", 4), sloped: sheet("ramp-wheel", 160)},
    pictures: {rotated: sheet("body", 4), sloped: sheet("ramp-body", 160)},
  };
  const at = {orientation: 0.25, slope: 0.284154, height: 1.933801};
  const wheels = rampWheels(prototype, at);
  const level = vehiclePicture(prototype, {orientation: 0.25});

  const color = {wheel: [200, 0], body: [0, 200]};
  const sheets = {};
  for (const id of ["wheel", "body"]) {
    const ctx = (sheets[id] = new OffscreenCanvas(128, 32)).getContext("2d");
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = `rgb(${[...color[id], i * 50].join()})`;
      ctx.fillRect(i * 32, 0, 32, 32);
    }
  }
  const {width, height, anchorX, anchorY} = level.bounds;
  const out = new OffscreenCanvas(width, height).getContext("2d");
  for (const {filename, x, y, width: w, height: h, region: r} of level.layers) {
    out.drawImage(sheets[filename], r.left, r.top, r.width, r.height, anchorX + x, anchorY + y, w, h);
  }
  const pixel = x => [...out.getImageData(anchorX + x, anchorY, 1, 1).data];
  expect([128, -128, 0].map(pixel)).toEqual([[200, 0, 150, 255], [200, 0, 50, 255], [0, 200, 50, 255]]);
  expect(level.gaps).toEqual([]);
  expect(level.layers).toHaveLength(3);
  expect(wheels).toHaveLength(2);
  expect(wheels[0].slope).toBeGreaterThan(0);
  expect(wheels[1].slope).toBeGreaterThan(0);
  expect(wheels[0].height).toBeGreaterThan(0);
  expect(wheels[1].height).toBeLessThan(0);
});
