import { parentPort } from "node:worker_threads";
import { createRequire } from "node:module";
import { join } from "node:path";

const fs = createRequire(import.meta.url)(process.versions.electron ? "original-fs" : "node:fs");
const generated = /^(?:\.git|node_modules|\.next|\.turbo|\.venv|target|dist|build|coverage|\.cache|__pycache__)$/;

// Native synchronous stats on a dedicated thread avoid a libuv round trip per
// file. Never follow links or inspect file contents, including ASAR archives.
function measure(root) {
  const pending = [{ path: root, output: false }];
  const links = new Set();
  let sizeBytes = 0, allocatedBytes = 0, modified = 0, source = 0;
  let blocksKnown = process.platform !== "win32";
  while (pending.length) {
    const { path, output } = pending.pop();
    if (!fs.lstatSync(path).isDirectory()) throw new Error("Directory replaced");
    for (const name of fs.readdirSync(path)) {
      if (path === root && name === ".git") continue;
      const next = join(path, name);
      const stat = fs.lstatSync(next);
      if (stat.isDirectory()) {
        pending.push({ path: next, output: output || generated.test(name) });
        continue;
      }
      sizeBytes += stat.size;
      modified = Math.max(modified, stat.mtimeMs);
      if (!output && stat.isFile() && !/(?:\.log|\.tmp|\.DS_Store)$/.test(name)) source = Math.max(source, stat.mtimeMs);
      if (stat.nlink > 1) {
        const key = stat.dev + ":" + stat.ino;
        if (links.has(key)) continue;
        links.add(key);
      }
      if (stat.blocks == null) blocksKnown = false;
      else allocatedBytes += stat.blocks * 512;
    }
  }
  return { sizeBytes, ...(blocksKnown && sizeBytes ? { allocatedBytes } : {}),
    modifiedAt: modified ? new Date(modified).toISOString() : undefined,
    sourceAt: source ? new Date(source).toISOString() : undefined };
}

parentPort.on("message", root => {
  try { parentPort.postMessage(measure(root)); }
  catch { parentPort.postMessage(undefined); } // Never report a partial sum.
});
