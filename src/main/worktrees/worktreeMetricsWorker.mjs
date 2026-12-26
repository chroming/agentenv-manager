import { scanArtifact } from "./artifactTree.mjs";
import { parentPort } from "node:worker_threads";
import { createRequire } from "node:module";
import { join } from "node:path";

const fs = createRequire(import.meta.url)(process.versions.electron ? "original-fs" : "node:fs");
const generated = /^(?:\.git|node_modules|\.next|\.turbo|\.venv|target|dist|build|coverage|\.cache|__pycache__)$/;

// Native synchronous stats on a dedicated thread avoid a libuv round trip per
// file. Never follow links or inspect file contents, including ASAR archives.
// Only generated subtrees get short-lived metadata summaries. Keep identity
// stamps for every directory, not all file names, and never follow symlinks.
async function summarize(path, device, old, budget) {
  const directories = [], links = [], prior = new Map();
  let modified = 0, allocated = 0;
  const now = Date.now();
  const reuse = old && now >= old.at && now - old.at < 120000;
  if (reuse) for (const [dir, , part] of old.directories) prior.set(dir, part);
  const meter = {
    prior, excluded: false,
    include(dir, part) {
      allocated += part.allocated;
      modified = Math.max(modified, part.modified);
      for (const link of part.links) links.push(link);
      budget -= 1 + part.links.length;
      if (budget >= 0) directories.push([dir, part.stamp, part]);
    }
  };
  const info = await scanArtifact(fs, path, device, undefined, false, meter);
  return info && { at: reuse ? old.at : now, path, info, directories, modified, allocated, links,
    excluded: meter.excluded || directories.some(([, , part]) => part.excluded), cacheable: budget >= 0 };
}

async function measure({root, prior = []}) {
  const saved = new Map(prior.map(item => [item.path, item]));
  const summaries = [];
  const device = fs.lstatSync(root, { bigint: true }).dev;
  let budget = 16000;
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
        if (!output && generated.test(name) && name !== ".git") {
          const old = saved.get(next);
          const part = await summarize(next, device, old, budget).catch(() => undefined);
          if (part) {
            sizeBytes += part.info.sizeBytes;
            allocatedBytes += part.allocated;
            modified = Math.max(modified, part.modified);
            for (const [key, bytes] of part.links) {
              if (!links.has(key)) { links.add(key); allocatedBytes += bytes; }
            }
            budget -= part.directories.length + part.links.length;
            if (part.cacheable && budget >= 0) summaries.push(part);
            continue;
          }
        }
        pending.push({ path: next, output: output || generated.test(name) });
        continue;
      }
      sizeBytes += stat.size;
      modified = Math.max(modified, stat.mtimeMs);
      if (!output && stat.isFile() && !/(?:\.log|\.tmp|\.DS_Store)$/.test(name)) source = Math.max(source, stat.mtimeMs);
      if (stat.nlink > 1) {
        const exact = fs.lstatSync(next, { bigint: true });
        const key = exact.dev + ":" + exact.ino;
        if (links.has(key)) continue;
        links.add(key);
      }
      if (stat.blocks == null) blocksKnown = false;
      else allocatedBytes += stat.blocks * 512;
    }
  }
  return { summaries, sizeBytes, ...(blocksKnown && sizeBytes ? { allocatedBytes } : {}),
    modifiedAt: modified ? new Date(modified).toISOString() : undefined,
    sourceAt: source ? new Date(source).toISOString() : undefined };
}

parentPort.on("message", async root => {
  try { parentPort.postMessage(await measure(root)); }
  catch { parentPort.postMessage(undefined); } // Never report a partial sum.
});
