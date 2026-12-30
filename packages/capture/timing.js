import {normalizeScene} from "./scene.js";

// Reserve the top-left 216 × 12 pixels. The first two cells are white and black,
// then the sixteen bits of the game tick, least significant first.
const cell = 12, count = 18;

export function withTickMarker(scene) {
  const {width, height, driver, pixelsPerTile} = normalizeScene(scene);
  if (width < count * cell || height < cell) throw new Error("Scene too small for tick marker");
  return {...scene, driver: `local run = (function()
${driver || "return function() end"}
${marker(pixelsPerTile)}`};
}

function marker(pixelsPerTile) {
  return `end)()
local origin = require("scene").area[1]
return function(surface, tick, placed)
  run(surface, tick, placed)
  local size = ${cell} / ${pixelsPerTile}
  for i = 0, ${count - 1} do
    local on = i == 0 or (i >= 2 and math.floor(tick / 2^(i-2)) % 2 == 1)
    local x, y = origin[1] + i * size, origin[2]
    rendering.draw_rectangle{surface=surface, color=on and {1,1,1,1} or {0,0,0,1},
      filled=true, left_top={x,y}, right_bottom={x+size,y+size}, time_to_live=1, draw_on_ground=true}
  end
end`;
}

// The driver itself is pinned in the request. Ordinary scenes keep their original
// capture keys and need no second PNG read.
export async function verifyMarkedFrames(scene, readFrame) {
  if (!scene.driver?.endsWith(marker(scene.pixelsPerTile ?? 64))) return;
  for (const tick of scene.frames) verifyTickMarker(await readFrame(tick), tick);
}

// Use the decoded RGBA screenshot, independently of the tick in the observation file.
export function verifyTickMarker({width, height, data}, expected) {
  if (width < count * cell || height < cell || data.length !== width * height * 4) throw new Error("Invalid marker frame");
  let tick = 0;
  for (let i = 0; i < count; i++) {
    const at = 4 * ((width + 1) * cell / 2 + i * cell);
    const rgb = data.subarray(at, at + 3);
    const white = rgb.every(v => v >= 240);
    if (data[at + 3] !== 255 || (!white && !rgb.every(v => v <= 15)) || (i < 2 && white !== (i === 0))) {
      throw new Error("Unreadable tick marker at cell " + i);
    }
    if (white && i >= 2) tick += 2 ** (i - 2);
  }
  if (tick !== expected) throw new Error("Expected tick " + expected + ", pixels show " + tick);
}
