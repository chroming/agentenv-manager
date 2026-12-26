import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import * as nativeFs from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { GitCommandRunner } from "../skillSources/gitCommandRunner";
import type { ArtifactKind, WorktreeArtifact } from "../../shared/worktrees";
import { removeArtifact } from "./worktreeRemovalProcess";
import { marker, scanArtifact, type DirectorySummary } from "./artifactTree.mjs";

const fs: typeof nativeFs = process.versions.electron ? createRequire(import.meta.url)("original-fs").promises : nativeFs;
const { lstat, realpath, statfs } = fs;

type Rule = [ArtifactKind, string[], string[], boolean?];
const js = ["package.json"];
const gradle = ["build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts"];
const rules = new Map<string, Rule>([
  ["node_modules", ["dependencies", js, [".package-lock.json", ".modules.yaml", ".yarn-integrity", ".yarn-state.yml"]]],
  [".next", ["build", js, ["build-manifest.json", "routes-manifest.json"]]],
  [".nuxt", ["build", js, ["nuxt.d.ts", "nuxt.json"]]],
  [".vite", ["cache", js, ["deps/_metadata.json"]]],
  [".turbo", ["cache", js, ["turbo-build.log", "cache"]]],
  [".pytest_cache", ["cache", [], ["CACHEDIR.TAG"]]],
  [".mypy_cache", ["cache", [], ["CACHEDIR.TAG"]]],
  [".ruff_cache", ["cache", [], ["CACHEDIR.TAG"]]],
  ["__pycache__", ["cache", [], []]],
  [".venv", ["dependencies", [], ["pyvenv.cfg"], true]],
  ["venv", ["dependencies", [], ["pyvenv.cfg"], true]],
  ["target", ["build", ["Cargo.toml", "pom.xml"], [".rustc_info.json", "maven-status"]]],
  [".gradle", ["cache", gradle, ["buildOutputCleanup/cache.properties"]]],
  ["build", ["build", [...js, ...gradle], ["asset-manifest.json", "reports", "kotlin", "generated"], true]],
  ["dist", ["build", js, [".vite/manifest.json", "manifest.json", "index.html"], true]],
  ["out", ["build", js, ["index.html", "_next"], true]],
  ["coverage", ["build", js, ["lcov.info", "coverage-final.json"], true]],
  ["playwright-report", ["build", js, ["index.html"], true]],
  ["Pods", ["dependencies", ["Podfile"], ["Manifest.lock"], true]],
  [".build", ["build", ["Package.swift"], ["workspace-state.json"], true]]
]);

const stat = (path: string) => lstat(path).catch(error => {
  if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
  return undefined;
});
const directoryMarkers = new Set(["cache", "maven-status", "reports", "kotlin", "generated", "_next"]);
const hasMarker = async (base: string, names: string[]) => {
  for (const name of names) {
    const path = join(base, name);
    if (name.includes("/") && !(await stat(dirname(path)))?.isDirectory()) continue;
    const info = await stat(path);
    if (info?.isFile() || (directoryMarkers.has(name) && info?.isDirectory())) return true;
  }
  return !names.length;
};

// Reuse for display only. Trash and permanent removal both verify the full tree.
async function previewInfo(part: DirectorySummary | undefined, device: bigint, signal?: AbortSignal) {
  if (!part || part.info.device !== String(device)) return;
  // Verify parents before their descendants in case a folder became a symlink.
  const levels = new Map<number, typeof part.directories>();
  for (const item of part.directories) {
    const depth = item[0].split(sep).length;
    if (!levels.has(depth)) levels.set(depth, []);
    levels.get(depth)!.push(item);
  }
  for (const level of levels.values()) {
    for (let i = 0; i < level.length; i += 32) {
      signal?.throwIfAborted();
      const matches = await Promise.all(level.slice(i, i + 32).map(async ([path, stamp]) => {
        const info = await lstat(path, { bigint: true }).catch(() => undefined);
        return info?.isDirectory() && marker(info) === stamp;
      }));
      if (!matches.every(Boolean)) return;
    }
  }
  // A protected folder can still have an accurate size, never a cleanup ticket.
  return part.excluded ? null : part.info;
}

type Context = { summary?: (path: string) => DirectorySummary | undefined; runner: GitCommandRunner; protectedPaths: string[] };
export const createArtifactReview = (validate: (common: string, root: string) => Promise<Context>) => {
  const tickets = new Map<string, { common: string; root: string; name: string; digest: string; expires: number }>();
  const inspect = async (common: string, root: string, only?: string, signal?: AbortSignal,
    emit?: (row: WorktreeArtifact) => void, permanent = false, force = false) => {
    signal?.throwIfAborted();
    const { runner, protectedPaths, summary } = await validate(common, root);
    const git = async (...args: string[]) => (await runner.run(["--literal-pathspecs", "-c", "core.fsmonitor=false", ...args],
      { cwd: root, timeoutMs: 8000, signal, maxOutputBytes: 4194304, env: { GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1" } })).stdout;
    const [top, gitDir, ...extra] = (await git("rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir")).trimEnd().split("\n");
    if (await realpath(root) !== root || top !== root || !gitDir || extra.length || await realpath(gitDir) !== common ||
        !(await stat(join(root, ".git")))?.isFile()) throw new Error("Worktree identity changed. Refresh before continuing.");
    const device = (await lstat(root, { bigint: true })).dev;
    // Git enumerates ignored directories without descending into dependency trees.
    const ignored = await git("ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory", ...(only ? ["--", only] : []));
    const rows: WorktreeArtifact[] = [];
    const failures: string[] = [];
    const candidates: string[] = [];
    for (const dir of ignored.split("\0")) {
      signal?.throwIfAborted();
      if (!dir.endsWith("/") || /[\\\u0000-\u001f\uFFFD]/.test(dir)) continue;
      const name = dir.slice(0, -1);
      const parts = name.split("/");
      const leaf = parts.pop()!;
      const rule = rules.get(leaf);
      if (!rule || (only && only !== name) || isAbsolute(name) || parts.some(p => !p || p === "." || p === ".." || rules.has(p))) continue;
      candidates.push(name);
    }
    const cached = !only && !force ? summary : undefined;
    const priority = (name: string) => cached?.(join(root, name))?.info.sizeBytes ?? (name.split("/").at(-1) === "node_modules" ? 1 : 0);
    candidates.sort((a, b) => priority(b) - priority(a));
    // A path may still be present in HEAD after a staged deletion. Check both
    // trees, splitting mixed batches so a single protected path cannot hide peers.
    const eligible = async (names: string[]): Promise<string[]> => {
      signal?.throwIfAborted();
      if ((names.length > 1 && names.join(" ").length > 12000) ||
          await git("ls-tree", "-z", "HEAD", "--", ...names) ||
          await git("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...names)) {
        if (names.length === 1) return [];
        const mid = names.length >> 1;
        return [...await eligible(names.slice(0, mid)), ...await eligible(names.slice(mid))];
      }
      return names;
    };
    for (let i = 0; i < candidates.length; i += 48) {
      const names = await eligible(candidates.slice(i, i + 48));
      for (const name of names) {
        signal?.throwIfAborted();
        const leaf = name.split("/").at(-1)!;
        const rule = rules.get(leaf)!;
        const path = join(root, name);
        const parent = dirname(path);
        try {
          const contains = (a: string, b: string) => {
            const rel = relative(a, b);
            return !rel || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
          };
          if (protectedPaths.some(p => contains(path, p) || contains(p, path))) continue;
          if (!(await stat(path))?.isDirectory() || await realpath(path) !== path) continue;
          if (leaf === "target" && !(
            (await hasMarker(parent, ["Cargo.toml"]) && await hasMarker(path, [".rustc_info.json"])) ||
            (await hasMarker(parent, ["pom.xml"]) && (await stat(join(path, "maven-status")))?.isDirectory())
          )) continue;
          let nested = false;
          for (let p = parent; p !== root; p = dirname(p)) {
            if (dirname(p) === p || await stat(join(p, ".git")) || BigInt((await lstat(p)).dev) !== device) { nested = true; break; }
          }
          const [kind, manifests, markers, manual] = rule;
          if (nested || !await hasMarker(parent, manifests) || !await hasMarker(path, markers)) continue;
          if (only && permanent) {
            const current = await lstat(path, { bigint: true });
            if (current.isDirectory() && current.dev === device)
              return { rows, info: { inode: String(current.ino), device: String(device), digest: undefined } };
            continue;
          }
          const previous = await previewInfo(cached?.(path), device, signal);
          if (previous === null) continue;
          const info = previous ?? await scanArtifact(fs, path, device, signal);
          if (!info || await realpath(path) !== path) continue;
          if (only) return { rows, info };
          const token = randomUUID();
          tickets.set(token, { common, root, name, digest: info.digest, expires: Date.now() + 30 * 60000 });
          const row = { name, kind, recommended: !manual && !info.manual, sizeBytes: info.sizeBytes, estimatedBytes: info.estimatedBytes, token };
          rows.push(row);
          emit?.(row);
        } catch (error) {
          if (only || signal?.aborted) throw error;
          failures.push(name + ": " + String(error));
        }
      }
    }
    if (failures.length) throw new Error(failures.join("\n"));
    return { rows };
  };
  return {
    async preview(common: string, root: string, signal?: AbortSignal, emit?: (row: WorktreeArtifact) => void, force = false) {
      for (const [key, value] of tickets) {
        // Map iteration follows issuance order; live tickets need no repeated scan.
        if (value.expires >= Date.now()) break;
        tickets.delete(key);
      }
      return (await inspect(common, root, undefined, signal, emit, false, force)).rows;
    },
    async trash(token: string, move: (path: string) => Promise<void>, permanent = false) {
      const ticket = tickets.get(token);
      tickets.delete(token);
      if (ticket && ticket.expires >= Date.now()) {
        const { common, root, name, digest } = ticket;
        const path = resolve(root, name);
        const free = async () => statfs(root).then(s => s.bavail * s.bsize).catch(() => undefined);
        const { info } = await inspect(common, root, name, undefined, undefined, permanent);
        if (info && (permanent || info.digest === digest) && await realpath(path) === path && ticket.expires >= Date.now()) {
          if (!permanent) { await move(path); return; }
          const before = await free();
          try {
            await removeArtifact({ path, artifactDigest: digest, device: info.device, inode: info.inode });
          } catch (error) {
            if (error instanceof Error && error.message.startsWith("Generated files changed")) throw error;
            throw new Error("Generated folder deletion did not finish. Recheck " + path, { cause: error });
          }
          const after = await free();
          return before !== undefined && after !== undefined ? after - before : undefined;
        }
      }
      throw new Error("Generated files changed or review expired. Inspect again.");
    }
  };
};
