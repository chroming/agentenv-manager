import { createHash } from "node:crypto";
import type { DirectorySummary } from "./artifactTree.mjs";
import type { WorktreeEntry, WorktreeInventory } from "../../shared/worktrees";
import { createWorktreeMeter, measureWorktreeTree } from "./worktreeSnapshot";

type Measurement = Awaited<ReturnType<typeof measureWorktreeTree>>;

// Root mtime alone misses edits in child directories. Invalidate on Git
// changes too, and keep the TTL for ignored output modified in place.
const measurementKey = (row: WorktreeEntry) => createHash("sha256")
  .update(JSON.stringify([row.commonDir, row.head, row.changes, row.ignored])).digest("hex");

export const createWorktreeMeasurements = (
  cache: Map<string, { at: number; key?: string; value: Measurement }>,
  publish: (inventory: WorktreeInventory, current: () => boolean) => Promise<void>
) => {
  // Process-local only. Never include fingerprints or inode tables in inventory IPC.
  const partitions = new Map<string, Map<string, DirectorySummary>>();
  let weight = 0;
  function forget(root: string) {
    for (const item of partitions.get(root)?.values() ?? []) weight -= item.directories.length + item.links.length;
    partitions.delete(root);
  }
  function remember(root: string, parts?: DirectorySummary[]) {
    forget(root);
    if (!parts?.length) return;
    partitions.set(root, new Map(parts.map(item => [item.path, item])));
    for (const item of parts) weight += item.directories.length + item.links.length;
    while (weight > 32000) forget(partitions.keys().next().value!);
  }
  let visible = new Set<string>(), selected = new Set<string>(), revision = 0;
  const sizes = new Map<string, number>();
  const rank = (entry: WorktreeEntry) => visible.has(entry.path) ? 0 : selected.has(entry.path) ? 1 :
    entry.state === "kept" || entry.keptReason || entry.repositoryKeptReason ? 4 : sizes.has(entry.path) ? 2 : 3;
  let controller: AbortController | undefined;
  let publication = Promise.resolve();
  const cancel = () => { controller?.abort(); controller = undefined; };
  return {
    cancel,
    prioritize(paths: string[], picks: string[]) {
      visible = new Set(paths);
      selected = new Set(picks);
      revision++;
    },
    forget,
    clear() { partitions.clear(); weight = 0; sizes.clear(); },
    summary(root: string, path: string) {
      const item = partitions.get(root)?.get(path);
      return item && Date.now() >= item.at && Date.now() - item.at < 120000 ? item : undefined;
    },
    drain: () => publication,
    prepare(inventory: WorktreeInventory, reuse: boolean): WorktreeInventory {
      const roots = new Set(inventory.entries.map(row => row.path));
      for (const root of partitions.keys()) if (!reuse || !roots.has(root)) forget(root);
      sizes.clear();
      const entries = inventory.entries.map((entry) => {
        if (entry.main || !entry.exists || entry.state === "unavailable") {
          forget(entry.path);
          return { ...entry, measurementPending: false };
        }
        const prior = cache.get(entry.path);
        const size = prior?.value?.sizeBytes ?? entry.sizeBytes;
        if (size != null) sizes.set(entry.path, size);
        const reusable = reuse && !partitions.has(entry.path) && prior?.value && !entry.changes.length &&
          prior.key === measurementKey(entry) && Date.now() - prior.at < 15 * 60_000;
        if (!reusable) cache.delete(entry.path);
        return { ...entry, ...(reusable ? prior.value : {}), measurementPending: !reusable };
      });
      return { ...inventory, entries, measuring: entries.some((entry) => entry.measurementPending), measurementRevision: 0 };
    },
    start(inventory: WorktreeInventory) {
      cancel();
      if (!inventory.measuring) return;
      const abort = new AbortController();
      controller = abort;
      const current = () => controller === abort && !abort.signal.aborted;
      let snapshot = inventory, scheduled = -1;
      let lastPublished = performance.now();
      const pending = inventory.entries.filter((entry) => entry.measurementPending);
      // Metrics are optional enrichment; never join this job from Preview or a mutation.
      void Promise.all(Array.from({ length: Math.min(2, pending.length) }, async () => {
        const meter = createWorktreeMeter();
        try {
          while (current() && pending.length) {
            if (scheduled !== revision) {
              scheduled = revision;
              pending.sort((a, b) => rank(a) - rank(b) || (sizes.get(b.path) ?? 0) - (sizes.get(a.path) ?? 0));
            }
            const entry = pending.shift()!;
            let value: Measurement;
            try { value = await measureWorktreeTree(entry.path, abort.signal, meter, Array.from(partitions.get(entry.path)?.values() ?? [])); }
            catch { if (!current()) return; }
            if (!current()) return;
            remember(entry.path, value?.summaries);
            if (value) delete value.summaries;
            if (value) cache.set(entry.path, { at: Date.now(), key: measurementKey(entry), value });
            const entries = snapshot.entries.map((row) => row.path === entry.path && row.commonDir === entry.commonDir
              ? { ...row, sizeBytes: value?.sizeBytes, allocatedBytes: value?.allocatedBytes, modifiedAt: value?.modifiedAt, sourceAt: value?.sourceAt, measurementPending: false } : row);
            snapshot = { ...snapshot, entries, measuring: entries.some((row) => row.measurementPending), measurementRevision: (snapshot.measurementRevision ?? 0) + 1 };
            if (snapshot.measuring && performance.now() - lastPublished < 100) continue;
            lastPublished = performance.now();
            const updated = snapshot;
            publication = publication.then(async () => { if (current()) await publish(updated, current); }).catch(() => undefined);
            await publication;
          }
        } finally { meter.close(); }
      })).finally(() => { if (controller === abort) controller = undefined; }).catch(() => undefined);
    }
  };
};
