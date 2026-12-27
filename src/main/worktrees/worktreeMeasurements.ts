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
    for (const item of partitions.get(root)?.values() ?? []) weight -= item.bytes;
    partitions.delete(root);
  }
  function remember(root: string, parts?: DirectorySummary[]) {
    forget(root);
    if (!parts?.length) return;
    partitions.set(root, new Map(parts.map(item => [item.path, item])));
    for (const item of parts) weight += item.bytes;
    while (weight > 32 * 1024 * 1024) {
      const oldest = partitions.keys().next().value!;
      const group = partitions.get(oldest)!;
      const first = group.values().next().value!;
      weight -= first.bytes;
      group.delete(first.path);
      if (!group.size) partitions.delete(oldest);
    }
  }
  let visible = new Set<string>(), selected = new Set<string>(), revision = 0;
  const sizes = new Map<string, number>();
  const rank = (entry: WorktreeEntry) => visible.has(entry.path) ? 0 : selected.has(entry.path) ? 1 :
    entry.state === "kept" || entry.keptReason || entry.repositoryKeptReason ? 4 : sizes.has(entry.path) ? 2 : 3;
  const identity = (row: WorktreeEntry) => JSON.stringify([row.commonDir, row.path, row.head]);
  type Display = Omit<NonNullable<Measurement>, "summaries">;
  let publication = Promise.resolve();
  function createRun(onEarly?: (entry: WorktreeEntry, metrics: Display) => void) {
    const abort = new AbortController();
    const current = () => !abort.signal.aborted;
    const lanes = [createWorktreeMeter(), createWorktreeMeter()];
    const free = [...lanes];
    const pending = new Map<string, WorktreeEntry>();
    const started = new Set<string>();
    const finished = new Map<string, Display | undefined>();
    let snapshot: WorktreeInventory | undefined;
    let lastPublished = performance.now();
    let ordered: WorktreeEntry[] = [], scheduled = -1;
    const stop = () => {
      onEarly = undefined;
      abort.abort();
      for (const lane of lanes) lane.close();
      if (run === session) run = undefined;
    };
    const save = (entry: WorktreeEntry, value?: Display) => {
      if (value) cache.set(entry.path, { at: Date.now(), key: measurementKey(entry), value });
      return { ...entry, sizeBytes: value?.sizeBytes, allocatedBytes: value?.allocatedBytes,
        modifiedAt: value?.modifiedAt, sourceAt: value?.sourceAt, measurementPending: false };
    };
    const flush = () => {
      if (!snapshot || !finished.size) return;
      if ((pending.size || free.length < lanes.length) && performance.now() - lastPublished < 100) return;
      const entries = snapshot.entries.map(row => row.measurementPending && finished.has(identity(row))
        ? save(row, finished.get(identity(row))) : row);
      finished.clear();
      snapshot = { ...snapshot, entries, measuring: entries.some(row => row.measurementPending),
        measurementRevision: (snapshot.measurementRevision ?? 0) + 1 };
      lastPublished = performance.now();
      const updated = snapshot;
      publication = publication.then(async () => { if (current()) await publish(updated, current); }).catch(() => undefined);
    };
    const pump = () => {
      if (!current()) return;
      while (free.length && pending.size) {
        if (scheduled !== revision) {
          scheduled = revision;
          ordered = [...pending.values()].sort((a, b) => rank(a) - rank(b) ||
            (sizes.get(b.path) ?? 0) - (sizes.get(a.path) ?? 0)).reverse();
        }
        const entry = ordered.pop()!;
        const key = identity(entry);
        pending.delete(key);
        started.add(key);
        const lane = free.pop()!;
        void (async () => {
          let value: Measurement;
          try { value = await measureWorktreeTree(entry.path, abort.signal, lane, Array.from(partitions.get(entry.path)?.values() ?? [])); }
          catch { if (!current()) return; }
          if (!current()) return;
          remember(entry.path, value?.summaries);
          if (value) delete value.summaries;
          finished.set(key, value);
          if (value) onEarly?.(entry, value);
          free.push(lane);
          flush();
          pump();
        })();
      }
      if (snapshot && free.length === lanes.length) {
        for (const lane of lanes) lane.close();
        snapshot = undefined;
        pending.clear();
        started.clear();
        ordered = [];
      }
    };
    const session = {
      stop,
      offer(entry: WorktreeEntry) {
        const key = identity(entry);
        if (started.has(key) || pending.has(key)) return;
        pending.set(key, entry);
        scheduled = -1;
        pump();
      },
      prepare(inventory: WorktreeInventory, reuse: boolean): WorktreeInventory {
        // Pause provisional reporting during the asynchronous inventory save.
        onEarly = undefined;
        pending.clear();
        ordered = [];
        scheduled = -1;
        const roots = new Set(inventory.entries.map(row => row.path));
        for (const root of partitions.keys()) if (!roots.has(root)) forget(root);
        const entries = inventory.entries.map(entry => {
          if (entry.main || !entry.exists || entry.state === "unavailable") {
            forget(entry.path);
            return { ...entry, measurementPending: false };
          }
          const prior = cache.get(entry.path);
          const size = prior?.value?.sizeBytes ?? entry.sizeBytes;
          if (size != null) sizes.set(entry.path, size);
          const key = identity(entry);
          if (finished.has(key)) return save(entry, finished.get(key));
          const reusable = reuse && !started.has(key) && !partitions.has(entry.path) && prior?.value && !entry.changes.length &&
            prior.key === measurementKey(entry) && Date.now() - prior.at < 15 * 60_000;
          if (!reusable) cache.delete(entry.path);
          return { ...entry, ...(reusable ? prior.value : {}), measurementPending: !reusable };
        });
        finished.clear();
        return { ...inventory, entries, measuring: entries.some(entry => entry.measurementPending), measurementRevision: 0 };
      },
      start(inventory: WorktreeInventory) {
        snapshot = inventory;
        for (const entry of inventory.entries) {
          if (entry.measurementPending && !started.has(identity(entry))) pending.set(identity(entry), entry);
        }
        flush();
        pump();
      }
    };
    return session;
  }
  let run: ReturnType<typeof createRun> | undefined;
  const cancel = () => run?.stop();
  function begin(reuse: boolean, early?: Parameters<typeof createRun>[0]) {
    cancel();
    sizes.clear();
    if (!reuse) { partitions.clear(); weight = 0; }
    run = createRun(early);
    return run;
  }
  return {
    begin(reuse: boolean, early: NonNullable<Parameters<typeof createRun>[0]>) {
      const session = begin(reuse, early);
      return (entry: WorktreeEntry) => {
        if (run !== session || !entry.inspectionPending || entry.main || !entry.exists) return;
        const last = cache.get(entry.path);
        if (last?.value) sizes.set(entry.path, last.value.sizeBytes);
        if (reuse && last?.value && !partitions.has(entry.path) && Date.now() - last.at < 15 * 60_000) return;
        session.offer(entry);
      };
    },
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
      return item && !item.partial && Date.now() >= item.at && Date.now() - item.at < 120000 ? item : undefined;
    },
    drain: () => publication,
    prepare(inventory: WorktreeInventory, reuse: boolean) {
      return (run ?? begin(reuse)).prepare(inventory, reuse);
    },
    start(inventory: WorktreeInventory) {
      // A mutation may have cancelled this run while the inventory was saved.
      run?.start(inventory);
    }
  };
};
