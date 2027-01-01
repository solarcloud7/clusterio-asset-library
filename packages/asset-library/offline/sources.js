import {createHash} from "node:crypto";
import {readFile, realpath, stat} from "node:fs/promises";
import {relative, isAbsolute, resolve, sep} from "node:path";
import {promisify} from "node:util";

const maxBytes = 64 * 1024 ** 2;

export function texturePath(ref) {
  if (typeof ref !== "string") throw new Error("Invalid game texture path");
  const match = /^__([\w .-]+)__\/(.+\.png)$/i.exec(ref);
  if (!match || [match[1], ...match[2].split("/")].some(s =>
    !s || s === "." || s === ".." || /[. ]$|[\\:\x00-\x1f]/.test(s))) {
    throw new Error("Invalid game texture path");
  }
  return match.slice(1);
}

export function isModRoot(root, name, version) {
  if (root === name) return true;
  if (version !== undefined) return root === name + "_" + version;
  return root.startsWith(name + "_") && /^\d+\.\d+\.\d+$/.test(root.slice(name.length + 1));
}

async function archive(path, mod) {
  const {default: yauzl} = await import("yauzl");
  const zip = await promisify(yauzl.open)(path, {lazyEntries: true, autoClose: false, strictFileNames: true});
  try {
    const entries = new Map();
    let selectedRoot;
    if (zip.entryCount > 100000) throw new Error("Archive index too large");
    await new Promise((ok, fail) => {
      zip.on("error", fail).once("end", ok).on("entry", entry => {
        const [root, ...parts] = entry.fileName.split("/");
        if (isModRoot(root, mod) && /\.png$/i.test(entry.fileName)) {
          if (selectedRoot && selectedRoot !== root) return fail(new Error("Multiple mod roots"));
          selectedRoot = root;
          const key = parts.join("/");
          if (entries.has(key)) return fail(new Error("Ambiguous archive entry"));
          entries.set(key, entry);
        }
        zip.readEntry();
      });
      zip.readEntry();
    });
    const digests = new Map();
    async function read(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.uncompressedSize > maxBytes) throw new Error("Texture too large");
      const stream = await promisify(zip.openReadStream.bind(zip))(entry);
      const chunks = [];
      let size = 0;
      for await (const part of stream) {
        size += part.length;
        if (size > maxBytes) throw new Error("Texture too large");
        chunks.push(part);
      }
      return Buffer.concat(chunks);
    }
    return {
      close() {
        digests.clear();
        zip.close();
      },
      read,
      digest(key) {
        if (!entries.has(key)) return Promise.resolve(undefined);
        let pending = digests.get(key);
        if (!pending) {
          pending = read(key).then(
            bytes => bytes ? createHash("sha256").update(bytes).digest("hex") : undefined,
            error => {
              digests.delete(key);
              throw error;
            },
          );
          digests.set(key, pending);
        }
        return pending;
      },
    };
  } catch (error) {
    zip.close();
    throw error;
  }
}

// Only operator-supplied roots are accessible. A prototype never selects its own archive.
export function openSources(roots) {
  const allowed = new Map(Object.entries(roots));
  const archives = new Map();
  const resolvedRoots = new Map();
  const looseDigests = new Map();

  function resolveRoot(mod, root) {
    let pending = resolvedRoots.get(mod);
    if (!pending) {
      pending = realpath(root).catch(error => {
        resolvedRoots.delete(mod);
        throw error;
      });
      resolvedRoots.set(mod, pending);
    }
    return pending;
  }

  async function resolveLooseFile(mod, root, key) {
    const base = await resolveRoot(mod, root);
    try {
      const path = await realpath(resolve(base, key));
      const rel = relative(base, path);
      if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) throw new Error("Escaped mod root");
      const info = await stat(path, {bigint: true});
      if (!info.isFile() || info.size > BigInt(maxBytes)) throw new Error("Invalid texture file");
      return {path, info};
    } catch (error) {
      if (error.code === "ENOENT") return undefined;
      throw error;
    }
  }

  async function readLooseBytes(ref, path) {
    try {
      return await readFile(path);
    } catch (error) {
      if (error.code === "ENOENT") {
        looseDigests.delete(ref);
        return undefined;
      }
      throw error;
    }
  }

  async function readTexture(ref) {
    const [mod, key] = texturePath(ref);
    const root = allowed.get(mod);
    if (!root) return undefined;
    if (root.endsWith(".zip")) {
      if (!archives.has(mod)) archives.set(mod, archive(root, mod));
      return (await archives.get(mod)).read(key);
    }
    const resolved = await resolveLooseFile(mod, root, key);
    if (!resolved) {
      looseDigests.delete(ref);
      return undefined;
    }
    return await readLooseBytes(ref, resolved.path);
  }

  async function digestTexture(ref) {
    const [mod, key] = texturePath(ref);
    const root = allowed.get(mod);
    if (!root) return undefined;
    if (root.endsWith(".zip")) {
      if (!archives.has(mod)) archives.set(mod, archive(root, mod));
      return (await archives.get(mod)).digest(key);
    }
    const resolved = await resolveLooseFile(mod, root, key);
    if (!resolved) {
      looseDigests.delete(ref);
      return undefined;
    }
    const {path, info} = resolved;
    const cached = looseDigests.get(ref);
    if (cached && cached.path === path && cached.dev === info.dev && cached.ino === info.ino
      && cached.size === info.size && cached.mtimeNs === info.mtimeNs && cached.ctimeNs === info.ctimeNs) {
      return cached.digest;
    }
    const bytes = await readLooseBytes(ref, path);
    if (bytes === undefined) return undefined;
    if (bytes.length > maxBytes) throw new Error("Invalid texture file");
    const digest = createHash("sha256").update(bytes).digest("hex");
    looseDigests.set(ref, {
      path, dev: info.dev, ino: info.ino, size: info.size,
      mtimeNs: info.mtimeNs, ctimeNs: info.ctimeNs, digest,
    });
    return digest;
  }

  return {
    readTexture,
    digestTexture,
    async close() {
      for (const entry of await Promise.allSettled(archives.values())) {
        if (entry.status === "fulfilled") entry.value.close();
      }
      archives.clear();
      resolvedRoots.clear();
      looseDigests.clear();
    },
  };
}
