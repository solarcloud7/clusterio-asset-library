import {createRoot} from "react-dom/client";
import {CaptureViewer} from "../web/capture-viewer.jsx";

async function collection() {
  async function get(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error("Cannot read the local collection. Refresh the viewer.");
    return response;
  }
  const paths = await (await get("inventory")).json();
  return paths.map(path => ({
    name: path.split("/").at(-1), webkitRelativePath: path,
    text: async () => (await get(path)).text(),
    arrayBuffer: async () => (await get(path)).arrayBuffer(),
  }));
}

const local = globalThis.location.protocol === "http:" && globalThis.location.hostname === "127.0.0.1";
createRoot(globalThis.document.querySelector("main")).render(<CaptureViewer discover={local ? collection : undefined}/>);
