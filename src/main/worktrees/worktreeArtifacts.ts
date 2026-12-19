import { createHash, randomUUID } from "node:crypto";
import { lstat, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { GitCommandRunner } from "../skillSources/gitCommandRunner";
import type { WorktreeArtifact } from "../../shared/worktrees";

// Only direct children with both a manifest and a generator-specific marker.
const rules = [
  ["node_modules", "package.json", ".package-lock.json"],
  ["node_modules", "package.json", ".modules.yaml"],
  ["node_modules", "package.json", ".yarn-integrity"],
  [".next", "package.json", "build-manifest.json"],
  [".venv", "pyproject.toml", "pyvenv.cfg"],
  ["target", "Cargo.toml", ".rustc_info.json"]
] as const;

const regular = async (path: string) => (await lstat(path).catch(() => undefined))?.isFile();
export const createArtifactReview = (validate: (common: string, root: string) => Promise<GitCommandRunner>) => {
  const tickets = new Map<string, { common: string; root: string; name: string; digest: string; expires: number }>();
  const inspect = async (common: string, root: string, only?: string) => {
    const runner = await validate(common, root);
    const git = async (...args: string[]) => (await runner.run(["-c", "core.fsmonitor=false", ...args],
      { cwd: root, timeoutMs: 5000, maxOutputBytes: 65536, env: { GIT_OPTIONAL_LOCKS: "0" } })).stdout.trimEnd();
    if (await realpath(root) !== root || await git("rev-parse", "--show-toplevel") !== root ||
        await realpath(await git("rev-parse", "--path-format=absolute", "--git-common-dir")) !== common ||
        !await regular(join(root, ".git"))) throw new Error("Worktree identity changed. Refresh before continuing.");
    const device = (await lstat(root)).dev;
    const found = new Map<string, { sizeBytes: number; digest: string }>();
    for (const [name, manifest, marker] of rules) {
      if ((only && only !== name) || found.has(name)) continue;
      const path = join(root, name);
      if (!await regular(join(root, manifest)) || !(await lstat(path).catch(() => undefined))?.isDirectory() ||
          !await regular(join(path, marker)) || await realpath(path) !== path) continue;
      if (await git("ls-tree", "HEAD", "--", name)) continue;
      if (await git("ls-files", "--cached", "--others", "--exclude-standard", "--", name)) continue;
      if (await git("ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "--", name) !== name + "/") continue;
      const hash = createHash("sha256");
      const pending = [path];
      let sizeBytes = 0, count = 0;
      const deadline = Date.now() + 30000;
      while (pending.length) {
        if (++count > 300000 || Date.now() > deadline) throw new Error("Artifact inspection exceeded the local limits.");
        const next = pending.pop()!;
        const info = await lstat(next, { bigint: true });
        if (info.dev !== BigInt(device) || !(info.isDirectory() || info.isFile() || info.isSymbolicLink())) break;
        hash.update(JSON.stringify([next, String(info.ino), String(info.ctimeNs), String(info.size)]));
        if (info.isDirectory()) {
          const names = (await readdir(next)).sort();
          if (names.some((child) => /^(?:\.git|\.hg|\.svn|\.env(?:\..*)?|\.ssh|\.gitmodules)$/i.test(child))) break;
          for (const child of names) pending.push(join(next, child));
        } else sizeBytes += Number(info.size);
        // Nested links are moved as links, never followed.
        if (!pending.length) found.set(name, { sizeBytes, digest: hash.digest("hex") });
      }
    }
    return found;
  };
  return {
    async preview(common: string, root: string): Promise<WorktreeArtifact[]> {
      const found = await inspect(common, root);
      for (const [key, value] of tickets) if (value.expires < Date.now()) tickets.delete(key);
      return Array.from(found, ([name, { sizeBytes, digest }]) => {
        const token = randomUUID();
        tickets.set(token, { common, root, name, digest, expires: Date.now() + 300000 });
        return { name, sizeBytes, token };
      });
    },
    async trash(token: string, move: (path: string) => Promise<void>) {
      const ticket = tickets.get(token);
      tickets.delete(token);
      if (ticket && ticket.expires >= Date.now()) {
        const { common, root, name, digest } = ticket;
        const path = join(root, name);
        if ((await inspect(common, root, name)).get(name)?.digest === digest && await realpath(path) === path &&
            ticket.expires >= Date.now()) {
          await move(path);
          return;
        }
      }
      throw new Error("Generated files changed or review expired. Inspect again.");
    }
  };
};
