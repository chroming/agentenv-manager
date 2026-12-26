import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, CircleStop, GitBranch, Maximize2, Minimize2, RefreshCw, Trash2, X } from "lucide-react";
import type { ArtifactKind, WorktreeArtifact, WorktreeEntry } from "../../shared/worktrees";
import { useI18n } from "../i18n";
import { formatBytes } from "../formatBytes";
import { worktreeName } from "../worktreeSort";
import { worktreeEntryKey } from "../worktreeSelection";
import { useModalDialog } from "../hooks/useModalDialog";
import { Button, ChoiceInput, ControlGroup, DiagnosticMessage, DialogBody, DialogFooter, DialogHeader,
  IconButton, InteractiveStatus, ModalFrame, Notice, ResourceDisclosureSection, SearchField, TabBar, TextAction } from "./ui";

export type ArtifactCache = Map<string, { at: number; rows: WorktreeArtifact[] }>;
type Group = { entry: WorktreeEntry; rows: WorktreeArtifact[] };
const all = (list: Group[]) => list.flatMap(g => g.rows);
const size = (rows: WorktreeArtifact[]) => rows.reduce((sum, row) => sum + row.sizeBytes, 0);
const kinds = { all: "All", dependencies: "Dependencies", build: "Build outputs", cache: "Caches" };
const kept = (entry: WorktreeEntry) => !!(entry.keptReason || entry.repositoryKeptReason);
const display = (entry: WorktreeEntry) => worktreeName(entry.path);

export function WorktreeSpaceDialog({ entries, cache, onClose }: {
  entries: WorktreeEntry[]; cache: ArtifactCache; onClose(changed: boolean): void;
}) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [wide, setWide] = useState(false);
  const [kind, setKind] = useState<keyof typeof kinds>("all");
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<Group[]>([]);
  const [expanded, setExpanded] = useState(new Set<string>());
  const [selected, select] = useState(new Set<string>());
  const [errors, setErrors] = useState<string[]>([]);
  const [revision, refresh] = useState(0);
  const [scanning, setScanning] = useState(true);
  const [checked, setChecked] = useState(0);
  const stopScan = useRef(() => {});
  const stop = useRef(false);
  const changed = useRef(false);
  const [stopping, setStopping] = useState(false);
  const [phase, setPhase] = useState<"pick" | "review" | "running" | "done">("pick");
  const [mode, setMode] = useState<"trash" | "permanent">("trash");
  const [active, setActive] = useState("");
  const [failed, setFailed] = useState(new Set<string>());
  const executing = useRef(false);
  const [done, setDone] = useState(new Set<string>());
  const [delta, setDelta] = useState<number>();
  const running = phase === "running";
  const dismiss = () => {
    if (running) return;
    if (phase === "review") setPhase("pick");
    else onClose(changed.current);
  };
  useModalDialog({ open: true, dialogRef, initialFocusRef: closeRef, onDismiss: dismiss, dismissDisabled: running, focusKey: phase });

  useEffect(() => {
    let cancelled = false;
    const jobs = new Map<string, WorktreeEntry>();
    const found = new Map<string, Group>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let completed = 0;
    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      setGroups([...found.values()]);
      setChecked(completed);
    };
    const schedule = () => { timer ??= setTimeout(flush, 80); };
    const publish = (entry: WorktreeEntry, rows: WorktreeArtifact[]) => {
      if (!rows.length || cancelled) return;
      found.set(entry.path, { entry, rows });
      schedule();
    };
    const unsubscribe = window.agentEnv.onArtifactFound?.((id, row) => {
      const entry = jobs.get(id);
      if (entry) publish(entry, [...(found.get(entry.path)?.rows ?? []), row]);
    });
    stopScan.current = () => {
      clearTimeout(timer);
      cancelled = true;
      for (const id of jobs.keys()) void window.agentEnv.cancelArtifactScan(id).catch(() => {});
      jobs.clear();
      unsubscribe?.();
      setScanning(false);
    };
    setScanning(true); setChecked(0); setGroups([]); select(new Set()); setErrors([]);
    let cursor = 0;
    const worker = async () => {
      while (!cancelled && cursor < entries.length) {
        const entry = entries[cursor++];
        const key = worktreeEntryKey(entry);
        const saved = cache.get(key);
        const request = crypto.randomUUID();
        try {
          if (!revision && saved && Date.now() - saved.at < 120000) {
            publish(entry, saved.rows);
          } else {
            jobs.set(request, entry);
            const rows = await window.agentEnv.inspectWorktreeArtifacts(entry.commonDir, entry.path, request, revision > 0);
            if (cancelled) return;
            cache.set(key, { at: Date.now(), rows });
            publish(entry, rows);
          }
        } catch (error) {
          if (!cancelled) setErrors(prev => [...prev, entry.path + ": " + String(error)]);
        } finally {
          jobs.delete(request);
          if (!cancelled) { completed++; schedule(); }
        }
      }
    };
    void Promise.all([worker(), worker()]).then(() => { if (!cancelled) { flush(); setScanning(false); } });
    return () => stopScan.current();
  }, [entries, revision, cache]);

  const picking = phase === "pick";
  const needle = query.trim().toLowerCase();
  const picked = groups.flatMap(({ entry, rows }) => rows.filter(row => selected.has(row.token)).map(row => ({ entry, row })));
  const available = groups.map(({ entry, rows }) => ({ entry, rows: rows.filter(row => picking ?
    (kind === "all" || kind === row.kind) && [entry.repositoryPath, entry.path, row.name].some(s => s.toLowerCase().includes(needle)) :
    selected.has(row.token)) })).filter(group => group.rows.length);
  const repos = new Map<string, Group[]>();
  for (const group of available) {
    const key = group.entry.commonDir;
    if (!repos.has(key)) repos.set(key, []);
    repos.get(key)!.push(group);
  }
  const toggle = (rows: WorktreeArtifact[], add: boolean) => select(prev => {
    const next = new Set(prev);
    for (const row of rows) if (add) next.add(row.token); else next.delete(row.token);
    return next;
  });
  const choose = (rows: WorktreeArtifact[], label: string) => {
    const n = rows.filter(row => selected.has(row.token)).length;
    return <ChoiceInput type="checkbox" alignment="flush" aria-label={label} checked={n === rows.length}
      indeterminate={n > 0 && n < rows.length} onChange={event => toggle(rows, event.currentTarget.checked)} />;
  };
  const recommended = (scope: Group[]) => scope.flatMap(({ entry, rows }) => kept(entry) ? [] : rows.filter(row => row.recommended));
  const begin = (next: typeof mode) => {
    stopScan.current(); setExpanded(new Set()); setMode(next); setPhase("review");
  };
  const run = async () => {
    if (executing.current) return;
    executing.current = true;
    setPhase("running"); setErrors([]);
    const successes = new Set<string>(), failures = new Set<string>();
    let lastPaint = -Infinity;
    let space: number | undefined;
    const progress = (token: string) => {
      setDone(new Set(successes));
      setFailed(new Set(failures));
      setDelta(space);
      setActive(token);
      lastPaint = performance.now();
    };
    for (const { entry, row } of picked) {
      if (stop.current) break;
      if (performance.now() - lastPaint >= 150) progress(row.token);
      cache.delete(worktreeEntryKey(entry));
      changed.current = true;
      try {
        if (mode === "trash") await window.agentEnv.trashWorktreeArtifact(row.token);
        else {
          const bytes = await window.agentEnv.deleteWorktreeArtifact(row.token);
          if (bytes !== undefined) space = (space ?? 0) + bytes;
        }
        successes.add(row.token);
      } catch (error) {
        failures.add(row.token);
        setErrors(prev => [...prev, entry.path + "/" + row.name + ": " + String(error)]);
      }
    }
    progress(""); setPhase("done");
  };
  const title = t("Free up space");
  const permanent = mode === "permanent";
  const total = size(picked.map(item => item.row));
  const current = picked.find(item => item.row.token === active);
  const completedBytes = size(picked.filter(item => done.has(item.row.token)).map(item => item.row));
  const options = (Object.keys(kinds) as Array<ArtifactKind | "all">).map(value => ({ value, label: t(kinds[value]) }));
  const safe = recommended(available);
  const selectedVisible = all(available).filter(row => selected.has(row.token)).length;
  const hidden = selected.size - selectedVisible;
  return <ModalFrame className="ui-dialog-shell worktree-space" size="wide" maximized={wide} dialogRef={dialogRef}
    ariaLabel={title} onDismiss={dismiss} dismissDisabled={running}>
    <DialogHeader title={title} description={t("Keep Worktrees and source files. Review generated folders only.")}
      actions={<ControlGroup>
        {picking && <IconButton variant="ghost" label={t(scanning ? "Stop scanning" : "Refresh")}
          onClick={() => scanning ? stopScan.current() : refresh(n => n + 1)}>{scanning ? <CircleStop /> : <RefreshCw />}</IconButton>}
        <IconButton label={t(wide ? "Restore window size" : "Maximize window")} variant="ghost" onClick={() => setWide(!wide)}>
          {wide ? <Minimize2 /> : <Maximize2 />}</IconButton>
        <IconButton ref={closeRef} label={t("Close")} variant="ghost" disabled={running} onClick={() => onClose(changed.current)}><X /></IconButton>
      </ControlGroup>} />
    <DialogBody>
      {picking && <>
        <div className="space-tools">
          <TabBar<keyof typeof kinds> label={t("Generated folders")} value={kind} options={options} onChange={setKind} />
          <SearchField label={t("Search Worktrees")} placeholder={t("Search")} value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <div className="space-line">
          <InteractiveStatus size="metadata" busy={scanning} label={t("Worktrees") + ": " + checked + "/" + entries.length + " · " + formatBytes(size(all(available)))} />
          <ControlGroup>
            {selected.size > 0 && <TextAction onClick={() => select(new Set())}>{t("Clear selection")}</TextAction>}
            <TextAction title={t("Excludes ignored Worktrees and folders requiring manual review.")} disabled={!safe.length} onClick={() => toggle(safe, true)}>{t("Select recommended")}</TextAction>
          </ControlGroup>
        </div>
        {!available.length && !scanning && <p className="muted">{t("No eligible generated folders found.")}</p>}
      </>}
      {phase === "review" && <Notice tone="warning">{t(permanent ?
        "Entire selected folders, including custom files, will be permanently deleted without a backup." :
        "Entire folders, including custom files, will move to system Trash. Empty it to free space.")}</Notice>}
      {phase === "done" && <div className="space-line" role="status">
        <span>{t(permanent ? "Deleted" : "Moved to system Trash")}: {done.size}/{picked.length} · {formatBytes(completedBytes)}</span>
        {permanent && delta !== undefined ? <span title={t("Other disk activity may affect this number.")}>{t("Free space change")}: {delta < 0 ? "-" : "+"}{formatBytes(Math.abs(delta))}</span>
          : !permanent && done.size > 0 ? t("Empty system Trash to free space.") : null}
      </div>}
      {!!errors.length && <details className="review-technical" open={!picking}>
        <summary>{t("Needs review")} ({errors.length})</summary>
        {errors.map((error, i) => <div className="space-error" key={i}><DiagnosticMessage message={error} /></div>)}
      </details>}
      {[...repos.values()].sort((a,b) => size(all(b)) - size(all(a))).map(list => {
        const repo = list[0].entry;
        const key = repo.commonDir;
        const candidates = recommended(list);
        return <ResourceDisclosureSection key={key} id={key} appearance="list" density="compact" panelScrollOwner="child"
          title={worktreeName(repo.repositoryPath)} toggleLabel={repo.repositoryPath} icon={<GitBranch size={15} />}
          summary={t("Worktrees") + ": " + list.length} summaryTitle={repo.repositoryPath} expanded={!expanded.has(key)}
          onToggle={() => setExpanded(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; })}
          actions={<ControlGroup><span>{formatBytes(size(all(list)))}</span>
            {picking && candidates.length > 0 && choose(candidates, t("Select recommended") + ": " + repo.repositoryPath)}
          </ControlGroup>}>
          {list.sort((a,b) => size(b.rows) - size(a.rows)).map(({entry,rows}) => {
            const presets = rows.filter(row => row.recommended);
            const show = !picking || entries.length === 1 || expanded.has(entry.path) || !!needle;
            return <div className="space-entry" key={entry.path}>
              <div className="space-line">
                {!picking || entries.length === 1 || needle ? <span title={entry.path}>{display(entry)}</span> :
                <TextAction aria-expanded={show} title={entry.path} onClick={() => setExpanded(prev => {
                  const next = new Set(prev);
                  if (next.has(entry.path)) next.delete(entry.path); else next.add(entry.path);
                  return next;
                })}>{show ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{display(entry)}</TextAction>}
                <ControlGroup>
                  {kept(entry) ? <span>{t("Ignored")}</span> : entry.changes.length > 0 && <span>{t("Local changes")}</span>}
                  <span>{formatBytes(size(rows))}</span>
                  {picking && presets.length > 0 && choose(presets, t("Select recommended") + ": " + entry.path)}
                </ControlGroup>
              </div>
              {show && <div className="space-folders">
                {!picking && <div className="deployment-path">{entry.path}</div>}
                {rows.map(row => <label key={row.token} className="space-folder">
                  <span>{row.name}</span><span>{t(kinds[row.kind] ?? "Generated folders")}{picking && !row.recommended && <small> · {t("Manual selection")}</small>}</span>
                  <span>{formatBytes(row.sizeBytes)}</span>
                  {picking ? choose([row], row.name) : phase === "review" ? null :
                    <span>{t(done.has(row.token) ? "Completed" : failed.has(row.token) ? "Failed" : row.token === active ? "Running" : running ? "Waiting" : "Not removed")}</span>}
                </label>)}
              </div>}
            </div>;
          })}
        </ResourceDisclosureSection>;
      })}
    </DialogBody>
    <DialogFooter>
      {running ? <><InteractiveStatus busy label={(done.size + failed.size) + "/" + picked.length + " · " + (current ? display(current.entry) + " / " + current.row.name : "")} />
        <Button disabled={stopping} onClick={() => { stop.current = true; setStopping(true); }}>{t(stopping ? "Stopping..." : "Stop after current")}</Button></>
        : phase === "done" ? <Button variant="primary" onClick={dismiss}>{t("Close")}</Button> : <>
          <span className="space-total">{t("Selected folders")}: {selected.size} · {formatBytes(total)}
            {picking && hidden > 0 && <small>{t("Outside current filter: {{count}}", { count: hidden })}</small>}
            {phase === "review" && permanent && <small>{t("Estimated space freed")}: {formatBytes(picked.reduce((n,{row}) => n + row.estimatedBytes, 0))}</small>}
          </span>
          {picking ? <>
            <Button disabled={!picked.length} onClick={() => begin("trash")} icon={<Trash2 size={15} />}>{t("Move to Trash...")}</Button>
            <Button disabled={!picked.length} variant="danger" onClick={() => begin("permanent")}>{t("Delete permanently...")}</Button>
          </> : <>
            <Button onClick={dismiss}>{t("Back")}</Button>
            <Button variant="danger" onClick={() => void run()}>{t(permanent ? "Delete permanently" : "Move selected folders to system Trash")}</Button>
          </>}
        </>}
    </DialogFooter>
  </ModalFrame>;
}
