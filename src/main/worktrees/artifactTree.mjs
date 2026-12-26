import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";

// Both sides use the real filesystem (never Electron's virtual ASAR directories).
const sensitive = /^(?:\.git|\.hg|\.svn|\.env(?:\..*)?|\.ssh|\.gitmodules|\.npmrc|\.netrc|\.aws|\.gnupg|id_(?:rsa|ed25519|ecdsa)|.*\.(?:pem|key|p12|pfx|sqlite3?|db|kdbx|keystore)|.*\uFFFD.*)$/i;
const identity = info => [info.dev, info.ino, info.mode, info.mtimeNs, info.size].join(":");
export const marker = info => identity(info) + ":" + info.ctimeNs;
const moduleFiles = new Set([".modules.yaml", ".package-lock.json", ".yarn-integrity", ".yarn-state.yml", ".pnpm-workspace-state-v1.json", ".DS_Store"]);

export async function scanArtifact(fs, path, device, signal, collect = false, observe) {
  const hash = createHash("sha256");
  const pending = [path], plan = [];
  const modules = basename(path) === "node_modules";
  const python = basename(path) === "__pycache__";
  let sizeBytes = 0, estimatedBytes = 0, count = 0, inode = "", manual = false;
  const deadline = performance.now() + 60000;
  while (pending.length) {
    signal?.throwIfAborted();
    const batch = pending.splice(-64);
    count += batch.length;
    if (count > 500000 || performance.now() > deadline) throw new Error("Artifact inspection exceeded the local limits.");
    const stats = fs.lstatSync ? batch.map(next => fs.lstatSync(next, { bigint: true })) : await Promise.all(batch.map(next => fs.lstat(next, { bigint: true })));
    for (const [i, info] of stats.entries()) {
      const next = batch[i];
      if (info.dev !== device || !(info.isDirectory() || info.isFile() || info.isSymbolicLink())) return;
      if (next === path) {
        if (!info.isDirectory()) return;
        inode = String(info.ino);
      }
      const stamp = marker(info);
      observe?.(next, info, stamp);
      hash.update(next + "\0" + stamp + "\0");
      if (collect) {
        // Removing a sibling hard link changes ctime but not the file data.
        const linked = info.nlink > 1n && info.isFile();
        plan.push({ next, stamp: linked ? identity(info) : stamp, linked, directory: info.isDirectory(), ino: info.ino });
      }
      if (info.isDirectory()) {
        if (python && next !== path) return;
        const children = (fs.readdirSync ? fs.readdirSync(next) : await fs.readdir(next)).sort();
        if ((children.includes("HEAD") && children.includes("objects") && children.includes("refs")) || children.some(child => sensitive.test(child))) return;
        if (python && (!children.length || children.some(child => !child.endsWith(".pyc")))) return;
        if (children.length + pending.length + count > 500000) throw new Error("Artifact inspection exceeded the local limits.");
        for (const child of children) pending.push(join(next, child));
      } else {
        if (modules && dirname(next) === path && info.isFile() && !moduleFiles.has(basename(next))) manual = true;
        sizeBytes += Number(info.size);
        if (info.nlink === 1n) estimatedBytes += Math.min(Number(info.size), Number(info.blocks) * 512);
      }
    }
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
