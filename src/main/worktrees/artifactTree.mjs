import { createHash } from "node:crypto";
import { basename, join } from "node:path";

// Both sides use the real filesystem (never Electron's virtual ASAR directories).
const sensitive = /^(?:\.git|\.hg|\.svn|\.env(?:\..*)?|\.ssh|\.gitmodules|\.npmrc|\.netrc|\.aws|\.gnupg|id_(?:rsa|ed25519|ecdsa)|.*\.(?:pem|key|p12|pfx|sqlite3?|db|kdbx|keystore)|.*\uFFFD.*)$/i;
const identity = info => [info.dev, info.ino, info.mode, info.mtimeNs, info.size].join(":");
export const marker = info => identity(info) + ":" + info.ctimeNs;
const moduleFiles = new Set([".modules.yaml", ".package-lock.json", ".yarn-integrity", ".yarn-state.yml", ".pnpm-workspace-state-v1.json", ".DS_Store"]);

// Measurements can retain directory-local aggregates. Reviews and removal never
// pass a meter: they reject protected entries and always traverse the live tree.
export async function scanArtifact(fs, path, device, signal, collect = false, meter) {
  const hash = createHash("sha256");
  const pending = [path], plan = [];
  const modules = !meter?.shard && basename(path) === "node_modules";
  const python = !meter?.shard && basename(path) === "__pycache__";
  let sizeBytes = 0, estimatedBytes = 0, count = 0, inode = "", manual = false;
  const deadline = performance.now() + 60000;
  const checkLimit = n => {
    if (n <= 500000 && performance.now() <= deadline) return;
    if (!meter) throw new Error("Artifact inspection exceeded the local limits.");
    meter.excluded = true;
  };
  const record = (next, info, stamp) => {
    const linked = info.nlink > 1n && info.isFile();
    plan.push({ next, stamp: linked ? identity(info) : stamp, linked, directory: info.isDirectory(), ino: info.ino });
  };
  while (pending.length) {
    signal?.throwIfAborted();
    const dir = pending.pop();
    if (meter?.joinAt === dir) await meter.join();
    const stat = fs.lstatSync ? fs.lstatSync(dir, { bigint: true }) : await fs.lstat(dir, { bigint: true });
    if (!stat.isDirectory() || stat.dev !== device) return;
    if (dir === path) inode = String(stat.ino);
    const stamp = marker(stat);
    if (collect) record(dir, stat, stamp);
    let part = meter?.prior.get(dir);
    if (!part || part.stamp !== stamp) {
      const names = (fs.readdirSync ? fs.readdirSync(dir) : await fs.readdir(dir)).sort();
      checkLimit(count + names.length + 1);
      const excluded = (names.includes("HEAD") && names.includes("objects") && names.includes("refs")) ||
        names.some(name => sensitive.test(name)) ||
        (python && (dir !== path || !names.length || names.some(name => !name.endsWith(".pyc"))));
      if (excluded && !meter) return;
      part = { stamp, children: [], excluded, size: 0, estimated: 0, manual: false,
        allocated: 0, modified: 0, links: [], count: 1, digest: "" };
      const local = createHash("sha256").update(dir + "\0" + stamp + "\0");
      for (let offset = 0; offset < names.length; offset += 64) {
        signal?.throwIfAborted();
        checkLimit(count + offset);
        const batch = names.slice(offset, offset + 64).map(name => join(dir, name));
        const stats = fs.lstatSync ? batch.map(file => fs.lstatSync(file, { bigint: true })) :
          await Promise.all(batch.map(file => fs.lstat(file, { bigint: true })));
        for (const [i, info] of stats.entries()) {
          const file = batch[i];
          if (info.dev !== device || !(info.isDirectory() || info.isFile() || info.isSymbolicLink())) return;
          if (info.isDirectory()) { part.children.push(file); continue; }
          const fileStamp = marker(info);
          local.update(file + "\0" + fileStamp + "\0");
          if (collect) record(file, info, fileStamp);
          if (modules && dir === path && info.isFile() && !moduleFiles.has(names[offset + i])) part.manual = true;
          part.count++;
          part.size += Number(info.size);
          const blocks = Number(info.blocks) * 512;
          if (info.nlink === 1n) part.estimated += Math.min(Number(info.size), blocks);
          if (meter) {
            part.modified = Math.max(part.modified, Number(info.mtimeNs) / 1e6);
            if (info.nlink > 1n) part.links.push([info.dev + ":" + info.ino, blocks]);
            else part.allocated += blocks;
          }
        }
      }
      part.digest = local.digest("hex");
    }
    // Sorted children and fixed-length digests give the same fingerprint on
    // full and incremental walks, independent of any cached sibling.
    hash.update(part.digest);
    for (const child of part.children) pending.push(child);
    count += part.count;
    checkLimit(count + pending.length);
    manual ||= part.manual;
    sizeBytes += part.size;
    estimatedBytes += part.estimated;
    meter?.include(dir, part);
    if (meter?.split && count >= 4096 && pending.length >= 8) meter.split(pending);
  }
  return { digest: hash.digest("hex"), sizeBytes, estimatedBytes, inode, device: String(device), plan, manual };
}

// Never recursively remove newly arrived files. Process only verified entries;
// rmdir must fail if a build created anything since inspection.
export async function removeReviewed(fs, request) {
  const device = BigInt(request.device);
  if (await fs.realpath(request.path) !== request.path) throw new Error("Generated files changed. Inspect again.");
  const tree = await scanArtifact(fs, request.path, device, undefined, true);
  if (!tree || await fs.realpath(request.path) !== request.path || tree.digest !== request.artifactDigest || tree.inode !== request.inode) {
    throw new Error("Generated files changed. Inspect again.");
  }
  const changed = () => new Error("Generated files changed during cleanup. Check remaining files.");
  const remove = async item => {
    const info = await fs.lstat(item.next, { bigint: true });
    if (info.dev !== device || info.ino !== item.ino) throw changed();
    if (item.directory) {
      if (!info.isDirectory()) throw changed();
      await fs.rmdir(item.next);
    } else {
      if ((item.linked ? identity(info) : marker(info)) !== item.stamp) throw changed();
      await fs.unlink(item.next);
    }
  };
  // Drain files before removing their parents. Bound outstanding filesystem work.
  let files = [];
  for (const item of tree.plan.reverse()) {
    if (!item.directory) files.push(item);
    if (files.length === 32 || item.directory) {
      await Promise.all(files.map(remove));
      files = [];
    }
    if (item.directory) await remove(item);
  }
}
