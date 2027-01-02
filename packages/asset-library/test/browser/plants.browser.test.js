import {expect, test} from "vitest";
import {plantPicture, renderPlant} from "../../natural/index.js";
import {age, plant, plantGrid, plantPixels} from "../../../../test/fixtures/plant.mjs";

test("browser renders juvenile and mature plant cells across a same-origin iframe OffscreenCanvas", async () => {
  const p = plant();
  const cases = [
    [age(50), {complete: true, gaps: [], layers: [[49, 30, 7, 254], [80, 42, 18, 255], [0, 0, 0, 0]]}],
    [{...age(0), treeColorIndex: 2}, {complete: true, gaps: [], layers: [[80, 42, 18, 255], [0, 212, 0, 255]]}],
    [age(null), {complete: false, gaps: [{part: "plant", field: "ticksUntilGrown", reason: "missing-growth-time"}], layers: []}],
  ];
  const pixels = plantPixels();

  const frame = document.body.appendChild(document.createElement("iframe"));
  try {
    const canvas = new frame.contentWindow.OffscreenCanvas(1, 8).getContext("2d");
    const sheet = canvas.createImageData(1, 8);
    sheet.data.set(pixels);
    canvas.putImageData(sheet, 0, 0);
    // Verify the cross-realm pixel buffer check works without relying on instanceof Uint8ClampedArray.
    expect(sheet.data instanceof Uint8ClampedArray).toBe(false);

    const readCrossFrame = ({region: {left, top, width, height}}) => canvas.getImageData(left, top, width, height).data;

    for (const [state, expected] of cases) {
      const actual = await renderPlant(plantPicture(p, state), readCrossFrame);
      expect({complete: actual.complete, gaps: actual.gaps, layers: actual.layers.map(l => [...l.rgba])})
        .toEqual(expected);
    }
  } finally {
    frame.remove();
  }
});

test("browser renders plant grid observations with ImageData sources", async () => {
  const {prototype, width, height, data} = plantGrid("__paint__/grid.png");
  const observations = [100, 76, 50, 37, 1, 0].map(t => ({...age(t, 2), treeColorIndex: 2, treeGrayStageIndex: 7}));
  observations.push({...age(37, 2), treeColorIndex: 3, treeGrayStageIndex: 15});

  const image = new globalThis.ImageData(new Uint8ClampedArray(data), width, height);
  const browserSources = {getTexture: () => ({width, height, toRGBA: () => image.data})};
  const flat = [];

  for (const state of observations) {
    const actual = await renderPlant(plantPicture(prototype, state), browserSources);
    expect(actual.complete).toBe(true);
    expect(actual.gaps).toEqual([]);
    for (const l of actual.layers) flat.push(l.width, l.height, ...l.rgba);
  }
  const hashBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(flat)));
  const digest = Array.from(hashBytes, byte => byte.toString(16).padStart(2, "0")).join("");
  expect(digest).toBe("180ee62b32b085e1279fdc37e706bc82fdc6c5889f72eb41b97332d3e9791956");
});
