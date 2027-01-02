import {expect, test} from "vitest";
import {machinePicture} from "../../machines/index.js";

test("an offline browser places the selected cell from a generated sheet onto OffscreenCanvas", () => {
  const prototype = {
    graphics_set: {
      working_visualisations: [{
        always_draw: true,
        west_position: [0.5, 0],
        west_animation: {filename: "test.png", size: 2, frame_count: 2, frame_sequence: [2, 1]},
      }],
    },
  };
  const picture = machinePicture(prototype, {direction: 12, pixelsPerTile: 32});
  expect(picture.gaps).toEqual([]);
  expect(picture.layers).toHaveLength(1);
  expect(picture.layers[0].region).toEqual({left: 2, top: 0, width: 2, height: 2});

  const sheet = new OffscreenCanvas(4, 2);
  const ctx = sheet.getContext("2d");
  ctx.fillStyle = "#225588";
  ctx.fillRect(2, 0, 2, 2);

  const out = new OffscreenCanvas(32, 32).getContext("2d");
  for (const {x, y, width, height, region: r} of picture.layers) {
    out.drawImage(sheet, r.left, r.top, r.width, r.height, x, y + 16, width, height);
  }
  expect([...out.getImageData(15, 15, 1, 1).data]).toEqual([34, 85, 136, 255]);
});
