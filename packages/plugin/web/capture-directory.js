// A browser grant is tied to this origin. Never send local paths or handles over the controller link.
export const canRemember = () => !!window.showDirectoryPicker && !!window.indexedDB;

export async function folderGrant(action, handle) {
  const db = await new Promise((resolve, reject) => {
    const request = window.indexedDB.open("asset-library-capture-directory", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("folders");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("folders", action === "read" ? "readonly" : "readwrite");
      const store = tx.objectStore("folders");
      const request = action === "read" ? store.get("root") :
        action === "forget" ? store.delete("root") : store.put(handle, "root");
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error("Could not remember the capture directory"));
    });
  } finally { db.close(); }
}

// Only enter the collection's display folders. Open each PNG when selected.
export async function directoryFiles(handle) {
  if (await handle.queryPermission({mode: "read"}) !== "granted") {
    throw new Error("Access has expired. Reconnect the saved collection or choose another folder.");
  }
  const files = [];
  async function visit(folder, path) {
    for await (const [name, entry] of folder.entries()) {
      if (entry.kind === "directory") {
        if (!path && !["captures", "reports", "notes", "review"].includes(name)) continue;
        if (path.split("/").length <= 3) await visit(entry, path + name + "/");
      } else if (/^(manifest\.json|comparisons\.json|(?:empty|\d+)\.(json|png)|[a-f0-9]{64}\.png)$/.test(name)) {
        files.push({name, webkitRelativePath: path + name,
          text: async () => (await entry.getFile()).text(),
          arrayBuffer: async () => (await entry.getFile()).arrayBuffer()});
      }
    }
  }
  await visit(handle, "");
  return files;
}
