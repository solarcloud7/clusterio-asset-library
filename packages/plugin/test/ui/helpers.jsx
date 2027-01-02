// Setup-only helpers for Vitest Browser Mode UI tests (zero assertions).
import {ConfigProvider, theme} from "antd";
import {render} from "vitest-browser-react";
import css from "../../web/artwork-browser.css?inline";

export const fullAccess = {canList: true, canBrowse: true, canManage: true, canConfigure: true, canSelect: true};
export const viewerAccess = {canList: true, canBrowse: true, canManage: false, canConfigure: false, canSelect: false};

export async function renderWithAntd(ui) {
  const wrap = node => (
    <ConfigProvider theme={{algorithm: theme.darkAlgorithm}}>
      <style>{css}</style>
      <div className="al-page">{node}</div>
    </ConfigProvider>
  );
  const result = await render(wrap(ui));
  return {
    ...result,
    rerender: next => result.rerender(wrap(next)),
  };
}

const pngBytesCache = new Map();
const pngBase64Cache = new Map();

// Generate a real PNG byte array in the browser using OffscreenCanvas (cached by dimensions and color).
export async function makePngBytes(width, height, rgba = [64, 150, 220, 255]) {
  const key = `${width}x${height}:${rgba.join(",")}`;
  let pending = pngBytesCache.get(key);
  if (!pending) {
    pending = (async () => {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = `rgba(${rgba[0]}, ${rgba[1]}, ${rgba[2]}, ${rgba[3] / 255})`;
      ctx.fillRect(0, 0, width, height);
      const blob = await canvas.convertToBlob({type: "image/png"});
      return new Uint8Array(await blob.arrayBuffer());
    })();
    pngBytesCache.set(key, pending);
  }
  return new Uint8Array(await pending);
}

export function makePngBase64(width, height, rgba = [64, 150, 220, 255]) {
  const key = `${width}x${height}:${rgba.join(",")}`;
  let pending = pngBase64Cache.get(key);
  if (!pending) {
    pending = makePngBytes(width, height, rgba).then(bytes => {
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    });
    pngBase64Cache.set(key, pending);
  }
  return pending;
}

// Lightweight observable store matching the MapSubscriber contract consumed by useStatus/useArtworkChanges.
export function createEventChannel(initialEntries = [], {synced = true, error = null} = {}) {
  let rows = new Map(initialEntries);
  let current = [rows, synced, error];
  const listeners = new Set();
  const notify = () => {
    current = [new Map(rows), synced, error];
    for (const listener of listeners) listener();
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => current,
    set(entries, next = {}) {
      rows = new Map(entries);
      if ("synced" in next) synced = next.synced;
      if ("error" in next) error = next.error;
      notify();
    },
  };
}
