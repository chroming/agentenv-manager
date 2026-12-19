import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { EnvironmentEvent, NativeMcpConnection, SkillInventoryScanResult } from "../shared/types";
import type { AgentEnvPaths } from "./paths";
import { writeAtomic } from "./fileUtils";

const row = z.object({ name: z.string(), fingerprint: z.string() });
const observed = z.object({
  at: z.string(), name: z.string(),
  kind: z.enum(["Instructions", "MCP", "Skills"]),
  action: z.enum(["Added", "Removed", "Changed", "Enabled", "Disabled"])
});
const schema = z.record(z.string(), z.object({
  baseline: z.record(z.string(), z.record(z.string(), row)),
  events: z.array(observed)
}));
type Row = z.infer<typeof row>;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const read = async (path: string) => readFile(path, "utf8").catch(error => {
  if (error.code === "ENOENT") return "";
  throw error;
});

export function createEnvironmentHistory(paths: Pick<AgentEnvPaths, "appDataRoot" | "activationHistoryPath">) {
  const file = join(paths.appDataRoot, "environment-history.json");
  let state: Promise<z.infer<typeof schema>> | undefined;
  let queue = Promise.resolve();
  const load = () => state ??= read(file).then(value => schema.parse(JSON.parse(value || "{}")));
  let unavailable = false;
  let dirty = false;
  let revision = 0;
  // Observations are advisory: never delay discovery or turn failed reads into removals.
  function observe(id: string, kind: z.infer<typeof observed>["kind"], next: Record<string, Row>) {
    const at = new Date().toISOString();
    const ticket = ++revision;
    queue = queue.then(async () => {
      const all = await load();
      const key = hash(id);
      const target = all[key] ?? { baseline: {}, events: [] };
      const previous = target.baseline[kind];
      const changes: z.infer<typeof observed>[] = [];
      if (previous) {
        for (const [key, item] of Object.entries(next)) {
          const old = previous[key];
          if (old?.fingerprint === item.fingerprint && old.name === item.name) continue;
          changes.push({ at, kind, name: item.name, action: !old ? "Added" : kind !== "MCP" ? "Changed"
            : item.fingerprint === "on" ? "Enabled" : "Disabled" });
        }
        for (const [key, item] of Object.entries(previous)) {
          if (!next[key]) changes.push({ at, kind, name: item.name, action: "Removed" });
        }
      }
      if (!previous || changes.length) {
        all[key] = { baseline: { ...target.baseline, [kind]: next }, events: [...changes, ...target.events].slice(0, 100) };
        dirty = true;
      }
      // One atomic write for the entire scan burst, none for an unchanged scan.
      if (ticket !== revision || !dirty) return;
      await writeAtomic(file, JSON.stringify(all), { mode: 0o600 });
      dirty = false;
      unavailable = false;
    }).catch(() => {
      unavailable = true;
      if (!dirty) state = undefined;
    });
  }
  return {
    instructions(id: string, path: string, content: string) {
      observe(id, "Instructions", content ? { [hash(path)]: { name: basename(path), fingerprint: hash(content) } } : {});
    },
    mcp(id: string, rows: NativeMcpConnection[]) {
      observe(id, "MCP", Object.fromEntries(rows.map(item => [hash(JSON.stringify([item.sourcePath, item.name])),
        { name: item.name, fingerprint: item.enabled ? "on" : "off" }])));
    },
    inventory(ids: string[], result: SkillInventoryScanResult) {
      if (result.issues.some(issue => issue.severity === "error" || issue.code.startsWith("unreadable-"))) return;
      for (const id of ids) {
        const rows = result.entries.filter(item => item.foundIn.includes(id));
        if (rows.some(item => !item.contentHash)) continue;
        observe(id, "Skills", Object.fromEntries(rows.map(item => [hash(item.path),
          { name: item.name, fingerprint: hash(item.contentHash + ":" + (item.invocationMode ?? "default")) }])));
      }
    },
    async list(id: string): Promise<EnvironmentEvent[]> {
      await queue;
      if (unavailable) throw new Error("Environment history unavailable. Refresh Agents to retry.");
      const events: EnvironmentEvent[] = [...(await load())[hash(id)]?.events ?? []];
      const lines = (await read(paths.activationHistoryPath)).split("\n");
      for (let i = lines.length - 1; i >= 0 && events.length < 200; i--) {
        if (!lines[i]) continue;
        try {
          const entry = JSON.parse(lines[i]);
          if (entry.targetId !== id || typeof entry.at !== "string") continue;
          if (entry.type === "apply" && typeof entry.profileId === "string") {
            events.push({ at: entry.at, kind: "Profile", action: "Profile applied",
              name: typeof entry.profileName === "string" ? entry.profileName : entry.profileId });
          } else if (entry.type === "stop-managing") {
            events.push({ at: entry.at, kind: "Profile", action: "Stopped managing", name: "" });
          }
        } catch { /* Ignore a partial journal line. */ }
      }
      return events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
    }
  };
}

