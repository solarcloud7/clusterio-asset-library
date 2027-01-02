import {expect, test} from "vitest";
import {plantPicture, renderPlant} from "../../natural/index.js";
import {age, plant, plantGrid, plantPixels} from "../../../../test/fixtures/plant.mjs";

test("browser renders juvenile and mature plant cells across a same-origin iframe OffscreenCanvas", async () => {
  const p = plant();
  const states = [age(50), {...age(0), treeColorIndex: 2}, age(null)];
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
    const readDirect = ({region: {top}}) => pixels.subarray(top * 4, top * 4 + 4);

    for (const state of states) {
      const actual = await renderPlant(plantPicture(p, state), readCrossFrame);
      const expected = await renderPlant(plantPicture(p, state), readDirect);
      expect({complete: actual.complete, gaps: actual.gaps, layers: actual.layers.map(l => ({...l, rgba: [...l.rgba]}))})
        .toEqual({complete: expected.complete, gaps: expected.gaps, layers: expected.layers.map(l => ({...l, rgba: [...l.rgba]}))});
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
  const directSources = {getTexture: () => ({width, height, toRGBA: () => data})};

  for (const state of observations) {
    const actual = await renderPlant(plantPicture(prototype, state), browserSources);
    const expected = await renderPlant(plantPicture(prototype, state), directSources);
    expect(actual.complete).toBe(true);
    expect({complete: actual.complete, gaps: actual.gaps, layers: actual.layers.map(l => ({...l, rgba: [...l.rgba]}))})
      .toEqual({complete: expected.complete, gaps: expected.gaps, layers: expected.layers.map(l => ({...l, rgba: [...l.rgba]}))});
  }
});
