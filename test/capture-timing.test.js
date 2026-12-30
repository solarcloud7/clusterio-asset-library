import assert from "node:assert/strict";
import test from "node:test";
import {withTickMarker, verifyTickMarker, verifyMarkedFrames} from "../packages/capture/timing.js";

test("tick markers preserve the driver and stay in the requested scene", () => {
  const scene = {width: 640, height: 256, pixelsPerTile: 64, center: {x: 0, y: 0},
    name: "probe", entities: [{type: "storage-tank", name: "test", x: 0.5, y: 0.5}], driver: "return function() end"};
  const marked = withTickMarker(scene);
  assert.ok(marked.driver.includes(scene.driver));
  assert.equal(scene.driver, "return function() end");
  assert.deepEqual({...marked, driver: scene.driver}, scene);
  assert.throws(() => withTickMarker({...scene, width: 100}), /marker/);
});

test("a timed frame must show the requested tick, including its high bits", async () => {
  const width = 256, height = 32, data = Buffer.alloc(width * height * 4);
  const image = {data, width, height};
  assert.throws(() => verifyTickMarker(image, 12), /marker/);
  const tick = 32780;
  for (let bit = 0; bit < 18; bit++) {
    const white = bit === 0 || bit > 1 && (tick >> (bit - 2) & 1);
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
      const i = (y * width + 12 * bit + x) * 4;
      data.fill(white ? 255 : 0, i, i + 3);
      data[i + 3] = 255;
    }
  }
  verifyTickMarker(image, tick);
  assert.throws(() => verifyTickMarker(image, tick + 1), /32780/);
  assert.throws(() => verifyTickMarker(image, 12), /32780/);
  const scene = {width, height, name: "timer", center: {x: 0, y: 0}, frames: [tick, tick + 1],
    entities: [{type: "fish", name: "fish", x: 0, y: 0}]};
  await verifyMarkedFrames(scene, () => assert.fail("Ordinary captures do not require a clock"));
  const seen = [];
  await assert.rejects(verifyMarkedFrames(withTickMarker(scene), t => {
    seen.push(t);
    return image;
  }), /Expected tick 32781, pixels show 32780/);
  assert.deepEqual(seen, scene.frames);
  data.fill(128, 4 * (6 * width + 30), 4 * (6 * width + 30) + 3);
  assert.throws(() => verifyTickMarker(image, tick), /marker/);
});
