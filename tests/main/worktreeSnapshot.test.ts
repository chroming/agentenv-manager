import * as fs from "node:fs/promises";
import { scanArtifact } from "../../src/main/worktrees/artifactTree.mjs";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { WorktreeFileProgress } from "../../src/shared/worktrees";
import { copyWorktreeVerified, fingerprintWorktreeTree, hashWorktreeTree, measureWorktreeTree } from "../../src/main/worktrees/worktreeSnapshot";

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

it("throttles counted fingerprints and flushes exact counts without changing the persisted hash", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-worktree-counted-"));
  roots.push(root);
  await mkdir(join(root, "nested"));
  for (let i = 0; i < 40; i++) await writeFile(join(root, "nested", `${i}`), "hello");
  await writeFile(join(root, ".git"), "gitdir: ignored for this pass");
  await writeFile(join(root, "empty"), "");
  if (process.platform !== "win32") await symlink("missing", join(root, "link"));
  vi.spyOn(performance, "now").mockReturnValue(0);
  const progress = vi.fn();
  const result = await fingerprintWorktreeTree(root, { omitGitFile: true, progress });
  expect(result.hash).toBe(await streamingHash(root, true));
  expect(progress.mock.calls.map(([value]) => value)).toEqual([
    { step: "fingerprinting", filesCounted: 0, bytesCounted: 0 },
    { step: "fingerprinting", filesCounted: process.platform === "win32" ? 41 : 42,
      bytesCounted: 200 + (process.platform === "win32" ? 0 : 7) }
  ]);
});

it("reports bytes while a large file is still being hashed, even with a hostile observer", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-worktree-stream-progress-"));
  roots.push(root);
  await writeFile(join(root, "large"), Buffer.alloc(1024 * 1024, 42));
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now += 75);
  const updates: WorktreeFileProgress[] = [];
  const result = await fingerprintWorktreeTree(root, { progress: (value) => {
    updates.push({ ...value });
    value.bytesCounted = -1;
    throw new Error("observer failed");
  } });
  expect(result.hash).toBe(await streamingHash(root));
  expect(updates.some((value) => value.bytesCounted > 0 && value.bytesCounted < 1024 * 1024 && value.filesCounted === 0)).toBe(true);
  expect(updates.at(-1)).toEqual({ step: "fingerprinting", filesCounted: 1, bytesCounted: 1024 * 1024 });
  expect(updates.every((value, index) => !index || value.bytesCounted >= updates[index - 1].bytesCounted)).toBe(true);
});

it("reports independent copy and verification counts without weakening stale-hash rejection", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-worktree-copy-progress-"));
  roots.push(root);
  const source = join(root, "source");
  await mkdir(source);
  await writeFile(join(source, "large"), Buffer.alloc(256 * 1024, 42));
  await writeFile(join(source, "empty"), "");
  const expected = await hashWorktreeTree(source);
  const updates: WorktreeFileProgress[] = [];
  const progress = (value: WorktreeFileProgress) => { updates.push(value); throw new Error("closed observer"); };
  expect(await copyWorktreeVerified(source, join(root, "copy"), expected, progress)).toBe(expected);
  for (const step of ["copying", "verifying-source", "verifying-backup"] as const) {
    const pass = updates.filter((value) => value.step === step);
    expect(pass[0]).toEqual({ step, filesCounted: 0, bytesCounted: 0 });
    expect(pass.at(-1)).toEqual({ step, filesCounted: 2, bytesCounted: 256 * 1024 });
  }
  expect(updates.some((value) => value.step === "fingerprinting")).toBe(false);
  expect(await hashWorktreeTree(join(root, "copy"))).toBe(expected);
  await writeFile(join(source, "empty"), "changed");
  await expect(copyWorktreeVerified(source, join(root, "stale"), expected, progress)).rejects.toThrow("backup copy could not be verified");
  expect(await readFile(join(source, "empty"), "utf8")).toBe("changed");
});

it("ignores rejected asynchronous observers for empty fingerprints and verified copies", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-worktree-async-observer-"));
  roots.push(root);
  const source = join(root, "source");
  await mkdir(source);
  const progress = vi.fn(async () => { throw new Error("async observer failed"); });
  const expected = await hashWorktreeTree(source);
  expect((await fingerprintWorktreeTree(source, { progress })).hash).toBe(expected);
  expect(await copyWorktreeVerified(source, join(root, "copy"), undefined, progress)).toBe(expected);
  expect(progress).toHaveBeenCalledWith({ step: "fingerprinting", filesCounted: 0, bytesCounted: 0 });
  expect(progress).toHaveBeenCalledWith({ step: "copying", filesCounted: 0, bytesCounted: 0 });
  await new Promise((resolve) => setImmediate(resolve));
});

it("reuses a fresh source hash without weakening the source and destination backup verification", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-worktree-verified-copy-"));
  roots.push(root);
  const source = join(root, "source");
  await mkdir(source);
  await writeFile(join(source, "note"), "reviewed content");
  const hash = await hashWorktreeTree(source);
  expect(await copyWorktreeVerified(source, join(root, "copy"), hash)).toBe(hash);
  expect(await hashWorktreeTree(join(root, "copy"))).toBe(hash);
  await writeFile(join(source, "note"), "external changes");
  await expect(copyWorktreeVerified(source, join(root, "stale-copy"), hash)).rejects.toThrow("backup copy could not be verified");
  expect(await readFile(join(source, "note"), "utf8")).toBe("external changes");
});

it("reports the newest local file mtime, including ignored files but excluding Git metadata and scan time", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-worktree-file-time-"));
  roots.push(root);
  await mkdir(join(root, "cache"));
  const old = new Date("2024-03-10T10:00:00Z");
  const recent = new Date("2025-06-20T12:00:00Z");
  for (const [path, content, date] of [
    ["source.txt", "tracked", old], [".gitignore", "cache/", old],
    ["cache/result.txt", "ignored", recent], [".git", "gitdir: fixture", new Date()]
  ] as const) {
    await writeFile(join(root, path), content);
    await utimes(join(root, path), date, date);
  }
  expect((await measureWorktreeTree(root))?.modifiedAt).toBe(recent.toISOString());
  expect((await fingerprintWorktreeTree(root)).modifiedAt).toBe(recent.toISOString());
  const empty = await mkdtemp(join(tmpdir(), "aem-worktree-no-file-time-"));
  roots.push(empty);
  expect(await measureWorktreeTree(empty)).toEqual({ sizeBytes: 0, modifiedAt: undefined });
});

it("reuses protected directory metrics without sharing cleanup eligibility or counting hardlinks twice", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-metrics-only-"));
  roots.push(root);
  const dir = join(root, "node_modules");
  const source = join(dir, "a", "file");
  await mkdir(join(dir, "a"), { recursive: true });
  await mkdir(join(dir, "b"));
  await writeFile(source, "keep");
  await link(source, join(dir, "b", "alias"));
  await writeFile(join(dir, "b", ".env"), "protected");
  const first = await measureWorktreeTree(root);
  expect(first?.summaries?.[0].excluded).toBe(true);
  expect(first?.sizeBytes).toBe(17);
  if (process.platform !== "win32") {
    expect(first?.allocatedBytes).toBe(((await lstat(source)).blocks + (await lstat(join(dir, "b", ".env"))).blocks) * 512);
  }
  await writeFile(join(dir, "a", "new"), "extra");
  const updated = await measureWorktreeTree(root, undefined, undefined, first!.summaries);
  const fresh = await measureWorktreeTree(root);
  expect(updated?.sizeBytes).toBe(22);
  expect(updated?.allocatedBytes).toBe(fresh?.allocatedBytes);
  expect(updated?.summaries?.[0].info.digest).toBe(fresh?.summaries?.[0].info.digest);
  expect(updated?.summaries?.[0].excluded).toBe(true);
  expect(updated?.summaries?.[0].at).toBe(first?.summaries?.[0].at);
});

it.runIf(process.env.AEM_WORKTREE_BENCH === "1")("retains useful partial records and verifies cross-shard hardlinks", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-shard-"));
  roots.push(root);
  const dir = join(root, "node_modules");
  await mkdir(dir);
  const source = join(dir, "source");
  await writeFile(source, "test");
  for (let i = 0; i < 100; i++) {
    const child = join(dir, "pkg" + i);
    await mkdir(child);
    await Promise.all(Array.from({ length: 100 }, (_, j) =>
      j === 0 ? link(source, join(child, "alias")) : writeFile(join(child, j + ".js"), "test")));
  }
  const full = await measureWorktreeTree(root);
  const live = await scanArtifact(fs, dir, (await lstat(dir, { bigint: true })).dev);
  expect(full?.summaries?.[0].info.digest).toBe(live?.digest);
  expect(full?.sizeBytes).toBe(40004);
  if (process.platform !== "win32") {
    expect(full?.allocatedBytes).toBe((await lstat(source)).blocks * 512 * 9901);
  }
  for (let i = 0; i < 60; i++) {
    await Promise.all(Array.from({ length: 100 }, (_, j) =>
      mkdir(join(dir, "empty-package-" + i + "-" + j))));
  }
  const large = await measureWorktreeTree(root);
  const saved = large!.summaries![0];
  expect(saved.partial).toBe(true);
  expect(saved.bytes).toBeLessThanOrEqual(4 * 1024 * 1024);
  expect(saved.directories.some(([, , record]) => record.count >= 100)).toBe(true);
  await writeFile(join(dir, "pkg4", "added"), "extra");
  const updated = await measureWorktreeTree(root, undefined, undefined, large!.summaries);
  expect(updated?.sizeBytes).toBe(40009);
  expect(updated?.summaries?.[0].info.digest).toBe((await scanArtifact(fs, dir, (await lstat(dir, { bigint: true })).dev))?.digest);
}, 60000);

it("expires generated metrics even when an in-place write leaves directory stamps unchanged", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-generated-"));
  roots.push(root);
  const dir = join(root, "dist");
  await mkdir(dir);
  const output = join(dir, "bundle.js");
  await writeFile(output, "v1");
  const prior = (await measureWorktreeTree(root))!.summaries!;
  expect(prior).toHaveLength(1);
  await writeFile(output, "updated");
  prior[0].at -= 121000;
  expect((await measureWorktreeTree(root, undefined, undefined, prior))?.sizeBytes).toBe(7);
});

it("counts allocated blocks once per hard link and keeps source time separate from build output", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-worktree-blocks-"));
  roots.push(root);
  const src = join(root, "src.txt");
  const out = join(root, "node_modules", "new.js");
  await mkdir(join(root, "node_modules"));
  await writeFile(src, "source");
  await link(src, join(root, "alias"));
  await writeFile(out, "new");
  const before = new Date("2025-05-01T00:00:00Z");
  const after = new Date("2025-06-01T00:00:00Z");
  await utimes(src, before, before);
  await utimes(out, after, after);
  const result = await measureWorktreeTree(root);
  expect(result).toMatchObject({ sizeBytes: 15, sourceAt: before.toISOString(), modifiedAt: after.toISOString() });
  if (process.platform !== "win32") {
    expect(result?.allocatedBytes).toBe(((await lstat(src)).blocks + (await lstat(out)).blocks) * 512);
  }
});

// Original streaming format is the persisted recovery fingerprint contract.
const streamingHash = async (root: string, omitGitFile = false) => {
  const hash = createHash("sha256");
  const walk = async (path: string): Promise<void> => {
    const info = await lstat(path);
    hash.update(relative(root, path).split(sep).join("/") || ".");
    hash.update(`\0${info.mode & 0o777}\0`);
    if (info.isSymbolicLink()) hash.update(`link\0${await readlink(path)}\0`);
    else if (info.isDirectory()) {
      hash.update("dir\0");
      for (const name of (await readdir(path)).sort()) {
        if (path === root && omitGitFile && name === ".git") continue;
        await walk(join(path, name));
      }
    } else {
      hash.update("file\0");
      for await (const part of createReadStream(path)) hash.update(part);
      hash.update("\0");
    }
  };
  await walk(root);
  return hash.digest("hex");
};

it("keeps recovery hashes identical for small/large files, permissions and links while measuring the same pass", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-worktree-hash-"));
  roots.push(root);
  await mkdir(join(root, "nested"));
  await writeFile(join(root, ".git"), "gitdir: fixture\n");
  await writeFile(join(root, "small"), "hello");
  await writeFile(join(root, "nested", "large"), Buffer.alloc(128 * 1024, 42));
  await writeFile(join(root, "nested", "empty"), "");
  await chmod(join(root, "small"), 0o755);
  if (process.platform !== "win32") await symlink("missing", join(root, "broken"));
  for (const omitGitFile of [false, true]) {
    const fingerprint = await fingerprintWorktreeTree(root, { omitGitFile });
    expect(fingerprint.hash).toBe(await streamingHash(root, omitGitFile));
    expect(fingerprint.sizeBytes).toBe(5 + 128 * 1024 + (process.platform === "win32" ? 0 : 7));
    expect(fingerprint.modifiedAt).toMatch(/^\d{4}-/);
    expect(await hashWorktreeTree(root, { omitGitFile })).toBe(fingerprint.hash);
  }
});

it("benchmarks the fingerprint path against streaming every small file", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-worktree-hash-perf-"));
  roots.push(root);
  for (let i = 0; i < 400; i++) await writeFile(join(root, `file-${i}`), "fixture\n".repeat(128));
  const before = performance.now();
  const expected = await streamingHash(root);
  const streamingMs = performance.now() - before;
  const started = performance.now();
  const fingerprint = await fingerprintWorktreeTree(root);
  const fingerprintMs = performance.now() - started;
  expect(fingerprint.hash).toBe(expected);
  expect(fingerprint.sizeBytes).toBe(400 * 1024);
  console.info(`Worktree fingerprint fixture: streaming=${Math.round(streamingMs)}ms combined=${Math.round(fingerprintMs)}ms`);
});
