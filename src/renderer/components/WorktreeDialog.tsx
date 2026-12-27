import {
  AlertTriangle, ArrowLeft, Check, CircleStop, Clock3, Copy, FolderGit2, GitBranch,
  HardDrive, FolderSearch, History, LoaderCircle, LockKeyhole, Maximize2, Minimize2, Plus,
  RotateCcw, Trash2, X, Eye, EyeOff, Info
} from "lucide-react";
import { Fragment, memo, useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import type {
  WorktreeEntry, WorktreeInventory, WorktreeRecoveryRecord, WorktreeOperationProgress, WorktreeDisposalMode
} from "../../shared/worktrees";
import { canEmptyWorktreeTrashRecord, canSelectWorktreeForCleanup, isAutomaticCleanupCandidate, WORKTREE_REMOVAL_TIMEOUT_MS } from "../../shared/worktrees";
import type { UiState, UiStateUpdate, WorktreeSort } from "../../shared/uiState";
import { WorktreeSpaceDialog, type ArtifactCache } from "./WorktreeSpaceDialog";
import { RelatedConversations, useLocalActivity } from "./WorktreeInsights";
import { lastActivity, sortWorktreeGroups, worktreeGroupMetric, worktreeName } from "../worktreeSort";
import { formatBytes } from "../formatBytes";
import { useModalDialog } from "../hooks/useModalDialog";
import { useI18n } from "../i18n";
import {
  AlignedResourceList, Button, CatalogSortMetric, ChoiceInput, ControlGroup, DetailList,
  DiagnosticMessage, DialogBody, DialogFooter, DialogHeader, EmptyState, IconButton,
  InteractiveStatus, ModalFrame, Notice, OperationStatusBar, PathListPreview, RefreshAction, ResourceRow, SectionLabel,
  Switch, SearchField, SortMenu, TextAction, CatalogToolbar, CatalogFilters, FilterReset, SelectField, ResourceDisclosureSection, ToolbarOverflowMenu, ContextMenu
} from "./ui";
import { AIAnalysisReview } from "./AIAnalysisReview";
import { useSearchDisclosure } from "../hooks/useSearchDisclosure";
import { selectWorktreeManually, worktreeEntryKey as entryKey, type WorktreeSelection } from "../worktreeSelection";
import { worktreeDisplayPath, worktreeRecoveryNote, worktreeStatus } from "../worktreePresentation";
import { applyWorktreePreparation, type WorktreeReviewItem } from "../worktreePreparation";
import { WorktreeSelectionMenu } from "./WorktreeSelectionMenu";
import { WorktreeCleanupReview } from "./WorktreeCleanupReview";

const nameFromPath = worktreeName;
const totalBytes = (values: Array<number | undefined>) =>
  values.some((value) => value === undefined) ? undefined : values.reduce<number>((sum, value) => sum + value!, 0);
type CleanupResult = { path: string; sourcePath?: string; id?: string; cancelled?: boolean; timedOut?: boolean; pendingGitCleanup?: boolean; mode?: WorktreeDisposalMode; error?: string; skipped?: "stopped" | "repository"; verificationWarnings?: string[]; sizeBytes?: number; reclaimedSizeBytes?: number; recoveryNote?: string };

interface WorktreeSortPreference {
  onConversation?(item: import("../../shared/types").ConversationSummary, query: string): void;
  initialPath?: string;
  initialRepository?: string;
  onPathHandled?(): void;
  uiState?: Pick<UiState, "worktreeBaseline" | "worktreeSort" | "worktreeCollapsedRepositories">;
  onUpdateUiState?(update: UiStateUpdate): void;
}

function Reasons({ labels }: { labels: string[] }) {
  return labels.length < 2 ? <span>{labels[0]}</span> :
    <ul className="review-reasons">{[...new Set(labels)].map(label => <li key={label}>{label}</li>)}</ul>;
}

const canInspect = (row: WorktreeEntry) => !row.main && row.exists && !row.locked;
type RowContext = { entry: WorktreeEntry; x: number; y: number; returnFocus: HTMLElement };
type RowActions = {
  review(entry: WorktreeEntry): void;
  trash(entry: WorktreeEntry): void;
  select(entry: WorktreeEntry, checked: boolean): void;
  space(entry: WorktreeEntry): void;
  context(value: RowContext): void;
};

const WorktreeRow = memo(function WorktreeRow({ entry, display, sort, scanning, busy, preparing, checked, generated, actions }: {
  entry: WorktreeEntry; display: WorktreeEntry; sort: WorktreeSort; scanning: boolean; busy: boolean;
  preparing: boolean; checked: boolean; generated?: string; actions: { current: RowActions };
}) {
  const { t } = useI18n();
  const spaceLabel = t("Free up space");
  const status = worktreeStatus(display);
  const labels = display.reasonDetails?.map(reason => t(reason.message, reason.values)) ?? display.reasons.map(reason => t(reason));
  const modifiedMetric = (entry: WorktreeEntry) => sort === "priority" ?
    <CatalogSortMetric dateOnly kind="date" label={t("Worktree activity")} value={lastActivity(entry)}
      detail={t("Local conversation or file change excluding common build folders. Not proof of inactivity.")} /> : <CatalogSortMetric dateOnly kind="date" label={t("Last modified")} value={entry.modifiedAt}
    detail={t("Latest file modification time, excluding .git. Includes ignored files; not the last commit time.")} />;
  return <ResourceRow
    onContextMenu={(event) => { if (busy || (!canInspect(entry) && !canSelectWorktreeForCleanup(entry))) return; event.preventDefault(); actions.current.context({ entry, x: event.clientX, y: event.clientY, returnFocus: event.currentTarget.querySelector<HTMLElement>("button") ?? event.currentTarget }); }}
    density="compact" appearance="plain" icon={entry.locked ? <LockKeyhole size={16} /> : <FolderGit2 size={16} />}
    title={<TextAction title={[entry.path, entry.branch ? `${t("Branch")}: ${entry.branch}` : entry.head].filter(Boolean).join("\n")} onClick={() => actions.current.review(entry)}>{nameFromPath(entry.path)}</TextAction>}
    description={<span className="worktree-dialog__identity" data-worktree-path={entry.path}><span className="selectable" title={entry.path}>{worktreeDisplayPath(entry)}</span>
      {entry.branch && entry.branch !== nameFromPath(entry.path) ? <span title={entry.branch}>{entry.branch}</span> : null}</span>}
    metadata={entry.main ? undefined : <span className="worktree-dialog__metrics">
      {entry.measurementPending && entry.sizeBytes === undefined ? <InteractiveStatus size="metadata" label={t("Measuring size...")} /> : scanning && entry.sizeBytes === undefined ? null : <>
        {modifiedMetric(entry)}
        <ControlGroup density="compact">
          <CatalogSortMetric kind="size" label={t("Size")} value={entry.sizeBytes}
            detail={entry.allocatedBytes === undefined ? undefined : t("Allocated: {{size}}. Shared blocks may not be freed.", { size: formatBytes(entry.allocatedBytes) })} />
          {generated && <IconButton size="compact" variant="ghost" label={spaceLabel + " · " + generated}
            disabled={busy} onClick={() => actions.current.space(entry)}><HardDrive size={14} /></IconButton>}
        </ControlGroup>
      </>}
    </span>}
    state={display.inspectionPending ? <InteractiveStatus size="metadata" busy={scanning} label={t(scanning ? "Checking..." : "Not checked")} /> :
      <InteractiveStatus size="metadata" tone={status.tone} title={labels.join("\n")} reviewLabel={t("Review {{name}}", { name: nameFromPath(entry.path) })} onReview={() => actions.current.review(entry)}
      label={t(status.message, status.values)} />}
    actions={<span className="worktree-dialog__row-action">
      {canSelectWorktreeForCleanup(entry) ? <ChoiceInput
        type="checkbox" alignment="flush" aria-label={t("Select Worktree for review")}
        disabled={Boolean(busy)}
        checked={checked}
        onChange={(event) => actions.current.select(entry, event.currentTarget.checked)}
      /> : null}
    </span>}
    secondaryActions={canSelectWorktreeForCleanup(entry) ? <IconButton label={t("Move to Trash...")}
      variant="ghost" busy={preparing} disabled={Boolean(busy)}
      onClick={() => actions.current.trash(entry)}><Trash2 size={15} /></IconButton> : undefined}
  />;
});

export const WorktreeDialog = ({ open, onClose, presentation = "dialog", initialPath, initialRepository, onPathHandled, onConversation, uiState, onUpdateUiState }: {
  open: boolean; onClose(): void; presentation?: "dialog" | "page";
} & WorktreeSortPreference) => {
  const { t, formatDate } = useI18n();
  const reasonLabels = (entry: WorktreeEntry) => entry.reasonDetails?.map((reason) => t(reason.message, reason.values)) ?? entry.reasons.map((reason) => t(reason));
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const scanRequest = useRef(0);
  const stopCleanup = useRef(false);
  const interruptRemoval = useRef(false);
  const cancellationRequest = useRef("");
  const [stopping, setStopping] = useState(false);
  const [preparationProgress, setPreparationProgress] = useState("");
  const [preparingPath, setPreparingPath] = useState("");
  const operationId = useRef("");
  const [operationProgress, setOperationProgress] = useState<WorktreeOperationProgress>();
  useEffect(() => window.agentEnv.onWorktreeProgress?.((value) => {
    if (value.requestId === operationId.current) {
      setOperationProgress(value);
      if (stopCleanup.current && interruptRemoval.current) void cancelCurrentRemoval();
      if (value.phase === "preparing" && value.total > 1) setPreparationProgress(`${value.completed}/${value.total}`);
      if (value.preparation) setReviewItems((current) => current.map((item) => applyWorktreePreparation(item, value.preparation!)));
    }
  }), []);
  const [spaceEntries, setSpaceEntries] = useState<WorktreeEntry[]>();
  const spaceCache = useRef<ArtifactCache>(new Map());
  const spaceLabel = t("Free up space");
  const [inventory, setInventory] = useState<WorktreeInventory>();
  const [scanning, setScanning] = useState(false);
  const [quietRefresh, setQuietRefresh] = useState(false);
  // Retain status only for presentation. Selection and preview use live rows.
  const checkedRows = useRef(new Map<string, WorktreeEntry>());
  useLayoutEffect(() => {
    if (!inventory) return;
    if (!inventory.scanDelta) checkedRows.current.clear();
    for (const entry of inventory.entries) {
      if (!entry.inspectionPending) checkedRows.current.set(entryKey(entry), entry);
    }
  }, [inventory]);
  const receiving = useRef(false);
  const acceptInventory = (value: WorktreeInventory) => {
    if (value.scanDelta && !receiving.current) return;
    setInventory(current => {
      if (!value.scanDelta) {
        if (!current) return value;
        if (!current.scanDelta && current.scannedAt === value.scannedAt &&
          (current.measurementRevision ?? 0) > (value.measurementRevision ?? 0)) return current;
        // IPC clones the final snapshot, including rows already delivered as deltas.
        const previous = new Map(current.entries.map(row => [entryKey(row), row]));
        return { ...value, entries: value.entries.map(row => {
          const old = previous.get(entryKey(row));
          if (!old) return row;
          if (row.measurementPending && old.head === row.head && old.sizeBytes !== undefined) {
            return { ...row, sizeBytes: old.sizeBytes, allocatedBytes: old.allocatedBytes,
              modifiedAt: old.modifiedAt, sourceAt: old.sourceAt };
          }
          return JSON.stringify(old) === JSON.stringify(row) ? old : row;
        }) };
      }
      // Map replacement keeps the previous position; only a complete result can drop rows.
      const rows = new Map(current?.entries.map(entry => [entryKey(entry), entry]));
      for (const entry of value.entries) {
        const key = entryKey(entry);
        const old = rows.get(key);
        rows.set(key, old && old.head === entry.head && entry.measurementPending !== false ? { ...entry, sizeBytes: old.sizeBytes, allocatedBytes: old.allocatedBytes, modifiedAt: old.modifiedAt, sourceAt: old.sourceAt } : entry);
      }
      return { ...value, scannedAt: current?.scannedAt ?? value.scannedAt, entries: [...rows.values()],
        issues: current?.issues ?? [] };
    });
  };
  useEffect(() => {
    if (!open) return;
    return window.agentEnv.onWorktreeInventoryChanged?.(acceptInventory);
  }, [open]);
  const [recovery, setRecovery] = useState<WorktreeRecoveryRecord[]>([]);
  const trashItems = recovery.filter(canEmptyWorktreeTrashRecord);
  const [recoveryIssues, setRecoveryIssues] = useState<string[]>([]);
  const [restoreWarnings, setRestoreWarnings] = useState<string[]>([]);
  const [recoveryScope, setRecoveryScope] = useState<"trash" | "all">("trash");
  const [view, setView] = useState<"list" | "locations" | "detail" | "confirm" | "results" | "recovery">("list");
  const [openedEntry, setDetail] = useState<WorktreeEntry>();
  const detail = openedEntry && (inventory?.entries.find(row => entryKey(row) === entryKey(openedEntry)) ?? openedEntry);
  const [reviewItems, setReviewItems] = useState<WorktreeReviewItem[]>([]);
  const [disposalMode, setDisposalMode] = useState<WorktreeDisposalMode>("trash");
  const [context, setContext] = useState<RowContext>();
  const [approvedTrash, setApprovedTrash] = useState<string[]>([]);
  const previews = reviewItems.flatMap(({ preview }) =>
    preview && (!preview.trashIdentityChanged || approvedTrash.includes(preview.previewId)) ? [preview] : []);
  const [selected, setSelected] = useState<WorktreeSelection[]>([]);
  const [results, setResults] = useState<CleanupResult[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const cancelCurrentRemoval = async () => {
    const requestId = operationId.current;
    if (!requestId || cancellationRequest.current === requestId) return;
    cancellationRequest.current = requestId;
    try {
      if (!await window.agentEnv.cancelWorktreeRemoval(requestId)) cancellationRequest.current = "";
    } catch (cause) {
      cancellationRequest.current = ""; setStopping(false);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const [maximized, setMaximized] = useState(false);
  const [filter, setFilter] = useState<"all" | "candidate" | "review" | "kept" | "new">("all");
  const [query, setQuery] = useState(initialPath ?? "");
  const [repository, setRepository] = useState(initialRepository);
  useEffect(() => { if (initialPath || initialRepository) onPathHandled?.(); }, [initialPath, initialRepository, onPathHandled]);
  const searchDisclosure = useSearchDisclosure(query);
  const [ignoredExpanded, setIgnoredExpanded] = useState(false);
  const [repositoryFocus, setRepositoryFocus] = useState("");
  const [sort, setSort] = useState<WorktreeSort>(uiState?.worktreeSort ?? "priority");
  const [collapsed, setCollapsed] = useState<string[]>(uiState?.worktreeCollapsedRepositories ?? []);
  const [aiActionsTarget, setAiActionsTarget] = useState<HTMLDivElement | null>(null);
  const [gitDetailsExpanded, setGitDetailsExpanded] = useState(false);
  useEffect(() => setSort(uiState?.worktreeSort ?? "priority"), [uiState?.worktreeSort]);
  const dismissReview = () => { setView("list"); setError(""); setMaximized(false); };
  const dismiss = presentation === "dialog" ? onClose : dismissReview;
  useEffect(() => {
    if (view !== "list" || !repositoryFocus) return;
    const group = [...document.querySelectorAll<HTMLElement>("[data-resource-disclosure-id]")]
      .find((element) => element.dataset.resourceDisclosureId === repositoryFocus);
    group?.scrollIntoView?.({ block: "nearest" });
    group?.querySelector<HTMLButtonElement>(".ui-toolbar-overflow-menu__trigger")?.focus();
    setRepositoryFocus("");
  }, [view, repositoryFocus]);

  useModalDialog({ open: open && !spaceEntries && (presentation === "dialog" || view !== "list"), dialogRef, initialFocusRef: closeRef, focusKey: view, onDismiss: dismiss, dismissDisabled: Boolean(busy) });

  const refresh = async (visible = true, background = false, quiet = false) => {
    setQuietRefresh(quiet);
    if (visible) spaceCache.current.clear();
    const request = ++scanRequest.current;
    if (visible) { setScanning(true); setError(""); }
    receiving.current = visible;
    try {
      const result = await window.agentEnv.inventoryWorktrees(background ? "background" : undefined);
      if (request !== scanRequest.current) return;
      if (!("cancelled" in result)) {
        acceptInventory(result);
        const present = new Map(result.entries.map(entry => [entryKey(entry), entry]));
        setSelected(prev => prev.filter(item => {
          const row = present.get(item.key);
          return row && (item.origin === "manual" ? canSelectWorktreeForCleanup(row) : isAutomaticCleanupCandidate(row));
        }));
      }
      if (!("cancelled" in result)) return result;
    } catch (cause) {
      if (request === scanRequest.current) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (request === scanRequest.current) { receiving.current = false; setScanning(false); }
    }
  };
  useEffect(() => {
    if (!open) return;
    let active = true;
    setView("list");
    void (async () => {
      let quiet = false;
      try {
        const cached = await window.agentEnv.cachedWorktreeInventory();
        if (!active) return;
        if (cached.inventory) { acceptInventory(cached.inventory); quiet = true; }
        if (cached.fresh && !cached.scanning) return;
      } catch { /* A cache read failure must not prevent a real scan. */ }
      if (active) await refresh(true, true, quiet);
    })();
    return () => {
      active = false;
      receiving.current = false;
      ++scanRequest.current;
      stopCleanup.current = true;
      operationId.current = "";
    };
  }, [open]);
  const beginAction = () => {
    if (scanning) void window.agentEnv.cancelWorktreeScan().catch(() => undefined);
    ++scanRequest.current;
    receiving.current = false;
    setScanning(false);
  };

  const activity = useLocalActivity(open, inventory?.scannedAt);
  const [expandedPaths, setExpandedPaths] = useState<{ key: string; paths: string[] }>();
  const detailKey = detail && entryKey(detail);
  const summarized = detail?.changes.some(path => path.startsWith("?? ") && path.endsWith("/"));
  useEffect(() => {
    setExpandedPaths(undefined);
    if (view !== "detail" || !detailKey || !detail || !summarized) return;
    let active = true;
    void window.agentEnv.worktreeChangedPaths?.(detail.commonDir, detail.path)
      .then(paths => { if (active && paths?.length) setExpandedPaths({ key: detailKey, paths }); })
      .catch(() => { /* Keep the directory-level evidence when expansion is unavailable. */ });
    return () => { active = false; };
  }, [view, detailKey, summarized, inventory?.scannedAt]);
  const paths = expandedPaths && expandedPaths.key === detailKey ? expandedPaths.paths : detail?.changes;
  const [commitAt, setCommitAt] = useState<string>();
  useEffect(() => {
    setCommitAt(undefined);
    if (view !== "detail" || !detail?.head || !gitDetailsExpanded) return;
    let active = true;
    void window.agentEnv.worktreeCommitTime?.(detail.commonDir, detail.path, detail.head)
      .then((at) => { if (active) setCommitAt(at); }).catch(() => {});
    return () => { active = false; };
  }, [view, detail?.commonDir, detail?.path, detail?.head, gitDetailsExpanded]);
  const [titles, setTitles] = useState<string[]>([]);
  const baseline = useMemo(() => new Set(uiState?.worktreeBaseline), [uiState?.worktreeBaseline]);
  const scanOrder = useRef(new Map<string, number>());
  const entriesByRepo = useMemo(() => {
    const groups = new Map<string, WorktreeEntry[]>();
    const needle = query.trim().toLocaleLowerCase();
    let scope: string | undefined;
    if (repository) {
      const folder = inventory?.workspaceAliases?.[repository] ?? repository;
      let longest = 0;
      for (const row of inventory?.entries ?? []) {
        for (const root of [row.path, row.repositoryPath]) {
          if (root.length > longest && (root === folder || folder.startsWith(root + "/") || folder.startsWith(root + "\\"))) {
            longest = root.length;
            scope = row.commonDir;
          }
        }
      }
    }
    for (const row of inventory?.entries ?? []) {
      if (repository && row.commonDir !== scope) continue;
      const conversationAt = activity.get(row.path);
      const entry = row.conversationAt === conversationAt ? row : { ...row, conversationAt };
      if (filter === "new" && baseline.has(entryKey(entry))) continue;
      if (entry.main || !entry.exists && entry.pathAvailability !== "unknown") continue;
      if (needle && ![entry.path, entry.repositoryPath, entry.branch ?? ""].some((value) => value.toLocaleLowerCase().includes(needle))) continue;
      if (filter === "candidate" && !isAutomaticCleanupCandidate(entry)) continue;
      if (filter === "review" && (entry.main || entry.keptReason || entry.repositoryKeptReason || entry.state !== "review")) continue;
      if (filter === "kept" && entry.state !== "kept") continue;
      const rows = groups.get(entry.commonDir) ?? [];
      rows.push(entry);
      groups.set(entry.commonDir, rows);
    }
    // Reordering under an open context menu can scroll its anchor out of
    // position and dismiss the menu as the last measurements arrive.
    if (context || (scanning && inventory?.scanDelta)) {
      const rank = (key: string) => scanOrder.current.get(key) ?? Infinity;
      return [...groups].sort(([a], [b]) => rank(a) - rank(b)).map(([key, rows]): [string, WorktreeEntry[]] =>
        [key, rows.sort((a, b) => rank(entryKey(a)) - rank(entryKey(b)))]);
    }
    return sortWorktreeGroups(
      [...groups].filter(([, rows]) => rows.some((entry) => !entry.main)),
      inventory?.measuring && sort === "priority" ? "name" : sort
    ).map(([key, rows]): [string, WorktreeEntry[]] => [key, [...rows].sort((a, b) => Number(a.state === "kept") - Number(b.state === "kept"))])
      .sort((a, b) => Number(a[1].some((entry) => Boolean(entry.repositoryKeptReason))) - Number(b[1].some((entry) => Boolean(entry.repositoryKeptReason))));
  }, [inventory, filter, query, sort, activity, baseline, repository, scanning, context]);

  useEffect(() => {
    const order = new Map<string, number>();
    for (const [repo, entries] of entriesByRepo) {
      order.set(repo, order.size);
      for (const entry of entries) order.set(entryKey(entry), order.size);
    }
    scanOrder.current = order;
  }, [entriesByRepo]);
  const visibleEntries = entriesByRepo.flatMap(([, entries]) => entries);
  const eligibleKeys = new Set(visibleEntries.filter(isAutomaticCleanupCandidate).map(entryKey));
  const selectionIndex = new Map(selected.filter(item => item.origin === "manual" || eligibleKeys.has(item.key))
    .map(value => [value.key, value.origin]));
  const selectedEntries = visibleEntries.filter((entry) => canSelectWorktreeForCleanup(entry) && selectionIndex.has(entryKey(entry)));

  const viewport = useRef(new Set<string>());
  const selectedPaths = selectedEntries.map(entry => entry.path).join("\0");
  const activeList = open && view === "list" && !spaceEntries;
  const observedRows = activeList ? entriesByRepo.flatMap(([common, rows]) =>
    searchDisclosure.expanded(common, !collapsed.includes(common)) ? rows.map(entry => entry.path) : []
  ).join("\0") : "";
  const measuring = Boolean(inventory?.measuring || scanning);
  useEffect(() => {
    if (!open || typeof IntersectionObserver === "undefined") return;
    const visible = viewport.current;
    visible.clear();
    const picks = selectedPaths ? selectedPaths.split("\0").slice(0, 256) : [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = () => {
      if (measuring) void window.agentEnv.prioritizeWorktrees?.([...visible].slice(0, 256), picks).catch(() => {});
    };
    if (!activeList) {
      if (view === "detail" && detail) visible.add(detail.path);
      send();
      return;
    }
    const observer = new IntersectionObserver(records => {
      for (const record of records) {
        const path = (record.target as HTMLElement).dataset.worktreePath!;
        if (record.isIntersecting) visible.add(path);
        else visible.delete(path);
      }
      clearTimeout(timer);
      timer = setTimeout(send, 60);
    });
    document.querySelectorAll(".worktree-dialog__identity[data-worktree-path]").forEach(node => observer.observe(node));
    if (!observedRows) send();
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [open, activeList, observedRows, ignoredExpanded, selectedPaths, view, detailKey, measuring]);
  useEffect(() => {
    if (open && measuring) return () => { void window.agentEnv.prioritizeWorktrees?.([], []).catch(() => {}); };
  }, [open, measuring]);

  const addLocation = async () => {
    beginAction();
    setError("");
    try {
      const path = await window.agentEnv.selectWorktreeScanRoot();
      if (!path) return;
      setBusy("add-location");
      await window.agentEnv.addWorktreeScanRoot(path);
      await refresh(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy("");
    }
  };
  const updateLocation = async (path: string, enabled?: boolean) => {
    beginAction();
    setBusy(path);
    setError("");
    try {
      if (enabled === undefined) await window.agentEnv.removeWorktreeScanRoot(path);
      else await window.agentEnv.setWorktreeBuiltinRoot(path, enabled);
      await refresh(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy("");
    }
  };
  const setKeep = async (entry: WorktreeEntry, days?: number) => {
    beginAction();
    setBusy("keep");
    setError("");
    try {
      await window.agentEnv.setWorktreeKeep(
        entry.commonDir, entry.path, entry.keptReason ? undefined : days ? "until:" + (Date.now() + days * 86400000) : "Kept by user"
      );
      dismissReview();
      await refresh(false, true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy("");
    }
  };
  const setRepositoryKeep = async (commonDir: string, kept: boolean) => {
    beginAction();
    setBusy(commonDir); setError("");
    try {
      await window.agentEnv.setWorktreeRepositoryKeep(commonDir, kept ? undefined : "Kept by user");
      await refresh(false, true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(""); }
  };
  const prepare = async (entries: WorktreeEntry[], mode: "manual" | "selection" | "retry" = "manual", disposal: WorktreeDisposalMode = disposalMode) => {
    if (!entries.length) return;
    setDisposalMode(disposal);
    setBusy("preview");
    setPreparingPath(mode === "selection" ? "" : entries[0].path);
    setError("");
    const items: WorktreeReviewItem[] = entries.map((entry) => ({ entry,
      origin: mode === "retry" ? reviewItems.find((item) => entryKey(item.entry) === entryKey(entry))?.origin ?? "manual"
        : mode === "selection" ? selectionIndex.get(entryKey(entry)) ?? "automatic" : "manual" }));
    setReviewItems((current) => mode === "retry" ? current.map((item) => items.find((replacement) => entryKey(replacement.entry) === entryKey(item.entry)) ?? item) : items);
    setView("confirm");
    operationId.current = crypto.randomUUID();
    setPreparationProgress(`0/${entries.length}`);
    try {
      const requests = items.map(({ entry, origin }) => ({ commonDir: entry.commonDir, path: entry.path, allowDirty: origin === "manual", mode: disposal }));
      const prepared = entries.length > 1 ? await window.agentEnv.previewWorktreeCleanupBatch(requests, operationId.current)
        : [{ path: entries[0].path, preview: await window.agentEnv.previewWorktreeCleanup(requests[0].commonDir, requests[0].path, requests[0].allowDirty, disposal) }];
      setReviewItems((current) => current.map((item) => {
        if (!items.some((requested) => entryKey(requested.entry) === entryKey(item.entry))) return item;
        return applyWorktreePreparation(item, prepared.find((result) => result.path === item.entry.path)
          ?? { path: item.entry.path, error: "Could not prepare" });
      }));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setReviewItems((current) => current.map((item) => items.some((requested) => entryKey(requested.entry) === entryKey(item.entry))
        ? { ...item, preview: undefined, error: message } : item));
    }
    operationId.current = "";
    setPreparationProgress("");
    setPreparingPath("");
    setBusy("");
  };
  const setIntegration = async (entry: WorktreeEntry, ref: string) => {
    beginAction();
    setBusy("integration");
    setError("");
    try {
      await window.agentEnv.setWorktreeIntegrationRef(entry.commonDir, ref || undefined);
      const latest = await refresh(false, true);
      if (latest) setDetail(latest.entries.find((value) => entryKey(value) === entryKey(entry)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setBusy(""); }
  };
  const prepareTrash = async (records: Array<Pick<WorktreeRecoveryRecord, "id" | "path">>, retry = false) => {
    if (!records.length) return;
    const items: WorktreeReviewItem[] = records.map((record) => ({ trashId: record.id, origin: "manual", entry: {
      path: record.path, commonDir: "", repositoryPath: "", main: false, exists: true, detached: true,
      state: "review", changes: [], ignored: [], reasons: [], submodules: false,
      manualReviewAvailable: true, cleanupReviewAvailable: false, headNeedsProtection: false
    } }));
    const update = (current: WorktreeReviewItem[]) => retry ? current.map((item) => items.find((next) => next.trashId === item.trashId) ?? item) : [...items];
    if (!retry) setApprovedTrash([]);
    setError(""); setReviewItems(update); setBusy("preview"); setDisposalMode("permanent"); setView("confirm");
    try {
      for (const [index, record] of records.entries()) {
        try {
          const preview = await window.agentEnv.previewWorktreeTrashDeletion(record.id);
          items[index] = { trashId: record.id, entry: { ...preview.entry, path: record.path }, origin: "manual", preview };
        } catch (cause) { items[index] = { ...items[index], error: cause instanceof Error ? cause.message : String(cause) }; }
        setReviewItems(update);
      }
    } finally { setBusy(""); }
  };
  const clean = async () => {
    if (busy || !previews.length || reviewItems.some((item) => !item.preview && !item.error)) return;
    beginAction();
    stopCleanup.current = false;
    interruptRemoval.current = disposalMode === "permanent";
    cancellationRequest.current = "";
    setStopping(false);
    setBusy("remove");
    setError("");
    const completed: CleanupResult[] = [];
    setResults([]);
    setView("results");
    const stoppedRepositories = new Set<string>();
    for (const preview of previews) {
      if (stopCleanup.current || stoppedRepositories.has(preview.entry.commonDir)) {
        completed.push({ path: preview.entry.path, skipped: stopCleanup.current ? "stopped" : "repository", sizeBytes: preview.entry.sizeBytes });
        setResults([...completed]);
        continue;
      }
      try {
        operationId.current = crypto.randomUUID();
        setOperationProgress(undefined);
        const record = await window.agentEnv.removeWorktree(preview, operationId.current);
        completed.push({ path: record.mode ? record.path : preview.entry.path, sourcePath: preview.entry.path, id: record.id, cancelled: record.cancelled, timedOut: record.timedOut, pendingGitCleanup: record.pendingGitCleanup, mode: record.mode, sizeBytes: record.sourceSizeBytes, reclaimedSizeBytes: record.reclaimedSizeBytes,
          verificationWarnings: record.verificationWarnings, recoveryNote: worktreeRecoveryNote(record) });
        if (record.cancelled) stopCleanup.current = true;
        if (!preview.mode && record.verificationWarnings?.length) stoppedRepositories.add(preview.entry.commonDir);
      } catch (cause) {
        if (!preview.mode) stoppedRepositories.add(preview.entry.commonDir);
        completed.push({ path: preview.entry.path, mode: preview.mode, sizeBytes: preview.entry.sizeBytes, error: cause instanceof Error ? cause.message : String(cause) });
      }
      setResults([...completed]);
    }
    operationId.current = "";
    setSelected([]);
    setView("results");
    const trashOnly = reviewItems.some((item) => item.trashId);
    const cleared = new Set(completed.filter((item) => !item.skipped && item.error === undefined && !item.cancelled && !item.timedOut)
      .map((item) => item.sourcePath ?? item.path));
    if (inventory && !inventory.incomplete && !trashOnly && cleared.size) {
      onUpdateUiState?.({ worktreeBaseline: inventory.entries.filter((row) => !row.main && !cleared.has(row.path)).map(entryKey) });
    }
    // Exact verified removals can leave the list immediately; unrelated repositories need not be rescanned.
    setInventory((current) => current && ({ ...current, measuring: false, entries: current.entries
      .filter((entry) => trashOnly || !cleared.has(entry.path))
      .map((entry) => ({ ...entry, measurementPending: false }))
      .map((entry) => !entry.main && !entry.keptReason &&
        (entry.state === "candidate" || entry.state === "review") && stoppedRepositories.has(entry.commonDir) ? {
        ...entry, state: "review", cleanupReviewAvailable: false,
        reasons: [...entry.reasons, t("Cleanup stopped for this repository. Refresh before continuing.")],
        reasonDetails: [...(entry.reasonDetails ?? entry.reasons.map((message) => ({ message }))), { message: "Cleanup stopped for this repository. Refresh before continuing." }]
      } : entry) }));
    setBusy("");
    setStopping(false);
  };
  const showRecovery = async (scope: "trash" | "all" = recoveryScope) => {
    setBusy("recovery");
    setError("");
    setRestoreWarnings([]);
    try {
      const latest = await window.agentEnv.listWorktreeRecovery(scope);
      setRecoveryScope(scope);
      setRecovery(latest.records);
      setRecoveryIssues(latest.issues);
      setView("recovery");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy("");
    }
  };
  const restore = async (id: string) => {
    setBusy(id);
    setError("");
    setRestoreWarnings([]);
    try {
      const restored = await window.agentEnv.restoreWorktree(id);
      setRestoreWarnings(restored.verificationWarnings ?? []);
      const latest = await window.agentEnv.listWorktreeRecovery(recoveryScope);
      setRecovery(latest.records);
      setRecoveryIssues(latest.issues);
      await refresh(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy("");
    }
  };
  const review = (entry: WorktreeEntry) => {
    setTitles([]); setDetail(entry); setGitDetailsExpanded(false); setError(""); setView("detail");
  };
  const actions: RowActions = {
    review, context: setContext,
    trash: entry => void prepare([entry], "manual", "trash"),
    select: (entry, checked) => setSelected(current => selectWorktreeManually(current, entry, checked)),
    space: entry => setSpaceEntries([entry])
  };
  const rowActions = useRef(actions);
  useLayoutEffect(() => { rowActions.current = actions; });
  if (!open) return null;
  const awaitingSize = (entry: WorktreeEntry) => entry.measurementPending || (scanning && inventory?.scanDelta && entry.sizeBytes === undefined);
  const sizeLabel = (bytes: number | undefined) => bytes === undefined ? t("Unavailable") : formatBytes(bytes);
  const successful = results.filter((result) => result.error === undefined && !result.skipped && !result.cancelled && !result.timedOut);
  const interrupted = results.some((result) => result.cancelled || result.timedOut);
  const timedOut = results.some((result) => result.timedOut);
  const cancelled = results.some((result) => result.cancelled);
  const activePreview = previews[results.length];
  const activePath = reviewItems.find((item) => item.preview?.previewId === activePreview?.previewId)?.entry.path
    ?? activePreview?.entry.path ?? operationProgress?.path ?? "";
  const elapsedSeconds = Math.floor((operationProgress?.elapsedMs ?? 0) / 1000);
  const elapsedLabel = elapsedSeconds > 0 ? `${Math.floor(elapsedSeconds / 60)}:${String(elapsedSeconds % 60).padStart(2, "0")}${disposalMode === "permanent" ? ` / ${WORKTREE_REMOVAL_TIMEOUT_MS / 60_000}:00` : ""}` : "";
  const removalCount = previews.length || (reviewItems.some((item) => item.preview?.trashIdentityChanged) ? 0 : reviewItems.length);
  const removalLabel = disposalMode === "permanent" ? t("Permanently delete {{count}}", { count: removalCount }) : t("Move {{count}} to Trash", { count: removalCount });
  const fileProgress = operationProgress?.fileProgress;
  const fileProgressMessage = fileProgress?.step === "copying"
    ? "{{count}} files found · {{size}} to copy"
    : fileProgress?.step === "verifying-backup" ? "Recovery copy: {{count}} files checked · {{size}} read"
      : fileProgress?.step === "verifying-source" ? "Source: {{count}} files checked · {{size}} read"
        : "{{count}} files checked · {{size}} read";
  const fileProgressDetail = fileProgress ? t(fileProgressMessage, { count: fileProgress.filesCounted, size: formatBytes(fileProgress.bytesCounted) }) : "";

  const title = view === "locations" ? t("Scan locations") : view === "detail" && detail
    ? nameFromPath(detail.path) : view === "confirm" ? (disposalMode === "permanent" ? t("Permanently delete Worktrees?") : t("Move Worktrees to Trash?"))
    : view === "results" ? t("Cleanup results") : view === "recovery" ? t("Trash and recovery") : t("Worktrees");
  const recoveryLabel = (status: WorktreeRecoveryRecord["status"]) => {
    switch (status) {
      case "removed": return t("Removed");
      case "restored": return t("Restored");
      case "unchanged": return t("Unchanged");
      case "prepared": return t("Cleanup interrupted");
      case "restoring": return t("Restore interrupted");
    }
  };
  const openSpace = (scope?: string) => {
    const priority = (row: WorktreeEntry) => viewport.current.has(row.path) ? 0 :
      selectionIndex.has(entryKey(row)) ? 1 : row.state === "kept" ? 3 : 2;
    setSpaceEntries((inventory?.entries ?? [])
      .filter(row => canInspect(row) && (!scope || row.commonDir === scope))
      .sort((a, b) => priority(a) - priority(b) || (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0)));
  };
  const toolbar = <CatalogToolbar aria-label={t("Worktrees")}
        search={<SearchField label={t("Search Worktrees")} placeholder={t("Search")} value={query} onChange={(event) => { setQuery(event.target.value); setSelected([]); }} />}
        controls={<>
          <SortMenu<WorktreeSort> label={t("Sort Worktrees")} value={sort} active={sort !== "priority"}
            options={[
              { value: "priority", label: t("Cleanup priority") },
              { value: "name", label: t("Name") },
              { value: "modified-desc", label: t("Newest modified") },
              { value: "modified-asc", label: t("Oldest modified") },
              { value: "size-desc", label: t("Largest size") },
              { value: "status", label: t("Cleanup status") }
            ]} onChange={(value) => { setSort(value); onUpdateUiState?.({ worktreeSort: value }); }} />
          <CatalogFilters count={Number(filter !== "all") + Number(Boolean(repository))} summary={repository ?? (filter === "new" ? t("New since cleanup") : filter === "candidate" ? t("Automatically selectable") : filter === "review" ? t("Needs review") : t("Excluded"))}>
            {repository && <SelectField label={t("Workspace")} title={repository} value={repository} onChange={() => { setRepository(undefined); setSelected([]); }}>
              <option value={repository}>{repository.split(/[\\/]/).filter(Boolean).at(-1) || repository}</option><option value="">{t("All workspaces")}</option>
            </SelectField>}
            <SelectField label={t("Worktree filter")} value={filter} onChange={(event) => { setFilter(event.currentTarget.value as typeof filter); setSelected([]); }}>
              <option value="all">{t("All")}</option>
              {uiState?.worktreeBaseline && <option value="new">{t("New since cleanup")}</option>}
              <option value="candidate">{t("Automatically selectable")}</option>
              <option value="review">{t("Needs review")}</option>
              <option value="kept">{t("Excluded")}</option>
            </SelectField>
            <FilterReset disabled={filter === "all" && !repository} onReset={() => { setRepository(undefined); setFilter("all"); setSelected([]); }} />
          </CatalogFilters>
        </>} actions={<>
          <IconButton label={spaceLabel} variant="ghost" disabled={!!busy || !inventory?.entries.some(canInspect)}
            onClick={() => openSpace()}><HardDrive size={16} /></IconButton>
          <WorktreeSelectionMenu entries={visibleEntries} selected={selected} onChange={setSelected} scope="view" disabled={Boolean(busy) || !visibleEntries.length} />
          <IconButton label={t("Scan locations")} variant="ghost" disabled={Boolean(busy)} onClick={() => { setError(""); setView("locations"); }} title={inventory?.issues.length ? [t("Some locations could not be fully scanned"), ...inventory.issues].join("\n") : t("Scan locations")}>
            {inventory?.issues.length ? <AlertTriangle size={16} /> : <FolderSearch size={16} />}
          </IconButton>
          <RefreshAction label={t("Refresh Worktrees")} busy={scanning} disabled={Boolean(busy)} onRefresh={() => void refresh()} />
          {scanning ? <IconButton label={t("Stop scanning")} variant="ghost" onClick={() => void window.agentEnv.cancelWorktreeScan()}><CircleStop size={16} /></IconButton> : null}
          <IconButton label={t("Worktree Trash")} variant="ghost" busy={busy === "recovery"} disabled={Boolean(busy)} onClick={() => void showRecovery()}><Trash2 size={16} /></IconButton>
        </>}
      />;
  const failure = error ? <Notice tone="danger" icon={<AlertTriangle size={15} />} role="alert"><DiagnosticMessage message={error} /></Notice> : null;
  const list = <>
          {view === "list" ? failure : null}
          {selectedEntries.length ? <ResourceRow density="compact" appearance="plain" icon={null}
            title={t("{{count}} selected", { count: selectedEntries.length })}
            metadata={<span title={selectedEntries.some(awaitingSize) ? `${t("Selected size")}: ${t("Measuring size...")}` : t("Selected size")}>{busy === "preview" && !preparingPath ? preparationProgress : selectedEntries.some(awaitingSize) ? "…" : sizeLabel(totalBytes(selectedEntries.map((entry) => entry.sizeBytes)))}</span>}
            actions={<ControlGroup density="compact"><Button size="compact" icon={<Trash2 size={15} />} aria-label={`${t("Move to Trash...")} (${selectedEntries.length})`}
              busy={busy === "preview" && !preparingPath && disposalMode === "trash"} disabled={Boolean(busy) || !selectedEntries.length}
              onClick={() => void prepare(selectedEntries, "selection", "trash")}>{t("Move to Trash...")}</Button>
              <Button size="compact" variant="danger" busy={busy === "preview" && !preparingPath && disposalMode === "permanent"} disabled={Boolean(busy)} onClick={() => void prepare(selectedEntries, "selection", "permanent")}>{t("Delete permanently...")}</Button></ControlGroup>} /> : null}
          {scanning && !quietRefresh && !inventory?.entries.length ? <EmptyState icon={<LoaderCircle className="is-spinning" size={25} />} title={t("Scanning Worktrees...")} /> : null}
          {entriesByRepo.length === 0 && (!scanning || quietRefresh) ? <EmptyState icon={<FolderGit2 size={25} />}
            title={filter === "all" ? t("No Worktrees found") : filter === "candidate" ? t("No automatically selectable Worktrees") : filter === "review" ? t("No Worktrees to review") : t("No excluded Worktrees")}
            description={repository ? <TextAction onClick={() => setRepository(undefined)}>{t("All workspaces")}</TextAction> : filter === "all" ? t("Add a scan location to look for local Git working directories.") : undefined} /> : null}
          {[false, true].map((ignored) => {
            const groups = entriesByRepo.filter(([, entries]) => entries.some((entry) => Boolean(entry.repositoryKeptReason)) === ignored);
            const sections = groups.map(([commonDir, entries]) => {
            const kept = entries.some((entry) => Boolean(entry.repositoryKeptReason));
            return <Fragment key={commonDir}>
            <ResourceDisclosureSection className="worktree-dialog__group" id={commonDir}
              appearance="list" density="compact" panelScrollOwner="child" icon={<GitBranch size={15} />}
              title={nameFromPath(entries[0].repositoryPath)} toggleLabel={nameFromPath(entries[0].repositoryPath)}
              summary={kept ? t("Ignored") : String(entries.length)} summaryTitle={entries[0].repositoryPath}
              expanded={searchDisclosure.expanded(commonDir, !collapsed.includes(commonDir))} onToggle={() => searchDisclosure.toggle(commonDir, () => {
                const next = collapsed.includes(commonDir) ? collapsed.filter((key) => key !== commonDir) : [...collapsed, commonDir];
                setCollapsed(next); onUpdateUiState?.({ worktreeCollapsedRepositories: next });
              })} actions={<ControlGroup>
              {scanning && inventory?.scanDelta && entries.some(awaitingSize) ? null : entries.some((entry) => entry.measurementPending) ? <InteractiveStatus size="metadata" busy label={t("Measuring size...")} />
                : <CatalogSortMetric kind="size" label={t("Total size")} value={worktreeGroupMetric(entries, "size-desc")} />}
              <ToolbarOverflowMenu label={t("Repository actions")} menuLabel={t("Repository actions")} busy={busy === commonDir} disabled={Boolean(busy)} items={[
                { id: "space", label: spaceLabel, icon: <HardDrive size={15} />, onSelect: () => openSpace(commonDir) },
                { id: "keep", label: t(kept ? "Stop ignoring repository" : "Ignore repository"), icon: kept ? <Eye size={15} /> : <EyeOff size={15} />, onSelect: () => void setRepositoryKeep(commonDir, kept) }
              ]} />
              {!kept ? <WorktreeSelectionMenu entries={entries} selected={selected} onChange={setSelected} scope="repository" disabled={Boolean(busy)} /> : null}
            </ControlGroup>}>
            <AlignedResourceList actionTrack="compact" className="worktree-dialog__entries worktree-dialog__selectable-entries">
            {entries.map((entry) => {
              const key = entryKey(entry);
              const old = scanning && inventory?.scanDelta && entry.inspectionPending ? checkedRows.current.get(key) : undefined;
              const display = old && old.head === entry.head && old.locked === entry.locked ? old : entry;
              const cached = spaceCache.current.get(entryKey(entry));
              const generated = cached && Date.now() - cached.at < 120000 && cached.rows.length > 0
                ? formatBytes(cached.rows.reduce((sum, row) => sum + row.sizeBytes, 0)) : undefined;
              return <WorktreeRow key={key} entry={entry} display={display} sort={sort}
                scanning={scanning && (Boolean(display.inspectionPending) || entry.sizeBytes === undefined)}
                busy={!!busy} preparing={busy === "preview" && preparingPath === entry.path}
                checked={selectionIndex.has(key)} generated={generated} actions={rowActions} />;
            })}
            </AlignedResourceList>
          </ResourceDisclosureSection></Fragment>; });
            return ignored ? groups.length > 0 ? <ResourceDisclosureSection key="ignored" id="ignored-repositories"
              appearance="list" density="compact" panelScrollOwner="child" muted icon={<EyeOff size={15} />}
              title={t("Ignored repositories")} toggleLabel={t("Ignored repositories")} summary={String(groups.length)}
              expanded={searchDisclosure.expanded("ignored-repositories", ignoredExpanded)}
              onToggle={() => searchDisclosure.toggle("ignored-repositories", () => setIgnoredExpanded((value) => !value))}>
              {sections}
            </ResourceDisclosureSection> : null : <Fragment key="active">{sections}</Fragment>;
          })}
        </>;
  const reviewBody = <div className="worktree-dialog__detail">
        {failure}
        {view === "locations" ? <>
          <p>{t("Only these locations are scanned. Add a folder if a repository is missing.")}</p>
          <ControlGroup><Button size="compact" icon={<Plus size={15} />} busy={busy === "add-location"} disabled={Boolean(busy)} onClick={() => void addLocation()}>{t("Add location")}</Button></ControlGroup>
          {inventory?.issues.length ? <Notice tone="warning" icon={<AlertTriangle size={15} />}><span className="selectable">{inventory.issues.join("\n")}</span></Notice> : null}
          <AlignedResourceList actionTrack="compact" className="worktree-dialog__locations">
            {inventory && [...new Set([...inventory.configuredRoots, ...inventory.builtinRoots, ...inventory.scanRoots])].map(path => {
              const added = inventory.configuredRoots.includes(path);
              const workspace = inventory.workspaceRoots?.includes(path);
              const automatic = inventory.builtinRoots.includes(path);
              const enabled = !inventory.disabledBuiltinRoots?.includes(path);
              return <ResourceRow key={path} density="compact" appearance="plain" icon={<FolderSearch size={16} />}
                title={<span className="selectable" title={path}>{path}</span>}
                description={added ? t("Added location") : workspace || !automatic ? t("From a saved Workspace") : t("Common location")}
                actions={added ? <IconButton label={t("Remove scan location")} variant="ghost" busy={busy === path}
                  disabled={Boolean(busy)} onClick={() => void updateLocation(path)}><X size={15} /></IconButton>
                  : automatic && !workspace ? <Switch label={t("Scan {{path}} automatically", { path })} size="compact"
                    checked={enabled} disabled={Boolean(busy)} onClick={() => void updateLocation(path, !enabled)} /> : undefined} />;
            })}
          </AlignedResourceList>
        </> : null}
        {view === "detail" && detail ? <>
          <DetailList items={[
            { label: t("Folder"), value: detail.path, action: <IconButton label={t("Copy path")} variant="ghost" onClick={() => void window.agentEnv.copyText(detail.path)}><Copy size={15} /></IconButton> },
            { label: t("Local files"), value: detail.sizeBytes === undefined ? t("Unavailable") : formatBytes(detail.sizeBytes) },
            ...(detail.sourceAt && detail.sourceAt !== detail.modifiedAt ? [{ label: t("Files excluding common build folders"), value: formatDate(detail.sourceAt) }] : []),
            ...(detail.keptReason?.startsWith("until:") ? [{ label: t("Ignored until"), value: formatDate(Number(detail.keptReason.slice(6))) }] : []),
            { label: t("Last modified"), value: detail.modifiedAt && Number.isFinite(Date.parse(detail.modifiedAt)) ? formatDate(detail.modifiedAt) : t("Unavailable") }
          ]} />
          {canInspect(detail) && <div><TextAction onClick={() => setSpaceEntries([detail])}>{spaceLabel}</TextAction></div>}
          {onConversation && <RelatedConversations key={detail.path} entry={detail} onConversation={onConversation} onContext={setTitles} />}
          {detail.inspectionPending ? <InteractiveStatus busy={scanning} label={t(scanning ? "Checking..." : "Not checked")} /> : detail.reasons.length ? worktreeStatus(detail).tone === "warning"
            ? <Notice tone="warning" icon={<AlertTriangle size={15} />}><Reasons labels={reasonLabels(detail)} /></Notice>
            : <Reasons labels={reasonLabels(detail)} /> : <p>{t("No local file changes found. Review the purpose of this worktree before removing it.")}</p>}
          {detail.reasonDetails?.filter((reason) => reason.detail).map((reason, index) => <DiagnosticMessage key={index} message={reason.detail!} />)}
          {paths?.length ? <section><SectionLabel as="h4" count={paths.length}>{t("Changed and untracked paths")}</SectionLabel><PathListPreview paths={paths} /></section> : null}
          {detail.ignored.length ? <section><SectionLabel as="h4" count={detail.ignored.length}>{t("Ignored paths")}</SectionLabel><PathListPreview paths={detail.ignored} /></section> : null}
          {!detail.main && detail.exists ? <AIAnalysisReview actionsTarget={aiActionsTarget} subject={{ kind: "worktree", commonDir: detail.commonDir, path: detail.path, ...(titles.length ? { titles } : {}) }} /> : null}
          <ResourceDisclosureSection appearance="list" density="compact" id="worktree-git-details" title={t("Git details")} toggleLabel={t("Git details")}
            expanded={gitDetailsExpanded} onToggle={() => setGitDetailsExpanded((value) => !value)} panelScrollOwner="child">
          <DetailList items={[
            { label: t("Repository"), value: detail.repositoryPath },
            { label: t("Branch"), value: detail.branch ?? (detail.detached ? t("Detached HEAD") : t("Unavailable")) },
            ...(commitAt ? [{ label: t("Last commit"), value: formatDate(commitAt) }] : []),
            { label: "HEAD", value: detail.head ?? t("Unavailable") },
            ...(detail.integration ? [{ label: t("Integration"), value: detail.integration.merged && detail.integration.ref !== `refs/heads/${detail.branch}` ? t("Contained in target") : t("Not confirmed") }] : [])
          ]} />
          {detail.integration ? <SelectField label={t("Integration target")} disabled={Boolean(busy)}
            value={detail.integration.explicit ? detail.integration.ref ?? "" : ""}
            onChange={(event) => void setIntegration(detail, event.currentTarget.value)}>
            <option value="">{!detail.integration.explicit && detail.integration.ref ? t("Automatic: {{ref}}", { ref: detail.integration.ref.replace(/^refs\/(heads|remotes)\//, "") }) : t("Automatic")}</option>
            {[...new Set([...detail.integration.choices, ...(detail.integration.explicit && detail.integration.ref ? [detail.integration.ref] : [])])].map((ref) =>
              <option key={ref} value={ref}>{ref.replace(/^refs\/(heads|remotes)\//, "")}</option>)}
          </SelectField> : null}
          {detail.manualReviewAvailable ? <p>{t("Review whether this work is complete. MR status and squash integration are not verified automatically.")}</p> : null}
          </ResourceDisclosureSection>
        </> : null}
        {view === "confirm" ? <>
          <WorktreeCleanupReview approvedTrash={approvedTrash} onApprove={(id, checked) =>
            setApprovedTrash((current) => checked ? [...current, id] : current.filter((value) => value !== id))}
            items={reviewItems} mode={disposalMode} busy={Boolean(busy)} onRetry={(item) => item.trashId ? void prepareTrash([{ id: item.trashId, path: item.entry.path }], true) : void prepare([item.entry], "retry")} />
        </> : null}
        {view === "results" ? <>
          {cancelled ? <Notice tone="info">{t("Deletion stopped. Deleted files cannot be restored; remaining contents stay in Worktree Trash.")}</Notice> : null}
          {timedOut ? <Notice tone="warning" icon={<Clock3 size={15} />}>{t("Some Worktrees timed out. Their remaining contents stay in Trash and can be retried.")}</Notice> : null}
          {busy !== "remove" || successful.length > 0 ? <DetailList items={[
            { label: t("Removed size"), value: sizeLabel(interrupted ? undefined : totalBytes(successful.map((result) => result.sizeBytes))) },
            { label: t("Estimated space freed"), value: sizeLabel(interrupted ? undefined : totalBytes(successful.map((result) => result.reclaimedSizeBytes))) },
            { label: t(results.some((result) => result.mode) ? "Space retained in Trash" : "Recovery copies retained"), value: sizeLabel(interrupted || results.some((result) => result.error !== undefined) ? undefined : totalBytes(successful.map((result) => result.sizeBytes === undefined || result.reclaimedSizeBytes === undefined ? undefined : Math.max(0, result.sizeBytes - result.reclaimedSizeBytes)))) }
          ]} /> : null}
          {busy === "remove" ? <OperationStatusBar icon={<LoaderCircle className="is-spinning" size={15} />}
            label={stopping && disposalMode === "permanent" ? t("Stopping...") : operationProgress?.phase === "backing-up" ? t("Backing up local files...") : operationProgress?.phase === "verifying" ? t("Verifying removal...") : operationProgress?.phase === "removing" ? disposalMode === "trash" ? t("Moving Worktrees to Trash...") : t("Deleting Worktrees...") : t("Checking selected Worktree...")}
            detail={[`${results.length}/${previews.length} · ${nameFromPath(activePath)}`, elapsedLabel, fileProgressDetail].filter(Boolean).join(" · ")} /> : null}
          <AlignedResourceList actionTrack="compact" className="worktree-dialog__entries worktree-dialog__results">
            {results.map((result) => <ResourceRow key={result.id ?? result.path} density="compact" appearance="plain" icon={result.timedOut ? <Clock3 size={16} /> : result.cancelled ? <CircleStop size={16} /> : result.error !== undefined || result.skipped || result.verificationWarnings?.length ? <AlertTriangle size={16} /> : <Check size={16} />}
              title={nameFromPath(result.path)} description={<span className="selectable">{result.path}</span>}
              metadata={<CatalogSortMetric kind="size" label={t("Size")} value={result.sizeBytes} />}
              state={<InteractiveStatus size="metadata" statusKind={result.error !== undefined ? "error" : result.timedOut ? "warning" : result.skipped || result.cancelled ? "neutral" : result.verificationWarnings?.length ? "warning" : "success"}
                label={result.cancelled ? t("Stopped") : result.timedOut ? t("Timed out") : result.skipped ? t("Not run") : result.error !== undefined ? t("Failed") : result.pendingGitCleanup ? (result.mode === "trash" ? t("Moved · Git cleanup pending") : t("Deleted · Git cleanup pending")) : result.mode === "trash" ? t("Moved to Trash") : result.mode === "permanent" ? t("Deleted") : result.verificationWarnings?.length ? t("Removed; needs review") : t("Removed")} />}
              actions={result.pendingGitCleanup && result.id ? <IconButton label={t("Retry cleanup")} disabled={Boolean(busy)} onClick={() => void prepareTrash([{ id: result.id!, path: result.path }])}><RotateCcw size={15} /></IconButton> : undefined} />)}
          </AlignedResourceList>
          {successful.some((result) => result.mode === "trash") ? <p>{t("Items in Trash still use disk space until permanently deleted.")}</p> : null}
          {previews.some((preview) => !preview.mode && preview.backupRequired && successful.some((result) => result.path === preview.entry.path)) ? <p>{t("Recovery copies are retained. Their size is excluded from estimated space freed.")}</p> : null}
          {results.filter((result) => result.error !== undefined).map((result) => <Notice key={result.path} tone="danger" icon={<AlertTriangle size={15} />}><span className="selectable">{result.path}</span><DiagnosticMessage message={result.error!} /></Notice>)}
          {results.flatMap((result) => result.verificationWarnings?.map((warning) => <Notice key={`${result.path}:${warning}`} tone="warning" icon={<AlertTriangle size={15} />}><span className="selectable">{result.path}</span><DiagnosticMessage message={t(warning)} /></Notice>) ?? [])}
          {results.filter((result) => result.recoveryNote).map((result) => <Notice key={`recovery:${result.path}`} tone="info" icon={<Info size={15} />}><span className="selectable">{result.path}</span>{t(result.recoveryNote!)}</Notice>)}
          {results.some((result) => result.skipped === "repository") ? <Notice tone="warning" icon={<AlertTriangle size={15} />}>{t("Remaining Worktrees in the affected repository were not removed. Refresh and review that repository before continuing.")}</Notice> : null}
          {!interrupted && results.some((result) => result.skipped === "stopped") ? <Notice tone="info">{t("Cleanup stopped. Remaining Worktrees were not changed.")}</Notice> : null}
        </> : null}
        {view === "recovery" ? <>
          {restoreWarnings.map((warning) => <Notice key={warning} tone="warning" title={t("Restored")} icon={<AlertTriangle size={15} />}><DiagnosticMessage message={t(warning)} /></Notice>)}
          {recoveryIssues.length ? <Notice tone="warning" icon={<AlertTriangle size={15} />}>
            {t("Some recovery records need review")}
            <span className="selectable">{recoveryIssues.join("\n")}</span>
          </Notice> : null}
          {recovery.some((item) => item.status === "prepared" && !item.mode) ? <Notice tone="warning" icon={<AlertTriangle size={15} />}>
            {t("An interrupted cleanup needs a check of its original folder and Git registration. Restore is unavailable until the removal is verified.")}
          </Notice> : null}
          {trashItems.length ? <DetailList items={[
            { label: t("Items in Trash"), value: String(trashItems.length) },
            { label: t("Space retained in Trash"), value: sizeLabel(totalBytes(trashItems.map((item) => item.disposalIncomplete ? undefined : item.sourceSizeBytes))) }
          ]} /> : null}
          {recovery.length === 0 ? <EmptyState icon={<History size={25} />} title={recoveryScope === "trash" ? t("Trash is empty") : t("No Worktree recovery points")} /> : null}
          <AlignedResourceList className="worktree-dialog__recovery">
          {recovery.map((item) => <ResourceRow key={item.id} density="compact" appearance="plain" icon={item.mode ? <Trash2 size={16} /> : <History size={16} />} title={nameFromPath(item.path)} description={<span className="selectable">{item.path}</span>} metadata={<span className="worktree-dialog__metrics"><span>{formatDate(item.createdAt)}</span><span title={item.mode ? t("Space retained in Trash") : t("Recovery copies retained")}>{item.mode || item.backupHash ? sizeLabel(item.pendingGitCleanup ? 0 : item.sourceSizeBytes) : t("Commits retained")}</span></span>} state={<InteractiveStatus size="metadata" statusKind={item.status === "prepared" || item.status === "restoring" || item.pendingGitCleanup || item.disposalIncomplete ? "warning" : item.status === "restored" ? "success" : "neutral"} label={item.pendingGitCleanup ? t("Registration cleanup pending") : item.disposalIncomplete ? item.mode === "trash" ? t("Move incomplete") : t("Deletion incomplete") : item.mode === "trash" && item.status === "removed" ? t("In Trash") : recoveryLabel(item.status)} icon={worktreeRecoveryNote(item) ? <Info size={14} /> : undefined} title={worktreeRecoveryNote(item) ? t(worktreeRecoveryNote(item)!) : undefined} />} actions={<ControlGroup density="compact">
            <IconButton label={item.retainedPath ? t("Copy Trash location") : t("Copy path")} variant="ghost" onClick={() => void window.agentEnv.copyText(item.retainedPath ?? item.path)}><Copy size={15} /></IconButton>
            {item.status === "restored" || item.status === "unchanged" || (item.status === "prepared" && !item.mode) || item.mode === "permanent" ? null : <Button size="compact" icon={<RotateCcw size={14} />} busy={busy === item.id} disabled={Boolean(busy)} onClick={() => void restore(item.id)}>{t("Restore")}</Button>}
            {canEmptyWorktreeTrashRecord(item) || item.mode && item.pendingGitCleanup && item.status === "removed" ? <IconButton label={t(item.pendingGitCleanup ? "Retry cleanup" : "Delete permanently...")} variant="ghost" disabled={Boolean(busy)} onClick={() => void prepareTrash([item])}>{item.pendingGitCleanup ? <RotateCcw size={15} /> : <Trash2 size={15} />}</IconButton> : null}
          </ControlGroup>} />)}
          </AlignedResourceList>
        </> : null}
      </div>;
  const footer = <DialogFooter>
        {view === "results" && busy === "remove" ? <IconButton label={disposalMode === "permanent" ? t("Stop") : t("Stop after current")} variant="ghost" disabled={stopping}
          onClick={() => { stopCleanup.current = true; setStopping(true); if (disposalMode === "permanent") void cancelCurrentRemoval(); }}><CircleStop size={16} /></IconButton> : null}
        {view === "results" && stopping && disposalMode !== "permanent" ? <span role="status">{t("Finishing the current Worktree before stopping...")}</span> : null}
        {view === "confirm" ? <>
          <Button disabled={Boolean(busy)} onClick={dismissReview}>{t("Cancel")}</Button>
          <Button variant="danger" icon={<Trash2 size={15} />} busy={busy === "preview" || busy === "remove"} disabled={Boolean(busy) || !previews.length || reviewItems.some((item) => !item.preview && !item.error)} onClick={() => void clean()}>{removalLabel}</Button>
        </> : view === "detail" && detail ? <>
          <ControlGroup ref={setAiActionsTarget} />
          {detail.repositoryKeptReason ? <ControlGroup><InteractiveStatus size="metadata" label={t("Repository ignored")} />
            <TextAction disabled={Boolean(busy)} onClick={() => { setQuery(""); setFilter("all"); setIgnoredExpanded(true); setRepositoryFocus(detail.commonDir); dismissReview(); }}>{t("View repository")}</TextAction></ControlGroup>
            : !detail.main ? <ControlGroup>{!detail.keptReason && <ToolbarOverflowMenu label={t("Ignore temporarily")} menuLabel={t("Ignore temporarily")} disabled={Boolean(busy)}
              items={[7, 30].map((days) => ({ id: String(days), label: t("Ignore for {{days}} days", { days }), icon: <Clock3 size={15} />, onSelect: () => void setKeep(detail, days) }))} />}
              <Button busy={busy === "keep"} disabled={Boolean(busy)} onClick={() => void setKeep(detail)}>{detail.keptReason ? t("Stop ignoring Worktree") : t("Ignore Worktree")}</Button></ControlGroup> : null}
          {canSelectWorktreeForCleanup(detail) ? <ControlGroup><Button icon={<Trash2 size={15} />} disabled={Boolean(busy)} busy={busy === "preview"} onClick={() => void prepare([detail], "manual", "trash")}>{t("Move to Trash...")}</Button>
            <Button variant="danger" disabled={Boolean(busy)} onClick={() => void prepare([detail], "manual", "permanent")}>{t("Delete permanently...")}</Button></ControlGroup> : null}
        </> : <>
          {view === "recovery" && trashItems.length > 0 ? <Button variant="danger" icon={<Trash2 size={15} />} disabled={Boolean(busy)} onClick={() => void prepareTrash(trashItems)}>{t("Empty Trash...")}</Button> : null}
          {view === "results" && !busy && results.length ? <Button icon={<Trash2 size={15} />} onClick={() => void showRecovery("trash")}>{t("View Trash")}</Button> : null}
          <Button variant={view === "results" && !busy && results.length > 0 && results.every((result) => result.error === undefined && !result.skipped && !result.cancelled && !result.timedOut && !result.verificationWarnings?.length) ? "primary" : "secondary"} disabled={Boolean(busy)} onClick={dismiss}>{t("Close")}</Button>
        </>}
      </DialogFooter>;
  const modal = (
    <ModalFrame
      ariaLabel={title}
      className="worktree-dialog ui-dialog-shell"
      dialogRef={dialogRef}
      dismissDisabled={Boolean(busy)}
      maximized={maximized}
      size="wide"
      onDismiss={dismiss}
    >
      <DialogHeader title={title} actions={<ControlGroup>
        {presentation === "dialog" && view !== "list" ? <IconButton label={t("Back to Worktrees")} variant="ghost" disabled={Boolean(busy)} onClick={dismissReview}><ArrowLeft size={16} /></IconButton> : null}
        {view === "recovery" ? <RefreshAction label={t("Recheck recovery")} busy={busy === "recovery"} disabled={Boolean(busy)} onRefresh={() => void showRecovery()} /> : null}
        {view === "recovery" ? <IconButton label={recoveryScope === "trash" ? t("Previous recovery points") : t("Worktree Trash")} disabled={Boolean(busy)} onClick={() => void showRecovery(recoveryScope === "trash" ? "all" : "trash")}><History size={16} /></IconButton> : null}
        <IconButton label={maximized ? t("Restore window size") : t("Maximize window")} variant="ghost" onClick={() => setMaximized(!maximized)}>{maximized ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</IconButton>
        <IconButton ref={closeRef} label={t("Close")} variant="ghost" disabled={Boolean(busy)} onClick={dismiss}><X size={16} /></IconButton>
      </ControlGroup>} />
      <DialogBody className="worktree-dialog__body">{view === "list" ? <>{toolbar}{list}</> : reviewBody}</DialogBody>
      {footer}
    </ModalFrame>
  );
  const contextMenu = context ? <ContextMenu label={t("Worktree actions")} anchor={context} onClose={() => setContext(undefined)} items={[
    ...(canInspect(context.entry) ? [{ id: "space", label: spaceLabel, icon: <HardDrive size={15} />, onSelect: () => setSpaceEntries([context.entry]) }] : []),
    ...(canSelectWorktreeForCleanup(context.entry) ? [
    { id: "trash", label: t("Move to Trash..."), icon: <Trash2 size={15} />, onSelect: () => void prepare([context.entry], "manual", "trash") },
    { id: "permanent", label: t("Delete permanently..."), icon: <Trash2 size={15} />, danger: true, onSelect: () => void prepare([context.entry], "manual", "permanent") }
    ] : [])
  ]} /> : null;
  if (spaceEntries) return <WorktreeSpaceDialog entries={spaceEntries} cache={spaceCache.current} onClose={changed => {
    setSpaceEntries(undefined);
    if (changed) { dismissReview(); void refresh(false); }
  }} />;
  if (presentation === "page") return <section className="worktree-workspace" aria-label={t("Worktrees")}>
    {toolbar}
    <div className="worktree-workspace__body worktree-dialog__body">{list}</div>
    {view !== "list" ? modal : null}
    {contextMenu}
  </section>;
  return <>{modal}{contextMenu}</>;
};

export const WorktreeWorkspace = (props: WorktreeSortPreference) => (
  <WorktreeDialog {...props} open onClose={() => undefined} presentation="page" />
);
