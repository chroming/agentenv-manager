import { scanArtifact } from "./artifactTree.mjs";
import { availableParallelism } from "node:os";
import { parentPort, Worker } from "node:worker_threads";
import { createRequire } from "node:module";
import { join } from "node:path";

const fs = createRequire(import.meta.url)(process.versions.electron ? "original-fs" : "node:fs");
const generated = /^(?:\.git|node_modules|\.next|\.turbo|\.venv|target|dist|build|coverage|\.cache|__pycache__)$/;

// Each of the two lanes may borrow a helper for the opposite end of its DFS
// stack. The owner still verifies directory stamps and merges in DFS order.
let helper;
function prefetch(paths, device) {
  return new Promise(resolve => {
    const worker = helper ??= new Worker(new URL(import.meta.url), { execArgv: [] });
    const finish = records => {
      worker.off("message", finish);
      worker.off("error", failed);
      worker.off("exit", failed);
      resolve(records);
    };
    const failed = () => { helper = undefined; finish([]); };
    worker.once("message", finish);
    worker.once("error", failed);
    worker.once("exit", failed);
    worker.postMessage({ paths, device });
  });
}

async function readShard(paths, device) {
  const records = [];
  let remaining = 8000;
  const meter = {
    prior: new Map(), shard: true,
    include(dir, part) {
      remaining -= 1 + part.children.length + part.links.length;
      if (remaining < 0) throw new Error("Shard capacity reached");
      records.push([dir, part]);
    }
  };
  for (const dir of paths) {
    // Incomplete prefetch is safe: missing records are read in the owner.
    if (!await scanArtifact(fs, dir, device, undefined, false, meter).catch(() => undefined)) break;
  }
  return records;
}

// Estimate retained bytes, including child paths and inode pairs. Keep high
// stat savings per byte and cap transient records while walking large trees.
function directoryCost(dir, part) {
  let bytes = 640 + dir.length * 2;
  for (const child of part.children) bytes += 32 + child.length * 2;
  for (const [key] of part.links) bytes += 112 + key.length * 2;
  return bytes;
}

// Native synchronous stats on a dedicated thread avoid a libuv round trip per
// file. Never follow links or inspect file contents, including ASAR archives.
// Only generated subtrees get short-lived metadata summaries. Keep identity
// stamps for every directory, not all file names, and never follow symlinks.
async function summarize(path, device, old, budget) {
  const directories = [], links = [], prior = new Map();
  let modified = 0, allocated = 0, bytes = 0, partial = false;
  const compact = () => {
    if (bytes <= budget) return;
    partial = true;
    directories.sort((a, b) => b[2].count / b[2].cost - a[2].count / a[2].cost);
    let used = 0;
    bytes = 0;
    for (const row of directories) {
      if (bytes + row[2].cost > budget) continue;
      bytes += row[2].cost;
      directories[used++] = row;
    }
    directories.length = used;
  };
  const now = Date.now();
  const reuse = old && now >= old.at && now - old.at < 120000;
  if (reuse) for (const [dir, , part] of old.directories) prior.set(dir, part);
  const meter = {
    prior, excluded: false,
    include(dir, part) {
      allocated += part.allocated;
      modified = Math.max(modified, part.modified);
      for (const link of part.links) links.push(link);
      meter.excluded ||= part.excluded;
      part.cost ??= directoryCost(dir, part);
      if (part.cost > budget) { partial = true; return; }
      bytes += part.cost;
      directories.push([dir, part.stamp, part]);
      if (bytes > budget * 2) compact();
    }
  };
  if (!reuse && availableParallelism() >= 4 && !path.endsWith("__pycache__")) {
    meter.split = pending => {
      meter.split = undefined;
      const paths = pending.slice(0, Math.min(4000, pending.length >> 1));
      meter.joinAt = paths.at(-1);
      const work = prefetch(paths, device).catch(() => []);
      meter.join = async () => {
        for (const [dir, part] of await work) prior.set(dir, part);
        meter.join = undefined;
      };
    };
  }
  let info;
  try { info = await scanArtifact(fs, path, device, undefined, false, meter); }
  finally { if (meter.join) await meter.join(); }
  compact();
  return info && { at: reuse ? old.at : now, path, info, directories, modified, allocated, links,
    excluded: meter.excluded, partial, bytes };
}

async function measure({root, prior = []}) {
  const saved = new Map(prior.map(item => [item.path, item]));
  const summaries = [];
  const device = fs.lstatSync(root, { bigint: true }).dev;
  let budget = 4 * 1024 * 1024;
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
            if (part.directories.length) {
              budget -= part.bytes;
              // Aggregated links are needed only for this worktree's total.
              part.links = [];
              summaries.push(part);
            }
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
  if (root.paths) {
    parentPort.postMessage(await readShard(root.paths, root.device).catch(() => []));
    return;
  }
  try { parentPort.postMessage(await measure(root)); }
  catch { parentPort.postMessage(undefined); } // Never report a partial sum.
});
