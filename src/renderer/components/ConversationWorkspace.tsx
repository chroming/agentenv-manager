import { DiagnosticMessage } from "./ui/DiagnosticCopyButton";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  ExternalLink,
  FolderGit2,
  FolderInput,
  FolderOpen,
  Info,
  ListFilter,
  LoaderCircle,
  MessagesSquare,
  MoreHorizontal,
  Play,
  Search,
  Settings2,
  RefreshCw,
  TriangleAlert,
  Trash2,
  UserRound
} from "lucide-react";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties
} from "react";
import { createPortal } from "react-dom";
import { ProductIcon } from "../productIcons";
import type { HistorySearchStatus } from "../../shared/conversationSearch";
import { HistorySearchSettings } from "./HistorySearchSettings";
import { ConversationDeletionDialog } from "./ConversationDeletionDialog";
import { ConversationRecoveryDialog } from "./ConversationRecoveryDialog";
import { conversationPageSize, invalidateConversationListPrefetch, preloadConversationList } from "../conversationListCache";
import { notifyConversationRecoveryChange, onConversationRecoveryChange } from "../conversationRecoveryEvents";
export { invalidateConversationListPrefetch, preloadConversationList } from "../conversationListCache";
import type {
  ConversationContinuationPreview,
  ConversationDetail,
  ConversationMovePreview,
  ConversationMoveResult,
  ConversationRefreshResult,
  ConversationSortOrder,
  ConversationSummary,
  ProjectSummary,
  TargetInfo
} from "../../shared/types";
import type { FreshnessReason } from "../freshness";
import { useFreshnessCoordinator } from "../hooks/useFreshnessCoordinator";
import { useI18n } from "../i18n";
import { useModalDialog } from "../hooks/useModalDialog";
import { AppFeedback, type AppFeedbackMessage } from "./AppFeedback";
import { ConversationMarkdown } from "./ConversationMarkdown";
import { targetIconFor } from "./ProfileSidebar";
import { OverflowTooltip } from "./OverflowTooltip";
import {
  ActionMenu,
  ActionMenuItem,
  Badge,
  Button,
  ControlGroup,
  DialogBody,
  DialogFooter,
  DialogHeader,
  FilterPopover,
  FilterReset,
  TextAction,
  CatalogToolbar,
  focusInitialActionMenuItem,
  IconButton,
  SortMenu,
  EmptyState,
  ModalFrame,
  MasterDetailLayout,
  ToolbarOverflowMenu,
  SearchField,
  SelectField
} from "./ui";

let conversationRefreshOperation: Promise<ConversationRefreshResult> | undefined;

export const refreshConversationIndex = () => {
  if (conversationRefreshOperation) return conversationRefreshOperation;
  conversationRefreshOperation = window.agentEnv.refreshConversations()
    .finally(() => {
      conversationRefreshOperation = undefined;
      invalidateConversationListPrefetch();
    });
  return conversationRefreshOperation;
};

export const refreshConversationIndexInBackground = async () => {
  const result = await refreshConversationIndex();
  invalidateConversationListPrefetch();
  window.dispatchEvent(new Event("agentenv-history-indexed"));
  return result;
};

const continuationText = (detail: ConversationDetail) => [
  `# ${detail.title}`,
  "",
  ...detail.messages.flatMap((message) => [
    `## ${message.role === "user" ? "User" : "Assistant"}`,
    "",
    message.text,
    ""
  ])
].join("\n");

const conversationMessagePageSize = 60;
const conversationListEndThreshold = 56;
const manualRefreshFeedbackMinimumMs = 240;
type ConversationOperation = "copy" | "open-original" | "continue" | "move" | "restore";

const conversationSortOptions: Array<{
  value: ConversationSortOrder;
  label: "Recent" | "Last activity" | "Largest" | "Most messages";
  searchOnly?: boolean;
}> = [
  { value: "recent", label: "Recent" },
  { value: "last-active-desc", label: "Last activity", searchOnly: true },
  { value: "size-desc", label: "Largest" },
  { value: "messages-desc", label: "Most messages" }
];

const normalizeConversationSort = (
  query: string | undefined,
  sort: ConversationSortOrder | undefined
): ConversationSortOrder =>
  !query?.trim() && sort === "last-active-desc" ? "recent" : sort ?? "recent";

const workspaceName = (path?: string) => {
  const normalized = path?.replace(/[\\/]+$/, "");
  return normalized?.split(/[\\/]/).filter(Boolean).at(-1) ?? path ?? "";
};

const formatConversationSize = (sizeBytes: number) => {
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = sizeBytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const precision = value >= 10 ? 0 : 1;
  return `${value.toFixed(precision)} ${units[unitIndex]}`;
};

const conversationDateGroup = (value: string) => {
  const date = new Date(value);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDifference = Math.round((startToday - startDate) / 86_400_000);
  if (dayDifference <= 0) return "Today";
  if (dayDifference === 1) return "Yesterday";
  if (dayDifference < 7) return "Previous 7 days";
  return "Earlier";
};

const groupMessages = (messages: ConversationDetail["messages"]) =>
  messages.reduce<Array<{
    role: ConversationDetail["messages"][number]["role"];
    entries: ConversationDetail["messages"];
  }>>((groups, message) => {
    const previous = groups.at(-1);
    if (previous?.role === message.role) previous.entries.push(message);
    else groups.push({ role: message.role, entries: [message] });
    return groups;
  }, []);

const ConversationSortMenu = ({
  queryActive,
  sort,
  onChange
}: {
  queryActive: boolean;
  sort: ConversationSortOrder;
  onChange(sort: ConversationSortOrder): void;
}) => {
  const { t } = useI18n();
  const currentOption = conversationSortOptions.find((option) => option.value === sort) ??
    conversationSortOptions[0];
  return <SortMenu label={t("Sort conversations")} value={currentOption.value}
    active={sort !== "recent"} onChange={onChange}
    options={conversationSortOptions.filter((option) => queryActive || !option.searchOnly)
      .map((option) => ({ value: option.value,
        label: option.value === "recent" && queryActive ? t("Best match") : t(option.label)
      }))} />;
};

const TargetMenu = ({
  targets,
  sourceAgentId,
  disabled,
  disabledReason,
  busy,
  onSelect
}: {
  targets: TargetInfo[];
  sourceAgentId: string;
  disabled: boolean;
  disabledReason?: string;
  busy: boolean;
  onSelect(targetId: string): Promise<boolean>;
}) => {
  const { t } = useI18n();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>();
  const [pendingTargetId, setPendingTargetId] = useState<string>();

  const positionMenu = () => {
    const bounds = buttonRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const width = 292;
    const estimatedHeight = Math.min(320, 43 + targets.length * 44);
    const fitsBelow = bounds.bottom + 6 + estimatedHeight <= window.innerHeight - 12;
    setStyle({
      width,
      left: Math.max(12, Math.min(bounds.right - width, window.innerWidth - width - 12)),
      top: fitsBelow
        ? bounds.bottom + 6
        : Math.max(12, bounds.top - estimatedHeight - 6)
    });
  };

  const show = () => {
    positionMenu();
    setOpen(true);
    window.setTimeout(() => focusInitialActionMenuItem(menuRef.current));
  };

  useEffect(() => {
    if (!open) return undefined;
    const dismiss = (event: MouseEvent) => {
      if (pendingTargetId) return;
      if (
        event.target instanceof Node &&
        !buttonRef.current?.contains(event.target) &&
        !menuRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pendingTargetId) {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const dismissForViewportChange = () => setOpen(false);
    document.addEventListener("mousedown", dismiss);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", dismissForViewportChange);
    window.addEventListener("scroll", dismissForViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", dismiss);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", dismissForViewportChange);
      window.removeEventListener("scroll", dismissForViewportChange, true);
    };
  }, [open, pendingTargetId]);

  const selectTarget = async (targetId: string) => {
    setPendingTargetId(targetId);
    const completed = await onSelect(targetId);
    setPendingTargetId(undefined);
    if (completed) {
      setOpen(false);
      buttonRef.current?.focus();
    }
  };

  return (
    <>
      <Button
        ref={buttonRef}
        className="conversation-continue-button"
        variant="secondary"
        type="button"
        disabled={disabled || busy || targets.length === 0}
        title={disabledReason}
        aria-label={disabledReason
          ? `${t("Continue")}. ${disabledReason}`
          : t("Continue")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => open ? setOpen(false) : show()}
        icon={pendingTargetId
          ? <LoaderCircle className="is-spinning" size={14} />
          : undefined}
      >
        {t("Continue")}
        <ChevronDown size={14} aria-hidden="true" />
      </Button>
      {open
        ? createPortal(
            <ActionMenu
              ariaLabel={t("Continue in")}
              menuRef={menuRef}
              className="conversation-target-menu"
              aria-busy={Boolean(pendingTargetId)}
              style={style}
            >
              <span className="conversation-target-menu__label" id={labelId}>
                {t("Continue in")}
              </span>
              {targets.map((target) => {
                const isOriginal = target.id === sourceAgentId;
                const icon = targetIconFor(target);
                const delivery = target.conversationCapabilities.continue.delivery ??
                  (target.conversationCapabilities.continue.state === "degraded"
                    ? "clipboard"
                    : "context-file");
                const requiresPaste = !isOriginal && delivery === "clipboard";
                const methodLabel = isOriginal
                  ? "Open original"
                  : requiresPaste
                    ? "Open and copy prompt"
                    : "Open with handoff";
                return (
                  <ActionMenuItem appearance="object"
                    type="button"
                    role="menuitem"
                    key={target.id}
                    disabled={Boolean(pendingTargetId)}
                    aria-label={`${target.name}, ${t(methodLabel)}`}
                    title={`${target.name} — ${t(isOriginal
                      ? "Resume the original conversation in this Agent."
                      : "The Agent opens an idle interactive session. The handoff prompt is copied; no task is sent until you paste it.")}`}
                    onClick={() => void selectTarget(target.id)}
                  >
                    <span className="conversation-target-menu__row">
                      <span
                        className={`conversation-agent-icon conversation-agent-icon--${icon.flavor}`}
                        aria-hidden="true"
                      >
                        {icon.assetUrl
                          ? <img src={icon.assetUrl} alt="" />
                          : target.name.slice(0, 1)}
                      </span>
                      <span className="conversation-target-menu__copy">
                        <span>{target.name}</span>
                      </span>
                      <span
                        className={[
                          "conversation-target-menu__mode",
                          requiresPaste ? "is-degraded" : ""
                        ].filter(Boolean).join(" ")}
                      >
                        {pendingTargetId === target.id
                          ? <LoaderCircle className="is-spinning" size={13} />
                          : t(methodLabel)}
                      </span>
                    </span>
                  </ActionMenuItem>
                );
              })}
            </ActionMenu>,
            document.body
          )
        : null}
    </>
  );
};

const ConversationActionItems = ({
  onDelete,
  agentName,
  canOpenOriginal,
  canMove,
  onCopy,
  onOpenOriginal,
  onMove
}: {
  onDelete?(): void;
  agentName: string;
  canOpenOriginal: boolean;
  canMove: boolean;
  onCopy(): void;
  onOpenOriginal(): void;
  onMove(): void;
}) => {
  const { t } = useI18n();
  return (
    <>
      {canOpenOriginal ? (
        <ActionMenuItem role="menuitem" onClick={onOpenOriginal}>
          <ExternalLink size={15} aria-hidden="true" />
          <span>{t("Open in {{name}}", { name: agentName })}</span>
        </ActionMenuItem>
      ) : null}
      {canMove ? (
        <ActionMenuItem role="menuitem" onClick={onMove}>
          <FolderInput size={15} aria-hidden="true" />
          <span>{t("Move conversation…")}</span>
        </ActionMenuItem>
      ) : null}
      <ActionMenuItem role="menuitem" onClick={onCopy}>
        <Copy size={15} aria-hidden="true" />
        <span>{t("Copy conversation")}</span>
      </ActionMenuItem>
      {onDelete ? <ActionMenuItem role="menuitem" tone="danger" onClick={onDelete}><Trash2 size={15} aria-hidden="true" /><span>{t("Delete conversation…")}</span></ActionMenuItem> : null}
    </>
  );
};

const ConversationActionsMenu = ({
  onDelete,
  busy,
  operation,
  agentName,
  canOpenOriginal,
  canMove,
  onCopy,
  onOpenOriginal,
  onMove
}: {
  onDelete?(): Promise<void>;
  busy: boolean;
  operation?: ConversationOperation;
  agentName: string;
  canOpenOriginal: boolean;
  canMove: boolean;
  onCopy(): Promise<void>;
  onOpenOriginal(): Promise<void>;
  onMove(): Promise<void>;
}) => {
  const { t } = useI18n();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>();

  const show = () => {
    const bounds = buttonRef.current?.getBoundingClientRect();
    if (bounds) {
      const width = 210;
      const height = 45 + (canOpenOriginal ? 41 : 0) + (canMove ? 41 : 0) + (onDelete ? 41 : 0);
      const fitsBelow = bounds.bottom + 6 + height <= window.innerHeight - 12;
      setStyle({
        width,
        left: Math.max(12, Math.min(bounds.right - width, window.innerWidth - width - 12)),
        top: fitsBelow ? bounds.bottom + 6 : Math.max(12, bounds.top - height - 6)
      });
    }
    setOpen(true);
    window.setTimeout(() => focusInitialActionMenuItem(menuRef.current));
  };

  useEffect(() => {
    if (!open) return undefined;
    const dismiss = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        !buttonRef.current?.contains(event.target) &&
        !menuRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const dismissForViewportChange = () => setOpen(false);
    document.addEventListener("mousedown", dismiss);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", dismissForViewportChange);
    window.addEventListener("scroll", dismissForViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", dismiss);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", dismissForViewportChange);
      window.removeEventListener("scroll", dismissForViewportChange, true);
    };
  }, [open]);

  const run = (action: () => Promise<void>) => {
    setOpen(false);
    buttonRef.current?.focus();
    void action();
  };

  return (
    <>
      <IconButton
        ref={buttonRef}
        className="conversation-detail-more-button"
        label={t("Conversation actions")}
        disabled={busy}
        variant="ghost"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => open ? setOpen(false) : show()}
      >
        {operation === "copy" || operation === "open-original" || operation === "move"
          ? <LoaderCircle className="is-spinning" size={14} />
          : <MoreHorizontal size={15} />}
      </IconButton>
      {open ? createPortal(
        <ActionMenu
          ariaLabel={t("Conversation actions")}
          menuRef={menuRef}
          className="conversation-detail-overflow-menu"
          style={style}
        >
          <ConversationActionItems
            onDelete={onDelete ? () => run(onDelete) : undefined}
            agentName={agentName}
            canOpenOriginal={canOpenOriginal}
            canMove={canMove}
            onCopy={() => run(onCopy)}
            onOpenOriginal={() => run(onOpenOriginal)}
            onMove={() => run(onMove)}
          />
        </ActionMenu>,
        document.body
      ) : null}
    </>
  );
};

type RepositoryGroup = { root: string; paths: string[] };

export interface ConversationWorkspaceViewState {
  repository?: RepositoryGroup;
  deviceFilter?: string;
  items: ConversationSummary[];
  total: number;
  totalSizeBytes?: number;
  query: string;
  agentFilter: string;
  workspaceFilter: string;
  sort?: ConversationSortOrder;
  workspacePaths: string[];
  agentCounts: Record<string, number>;
  selectedId?: string;
  detail?: ConversationDetail;
  lastRefreshedAt?: string;
  scrollTop: number;
}

export interface ConversationOpenRequest {
  requestId: number;
  query: string;
  summary: ConversationSummary;
}

export const ConversationWorkspace = ({
  targets,
  initialViewState,
  onViewStateChange,
  openRequest,
  onOpenRequestHandled,
  onWorktree,
  onOpenProject
}: {
  targets: TargetInfo[];
  initialViewState?: ConversationWorkspaceViewState;
  onViewStateChange?(state: ConversationWorkspaceViewState): void;
  openRequest?: ConversationOpenRequest;
  onOpenRequestHandled?(requestId: number): void;
  onWorktree?(path: string): void;
  onOpenProject?(project: ProjectSummary): void;
}) => {
  const { t, formatDate, localeTag } = useI18n();
  const [historyStatus, setHistoryStatus] = useState<HistorySearchStatus>();
  const [sourceLocationOpen, setSourceLocationOpen] = useState(false);
  const [locationCopy, setLocationCopy] = useState<"idle" | "busy" | "copied">("idle");
  const [locationCopyError, setLocationCopyError] = useState("");
  useEffect(() => { setLocationCopy("idle"); setLocationCopyError(""); }, [sourceLocationOpen]);
  const sourceLocationRef = useRef<HTMLElement>(null);
  useModalDialog({open:sourceLocationOpen,dialogRef:sourceLocationRef,onDismiss:()=>setSourceLocationOpen(false)});
  const [deviceFilter, setDeviceFilter] = useState(initialViewState?.deviceFilter ?? "");
  const [repository, setRepository] = useState(initialViewState?.repository);
  const [repositories, setRepositories] = useState<RepositoryGroup[]>([]);
  const linksRequested = useRef(false);
  const [includeTools, setIncludeTools] = useState(false);
  const [updatedAfter, setUpdatedAfter] = useState("");
  const historyFilterRef = useRef({ deviceFilter, includeTools, updatedAfter, repository });
  historyFilterRef.current = { deviceFilter, includeTools, updatedAfter, repository };
  const scopePaths = (folder: string) => folder ? historyFilterRef.current.repository?.paths ?? [folder] : undefined;
  const [items, setItems] = useState<ConversationSummary[]>(
    () => initialViewState?.items ?? []
  );
  const [total, setTotal] = useState(() => initialViewState?.total ?? 0);
  const [totalSizeBytes, setTotalSizeBytes] = useState(
    () => initialViewState?.totalSizeBytes ?? 0
  );
  const [query, setQuery] = useState(() => initialViewState?.query ?? "");
  const [agentFilter, setAgentFilter] = useState(
    () => initialViewState?.agentFilter ?? ""
  );
  const [workspaceFilter, setWorkspaceFilter] = useState(
    () => initialViewState?.workspaceFilter ?? ""
  );
  const [sort, setSort] = useState<ConversationSortOrder>(
    () => normalizeConversationSort(initialViewState?.query, initialViewState?.sort)
  );
  const [workspacePaths, setWorkspacePaths] = useState<string[]>(
    () => initialViewState?.workspacePaths ?? []
  );
  const [agentCounts, setAgentCounts] = useState<Record<string, number>>(
    () => initialViewState?.agentCounts ?? {}
  );
  const [selectedId, setSelectedId] = useState<string | undefined>(
    () => initialViewState?.selectedId
  );
  const [detail, setDetail] = useState<ConversationDetail | undefined>(
    () => initialViewState?.detail
  );
  const [loading, setLoading] = useState(!initialViewState);
  const [searching, setSearching] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailReloadNonce, setDetailReloadNonce] = useState(0);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [conversationListAtEnd, setConversationListAtEnd] = useState(false);
  const [operation, setOperation] = useState<ConversationOperation>();
  const [contextMenu, setContextMenu] = useState<{
    conversationId: string;
    left: number;
    top: number;
  }>();
  const [deleteId, setDeleteId] = useState<string>();
  const [recentlyDeletedOpen, setRecentlyDeletedOpen] = useState(false);
  const [deletedBackupId, setDeletedBackupId] = useState<string>();
  const [message, setMessage] = useState("");
  const [warning, setWarning] = useState("");
  const [error, setError] = useState("");
  const [pauseBusy, setPauseBusy] = useState(false);
  const toggleHistoryPause = async () => {
    if (pauseBusy) return;
    setPauseBusy(true);
    try {
      const current = await window.agentEnv.conversationHistoryStatus();
      if (!current.config.enabled) return;
      const updated = await window.agentEnv.configureConversationHistory({ ...current.config, paused: !current.config.paused }, false);
      setHistoryStatus(updated);
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setPauseBusy(false); }
  };
  const [review, setReview] = useState<ConversationContinuationPreview>();
  const [movePreview, setMovePreview] = useState<ConversationMovePreview>();
  const [moveResult, setMoveResult] = useState<ConversationMoveResult>();
  const [moveError, setMoveError] = useState("");
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [workspaceProjects, setWorkspaceProjects] = useState<Record<string, ProjectSummary>>({});
  const [linkedPath, setLinkedPath] = useState<string>();
  useEffect(() => {
    setLinkedPath(undefined);
    if (!sourceLocationOpen || !detail?.workspacePath || detail.origin?.deviceId !== "local" || !onWorktree) return;
    let current = true;
    void window.agentEnv.cachedWorktreeInventory?.().then(({ inventory }) => {
      if (current && inventory?.entries.some((row) => !row.main && row.path === detail.workspacePath)) setLinkedPath(detail.workspacePath);
    }).catch(() => {});
    return () => { current = false; };
  }, [sourceLocationOpen, detail?.id, detail?.workspacePath]);
  const [detailProject, setDetailProject] = useState<ProjectSummary>();
  const {
    states: freshnessStates,
    statesRef: freshnessStatesRef,
    markFresh,
    run: runFreshness
  } = useFreshnessCoordinator();
  const [lastRefreshedAt, setLastRefreshedAt] = useState(
    () => initialViewState?.lastRefreshedAt
  );
  const reviewDialogRef = useRef<HTMLElement>(null);
  const reviewCancelRef = useRef<HTMLButtonElement>(null);
  const moveDialogRef = useRef<HTMLElement>(null);
  const moveCancelRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const conversationListRef = useRef<HTMLDivElement>(null);
  const conversationTranscriptRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const contextReturnFocusRef = useRef<HTMLElement>(null);
  const selectedSearchFocusRef = useRef<{
    conversationId: string;
    query: string;
  } | undefined>(undefined);
  const positionedConversationRef = useRef<string | undefined>(undefined);
  const queryRef = useRef("");
  const agentFilterRef = useRef("");
  const workspaceFilterRef = useRef("");
  const sortRef = useRef<ConversationSortOrder>(
    normalizeConversationSort(initialViewState?.query, initialViewState?.sort)
  );
  const listRequestRef = useRef(0);
  const refreshRef = useRef<
    (reason?: Extract<FreshnessReason, "page-entry" | "focus" | "manual">, force?: boolean) =>
      Promise<void>
  >(async () => undefined);
  const queryEffectReadyRef = useRef(false);
  const skipNextQueryEffectRef = useRef(false);
  const handledOpenRequestRef = useRef<number | undefined>(undefined);
  const scrollTopRef = useRef(initialViewState?.scrollTop ?? 0);
  const restoredScrollRef = useRef(false);
  const onViewStateChangeRef = useRef(onViewStateChange);
  const viewStateRef = useRef<ConversationWorkspaceViewState>({
    items,
    total,
    totalSizeBytes,
    query,
    agentFilter,
    workspaceFilter,
    deviceFilter,
    repository,
    sort,
    workspacePaths,
    agentCounts,
    selectedId,
    detail,
    lastRefreshedAt,
    scrollTop: scrollTopRef.current
  });
  onViewStateChangeRef.current = onViewStateChange;
  queryRef.current = query;
  agentFilterRef.current = agentFilter;
  workspaceFilterRef.current = workspaceFilter;
  sortRef.current = sort;
  viewStateRef.current = {
    items,
    total,
    totalSizeBytes,
    query,
    agentFilter,
    workspaceFilter,
    deviceFilter,
    repository,
    sort,
    workspacePaths,
    agentCounts,
    selectedId,
    detail,
    lastRefreshedAt,
    scrollTop: scrollTopRef.current
  };
  const busy = Boolean(operation);
  const refreshBusy =
    manualRefreshing || freshnessStates.conversations.status === "refreshing";
  const nextConversationPageCount = Math.min(
    conversationPageSize,
    Math.max(0, total - items.length)
  );
  const projectWorkspacePaths = workspacePaths.filter((path) => Boolean(workspaceProjects[path]));
  const otherWorkspacePaths = workspacePaths.filter((path) =>
    !projectWorkspacePaths.includes(path)
  );

  useLayoutEffect(() => {
    if (!contextMenu || !contextMenuRef.current) return;
    const rect = contextMenuRef.current.getBoundingClientRect();
    const margin = 12;
    const left = Math.min(
      Math.max(margin, contextMenu.left),
      Math.max(margin, window.innerWidth - rect.width - margin)
    );
    const top = Math.min(
      Math.max(margin, contextMenu.top),
      Math.max(margin, window.innerHeight - rect.height - margin)
    );
    if (left !== contextMenu.left || top !== contextMenu.top) {
      setContextMenu((current) => current ? { ...current, left, top } : current);
      return;
    }
    focusInitialActionMenuItem(contextMenuRef.current);
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return undefined;
    const dismiss = (restoreFocus = false) => {
      setContextMenu(undefined);
      if (restoreFocus) {
        window.requestAnimationFrame(() => contextReturnFocusRef.current?.focus());
      }
    };
    const dismissOutside = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        !event.target.closest(".conversation-row-context-menu")
      ) {
        dismiss();
      }
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      dismiss(true);
    };
    const dismissForViewportChange = () => dismiss();
    document.addEventListener("mousedown", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    window.addEventListener("resize", dismissForViewportChange);
    window.addEventListener("scroll", dismissForViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
      window.removeEventListener("resize", dismissForViewportChange);
      window.removeEventListener("scroll", dismissForViewportChange, true);
    };
  }, [contextMenu]);

  useEffect(() => {
    let current = true;
    void window.agentEnv.listProjects()
      .then((next) => {
        if (current) setProjects(next);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    void Promise.all(workspacePaths.map(async (path) => {
      const exact = projects.find((project) => project.exists && project.rootPath === path && (project.deviceId ?? "local") === (deviceFilter || "local"));
      if (deviceFilter && deviceFilter !== "local") return [path, exact] as const;
      if (exact) return [path, exact] as const;
      const match = await window.agentEnv.findProjectByPath(path).catch(() => undefined);
      return [path, match?.exists ? match : undefined] as const;
    })).then((matches) => {
      if (!current) return;
      setWorkspaceProjects(Object.fromEntries(
        matches.filter((entry): entry is readonly [string, ProjectSummary] => Boolean(entry[1]))
      ));
    });
    return () => {
      current = false;
    };
  }, [projects, workspacePaths, deviceFilter]);

  useEffect(() => {
    let current = true;
    setDetailProject(undefined);
    if (!detail?.workspacePath || (detail.origin && detail.origin.deviceId !== "local")) return () => {
      current = false;
    };
    void window.agentEnv.findProjectByPath(detail.workspacePath)
      .then((project) => {
        if (current) setDetailProject(project);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [detail?.id, detail?.workspacePath]);
  const updateConversationListEnd = () => {
    const list = conversationListRef.current;
    if (!list) return;
    scrollTopRef.current = list.scrollTop;
    viewStateRef.current.scrollTop = list.scrollTop;
    const distanceFromEnd = list.scrollHeight - list.scrollTop - list.clientHeight;
    setConversationListAtEnd(distanceFromEnd <= conversationListEndThreshold);
  };
  const selectConversation = (conversationId: string) => {
    const activeQuery = queryRef.current.trim();
    selectedSearchFocusRef.current = activeQuery
      ? { conversationId, query: activeQuery }
      : undefined;
    if (selectedId === conversationId) {
      setDetailReloadNonce((current) => current + 1);
    } else {
      setSelectedId(conversationId);
    }
  };

  useLayoutEffect(() => {
    if (!restoredScrollRef.current && conversationListRef.current) {
      restoredScrollRef.current = true;
      const list = conversationListRef.current;
      list.scrollTop = Math.min(
        scrollTopRef.current,
        Math.max(0, list.scrollHeight - list.clientHeight)
      );
    }
    updateConversationListEnd();
  }, [items.length, query, agentFilter, workspaceFilter]);

  useEffect(() => () => {
    onViewStateChangeRef.current?.(viewStateRef.current);
  }, []);

  useEffect(() => {
    const list = conversationListRef.current;
    if (!list) return undefined;
    const handleResize = () => updateConversationListEnd();
    window.addEventListener("resize", handleResize);
    const observer = typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(handleResize);
    observer?.observe(list);
    return () => {
      window.removeEventListener("resize", handleResize);
      observer?.disconnect();
    };
  }, []);

  useModalDialog({
    open: Boolean(review),
    dialogRef: reviewDialogRef,
    initialFocusRef: reviewCancelRef,
    onDismiss: () => setReview(undefined),
    dismissDisabled: busy,
    focusKey: review?.previewId
  });
  useModalDialog({
    open: Boolean(movePreview || moveResult),
    dialogRef: moveDialogRef,
    initialFocusRef: moveCancelRef,
    onDismiss: () => {
      setMovePreview(undefined);
      setMoveResult(undefined);
      setMoveError("");
    },
    dismissDisabled: operation === "move",
    focusKey: movePreview?.previewId ?? moveResult?.conversation.id
  });

  const loadList = async (
    nextQuery = queryRef.current,
    nextAgentFilter = agentFilterRef.current,
    nextWorkspaceFilter = workspaceFilterRef.current,
    trackSearch = false,
    limit = conversationPageSize,
    preferredSummary?: ConversationSummary,
    preferPrefetchedList = false,
    nextSort = sortRef.current
  ) => {
    const requestId = ++listRequestRef.current;
    try {
      const result = preferPrefetchedList &&
        !nextQuery &&
        !nextAgentFilter &&
        !nextWorkspaceFilter &&
        nextSort === "recent" &&
        limit === conversationPageSize
        && !historyFilterRef.current.deviceFilter && !historyFilterRef.current.includeTools && !historyFilterRef.current.updatedAfter ? await preloadConversationList()
        : await window.agentEnv.listConversations({
            query: nextQuery || undefined,
            includeTools: historyFilterRef.current.includeTools || undefined,
            updatedAfter: historyFilterRef.current.updatedAfter || undefined,
            historyDeviceId: historyFilterRef.current.deviceFilter || undefined,
            agentIds: nextAgentFilter ? [nextAgentFilter] : undefined,
            workspacePaths: scopePaths(nextWorkspaceFilter),
            sort: nextSort === "recent" ? undefined : nextSort,
            limit
          });
      if (requestId !== listRequestRef.current) return undefined;
      setHistoryStatus(result.historyStatus);
      if (result.historyStatus && !result.historyStatus.config.enabled) setDetail(undefined);
      const nextItems = preferredSummary &&
        !result.items.some((item) => item.id === preferredSummary.id)
        ? [preferredSummary, ...result.items]
        : result.items;
      setItems(nextItems);
      setTotal(Math.max(result.total, nextItems.length));
      setTotalSizeBytes(
        result.totalSizeBytes ??
        nextItems.reduce((sum, item) => sum + (item.sizeBytes ?? 0), 0)
      );
      const paths = result.workspacePaths;
      if (paths) setWorkspacePaths((old) => old.length === paths.length && old.every((v, i) => v === paths[i]) ? old : paths);
      if (result.agentCounts) setAgentCounts(result.agentCounts);
      if (result.lastRefreshedAt) {
        const refreshedAt = Date.parse(result.lastRefreshedAt);
        if (Number.isFinite(refreshedAt)) {
          setLastRefreshedAt(result.lastRefreshedAt);
          markFresh("conversations", { at: refreshedAt });
        }
      }
      setSelectedId((current) =>
        preferredSummary
          ? preferredSummary.id
          : current && result.items.some((item) => item.id === current)
          ? current
          : nextItems[0]?.id
      );
      return result;
    } finally {
      if (trackSearch && requestId === listRequestRef.current) setSearching(false);
    }
  };

  const loadMore = async () => {
    if (loadingMore || items.length >= total) return;
    const requestId = ++listRequestRef.current;
    setLoadingMore(true);
    setError("");
    try {
      const result = await window.agentEnv.listConversations({
        includeTools: historyFilterRef.current.includeTools || undefined,
        updatedAfter: historyFilterRef.current.updatedAfter || undefined,
        historyDeviceId: historyFilterRef.current.deviceFilter || undefined,
        query: queryRef.current || undefined,
        agentIds: agentFilterRef.current ? [agentFilterRef.current] : undefined,
        workspacePaths: scopePaths(workspaceFilterRef.current),
        sort: sortRef.current === "recent" ? undefined : sortRef.current,
        offset: items.length,
        limit: conversationPageSize
      });
      if (requestId !== listRequestRef.current) return;
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...result.items.filter((item) => !seen.has(item.id))];
      });
      setTotal(result.total);
      if (result.totalSizeBytes !== undefined) {
        setTotalSizeBytes(result.totalSizeBytes);
      }
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setLoadingMore(false);
    }
  };

  const refresh = async (
    reason: Extract<FreshnessReason, "page-entry" | "focus" | "manual"> = "manual",
    force = reason === "manual"
  ) => {
    const announce = reason === "manual";
    const feedbackStartedAt = announce ? Date.now() : undefined;
    if (announce) {
      setManualRefreshing(true);
      setError("");
      setWarning("");
    }
    try {
      const outcome = await runFreshness(
        "conversations",
        reason,
        refreshConversationIndex,
        {
          force,
          partialError: (value) => {
            const result = value as ConversationRefreshResult;
            return result.failures.length > 0
              ? t("{{count}} Agent history refreshes failed", {
                  count: result.failures.length
                })
              : undefined;
          }
        }
      );
      const result = outcome.value;
      if (!result) return;
      invalidateConversationListPrefetch();
      await loadList();
      setError("");
      setDetailReloadNonce((current) => current + 1);
      if (result.failures.length > 0) {
        if (announce) {
          setWarning(result.failures.map((failure) => {
            const name = targets.find((target) => target.id === failure.agentId)?.name ??
              failure.agentId;
            return `${name}: ${failure.message}`;
          }).join("\n"));
        }
      }
    } catch (unknownError) {
      if (announce) {
        setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
      }
    } finally {
      if (feedbackStartedAt !== undefined) {
        const remaining = manualRefreshFeedbackMinimumMs - (Date.now() - feedbackStartedAt);
        if (remaining > 0) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, remaining));
        }
        setManualRefreshing(false);
      }
    }
  };
  refreshRef.current = refresh;

  useEffect(() => {
    let active = true;
    void (async () => {
      let result;
      try {
        result = await loadList(
          queryRef.current,
          agentFilterRef.current,
          workspaceFilterRef.current,
          false,
          Math.min(500, Math.max(conversationPageSize, initialViewState?.items.length ?? 0)),
          undefined,
          !initialViewState
        );
      } catch (unknownError) {
        if (active) {
          setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
        }
      } finally {
        if (active) setLoading(false);
      }
      if (active && result && result.historyStatus?.config.enabled !== false) {
        const scoped = queryRef.current || agentFilterRef.current || workspaceFilterRef.current || historyFilterRef.current.deviceFilter;
        void refresh(
          "page-entry",
          Boolean(result.refreshRequired || (!scoped && result.total === 0))
        );
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (
      !openRequest ||
      handledOpenRequestRef.current === openRequest.requestId
    ) {
      return;
    }
    handledOpenRequestRef.current = openRequest.requestId;
    const nextQuery = openRequest.query.trim();
    skipNextQueryEffectRef.current =
      queryRef.current !== nextQuery ||
      Boolean(agentFilterRef.current) ||
      Boolean(deviceFilter || includeTools || updatedAfter) ||
      Boolean(workspaceFilterRef.current) ||
      sortRef.current !== "recent";
    queryRef.current = nextQuery;
    agentFilterRef.current = "";
    workspaceFilterRef.current = "";
    historyFilterRef.current = { deviceFilter: "", includeTools: false, updatedAfter: "", repository: undefined };
    setDeviceFilter(""); setRepository(undefined); setIncludeTools(false); setUpdatedAfter("");
    sortRef.current = "recent";
    setQuery(nextQuery);
    setAgentFilter("");
    setWorkspaceFilter("");
    setSort("recent");
    setError("");
    setWarning("");
    setDetail((current) =>
      current?.id === openRequest.summary.id ? current : undefined
    );
    selectedSearchFocusRef.current = nextQuery
      ? { conversationId: openRequest.summary.id, query: nextQuery }
      : undefined;
    if (selectedId === openRequest.summary.id) {
      setDetailReloadNonce((current) => current + 1);
    }
    setSelectedId(openRequest.summary.id);
    setItems([openRequest.summary]);
    setTotal(1);
    setTotalSizeBytes(openRequest.summary.sizeBytes ?? 0);
    scrollTopRef.current = 0;
    if (conversationListRef.current) conversationListRef.current.scrollTop = 0;
    setSearching(true);
    void loadList(
      nextQuery,
      "",
      "",
      true,
      conversationPageSize,
      openRequest.summary
    ).catch((unknownError) => {
      setSearching(false);
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    });
    onOpenRequestHandled?.(openRequest.requestId);
  }, [openRequest?.requestId]);

  useEffect(() => {
    const handleFocus = () => {
      void refreshRef.current("focus");
    };
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, []);

  useEffect(() => {
    if (!queryEffectReadyRef.current) {
      queryEffectReadyRef.current = true;
      return undefined;
    }
    if (skipNextQueryEffectRef.current) {
      skipNextQueryEffectRef.current = false;
      return undefined;
    }
    listRequestRef.current += 1;
    setSearching(false);
    const timeout = window.setTimeout(() => {
      setSearching(true);
      void loadList(query, agentFilter, workspaceFilter, true)
        .catch((unknownError) => {
          setSearching(false);
          setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
        });
    }, 220);
    return () => window.clearTimeout(timeout);
  }, [agentFilter, query, sort, workspaceFilter, deviceFilter, includeTools, updatedAfter]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(undefined);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setLoadingEarlier(false);
    const searchFocus = selectedSearchFocusRef.current?.conversationId === selectedId
      ? selectedSearchFocusRef.current
      : undefined;
    void window.agentEnv.readConversation(selectedId, {
      limit: conversationMessagePageSize,
      tail: true,
      ...(searchFocus ? { query: searchFocus.query } : {})
    })
      .then((next) => active && setDetail(next))
      .catch((unknownError) => {
        if (active) {
          setDetail(undefined);
          const nextError = unknownError instanceof Error
            ? unknownError.message
            : String(unknownError);
          const indexIsRefreshing =
            freshnessStatesRef.current.conversations.status === "refreshing";
          if (
            !indexIsRefreshing ||
            !nextError.includes("no longer available in the local index")
          ) {
            setError(nextError);
          }
        }
      })
      .finally(() => active && setDetailLoading(false));
    return () => {
      active = false;
    };
  }, [detailReloadNonce, selectedId]);

  const loadEarlierMessages = async () => {
    if (!detail || loadingEarlier || !detail.loadedMessageOffset) return;
    const nextOffset = Math.max(0, detail.loadedMessageOffset - conversationMessagePageSize);
    const limit = detail.loadedMessageOffset - nextOffset;
    setLoadingEarlier(true);
    setError("");
    try {
      const earlier = await window.agentEnv.readConversation(detail.id, {
        offset: nextOffset,
        limit
      });
      setDetail((current) => {
        if (!current || current.id !== earlier.id) return current;
        const existing = new Set(current.messages.map((entry) => entry.id));
        return {
          ...current,
          loadedMessageOffset: earlier.loadedMessageOffset,
          messages: [
            ...earlier.messages.filter((entry) => !existing.has(entry.id)),
            ...current.messages
          ]
        };
      });
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setLoadingEarlier(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isMac = window.agentEnv.platform === "darwin";
      const command = isMac ? event.metaKey : event.ctrlKey;
      if (!command || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "f" && key !== "r") return;
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      if (key === "f") {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (!refreshBusy) {
        void refresh();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [refreshBusy]);

  const continueTargets = useMemo(
    () => targets.filter(
      (target) =>
        (target.conversationCapabilities.continue.state === "available" ||
          target.conversationCapabilities.continue.state === "degraded") &&
        target.id !== detail?.agentId
    ),
    [detail?.agentId, targets]
  );
  const detailTarget = useMemo(
    () => targets.find((target) => target.id === detail?.agentId),
    [detail?.agentId, targets]
  );
  const continuationDestinations = useMemo(() => {
    const portableTargets = detail?.detailState === "full" ? continueTargets : [];
    const originalTarget = detailTarget?.conversationCapabilities.openOriginal.state === "available"
      ? detailTarget
      : undefined;
    return originalTarget ? [originalTarget, ...portableTargets] : portableTargets;
  }, [continueTargets, detail?.detailState, detailTarget]);
  const detailIcon = detail
    ? targetIconFor(detailTarget ?? {
        id: detail.agentId,
        name: detail.agentName
      })
    : undefined;
  const reviewTarget = review
    ? targets.find((target) => target.id === review.targetId)
    : undefined;
  const reviewTargetIcon = reviewTarget ? targetIconFor(reviewTarget) : undefined;
  const reviewModeLabel = review?.mode === "clipboard"
    ? t("Paste prompt")
    : review
      ? t("Handoff file")
      : "";
  const reviewActionLabel = review?.mode === "clipboard"
    ? t("Open {{name}} and copy prompt", { name: review.targetName })
    : review
      ? t("Open {{name}}", { name: review.targetName })
      : "";
  const messageGroups = useMemo(
    () => groupMessages(detail?.messages ?? []),
    [detail?.messages]
  );
  useLayoutEffect(() => {
    if (query.trim()) {
      positionedConversationRef.current = undefined;
      return;
    }
    if (!detail || detailLoading) return;
    if (positionedConversationRef.current === detail.id) return;
    positionedConversationRef.current = detail.id;
    const frame = window.requestAnimationFrame(() => {
      const transcript = conversationTranscriptRef.current;
      if (transcript) transcript.scrollTop = transcript.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [detail, detailLoading, query]);
  useLayoutEffect(() => {
    const matchedMessageId = detail?.matchedMessageId;
    if (!query.trim() || !matchedMessageId) return;
    const matchedMessage = Array.from(
      conversationTranscriptRef.current?.querySelectorAll<HTMLElement>(
        "[data-conversation-message-id]"
      ) ?? []
    ).find((element) => element.dataset.conversationMessageId === matchedMessageId);
    if (!matchedMessage) return;
    const frame = window.requestAnimationFrame(() => {
      matchedMessage.scrollIntoView({
        behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
        block: "center"
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [detail?.id, detail?.matchedMessageId, query]);
  const filterTargets = useMemo(
    () => [...new Map([
      ...targets.map((target) => ({ id: target.id, name: target.name })),
      ...(historyStatus?.availableSources.filter((s) => historyStatus.config.sources.some((a) => a.id === s.id)).map((s) => ({ id: s.agentId, name: s.agentName })) ?? [])
    ].map((target) => [target.id, target])).values()],
    [historyStatus, targets]
  );
  const formatListTime = (value: string) => {
    const date = new Date(value);
    const time = new Intl.DateTimeFormat(localeTag, {
      hour: "2-digit",
      minute: "2-digit"
    }).format(date);
    const group = conversationDateGroup(value);
    if (group === "Today") return time;
    if (group === "Yesterday") return `${t("Yesterday")} · ${time}`;
    const day = new Intl.DateTimeFormat(localeTag, {
      year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
      month: "short",
      day: "numeric"
    }).format(date);
    return `${day} · ${time}`;
  };
  const formatDetailTime = (value: string) => {
    const date = new Date(value);
    const group = conversationDateGroup(value);
    const time = new Intl.DateTimeFormat(localeTag, {
      hour: "2-digit",
      minute: "2-digit"
    }).format(date);
    if (group === "Today" || group === "Yesterday") {
      return `${t(group)} · ${time}`;
    }
    const day = new Intl.DateTimeFormat(localeTag, {
      year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
      month: "short",
      day: "numeric"
    }).format(date);
    return `${day} · ${time}`;
  };
  const sourceCanOpenOriginal = Boolean(
    detail && !detail.origin?.readOnly && (!detail.origin || detail.origin.deviceId === "local") &&
    targets.find((target) => target.id === detail.agentId)
      ?.conversationCapabilities.openOriginal.state === "available"
  );
  useEffect(() => {
    if (!historyStatus?.running && !refreshBusy) return;
    const timer = window.setInterval(() => { void loadList().catch(() => undefined); }, 2000);
    return () => window.clearInterval(timer);
  }, [historyStatus?.running, refreshBusy]);
  useEffect(() => {
    const changed = () => {
      invalidateConversationListPrefetch();
      setItems([]); setDetail(undefined); setSelectedId(undefined);
      setSourceLocationOpen(false);
      void loadList().then(() => refresh()).catch((e) => setError(String(e)));
    };
    window.addEventListener("agentenv-history-changed", changed);
    const indexed = () => { invalidateConversationListPrefetch(); void loadList().catch(() => undefined); };
    window.addEventListener("agentenv-history-indexed", indexed);
    return () => { window.removeEventListener("agentenv-history-changed", changed); window.removeEventListener("agentenv-history-indexed", indexed); };
  }, []);
  useEffect(() => onConversationRecoveryChange(({ kind, backupIds }) => {
    if (!deletedBackupId || !backupIds.includes(deletedBackupId)) return;
    setDeletedBackupId(undefined);
    setMessage((current) => current === t("Conversation moved to Recently deleted")
      ? kind === "restored" ? t("Conversation restored") : ""
      : current);
  }), [deletedBackupId, t]);
  const sourceCanMove = Boolean(
    detail && !detail.origin?.readOnly && (!detail.origin || detail.origin.deviceId === "local") && detailTarget?.conversationCapabilities.move?.state === "available"
  );
  const movedConversationCanOpenOriginal = Boolean(
    moveResult && targets.find((target) => target.id === moveResult.conversation.agentId)
      ?.conversationCapabilities.openOriginal.state === "available"
  );

  const chooseMoveDestination = async (conversationId = detail?.id) => {
    if (!conversationId) return;
    setOperation("move");
    setError("");
    setMoveError("");
    try {
      const destinationPath = await window.agentEnv.selectConversationWorkspace();
      if (!destinationPath) return;
      const preview = await window.agentEnv.previewConversationMove({
        conversationId,
        destinationPath
      });
      setMoveResult(undefined);
      setMovePreview(preview);
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setOperation(undefined);
    }
  };

  const executeMove = async (previewId: string) => {
    setOperation("move");
    setMoveError("");
    try {
      const result = await window.agentEnv.moveConversation(previewId);
      setMovePreview(undefined);
      setMoveResult(result);
      setItems((current) => current.map((item) =>
        item.id === result.conversation.id ? result.conversation : item
      ));
      if (selectedId === result.conversation.id) {
        setDetail((current) => current ? {
          ...current,
          ...result.conversation,
          messages: current.messages
        } : current);
      }
      setWorkspacePaths((current) => [
        ...new Set([...current, result.conversation.workspacePath].filter(Boolean) as string[])
      ]);
      invalidateConversationListPrefetch();
    } catch (unknownError) {
      setMoveError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setOperation(undefined);
    }
  };

  const executeContinuation = async (previewId: string) => {
    setOperation("continue");
    setError("");
    try {
      const result = await window.agentEnv.continueConversation(previewId);
      setReview(undefined);
      setMessage(result.message);
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setOperation(undefined);
    }
  };

  const chooseTarget = async (targetId: string): Promise<boolean> => {
    if (!detail) return false;
    if (targetId === detail.agentId) return openOriginal();
    setOperation("continue");
    setError("");
    try {
      const preview = await window.agentEnv.previewConversationContinuation({
        conversationId: detail.id,
        targetId
      });
      if (preview.requiresReview) setReview(preview);
      else {
        const result = await window.agentEnv.continueConversation(preview.previewId);
        setMessage(result.message);
      }
      return true;
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
      return false;
    } finally {
      setOperation(undefined);
    }
  };

  const openOriginal = async (conversationId = detail?.id): Promise<boolean> => {
    if (!conversationId) return false;
    setOperation("open-original");
    setError("");
    try {
      const result = await window.agentEnv.openOriginalConversation(conversationId);
      setMessage(result.message);
      return true;
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
      return false;
    } finally {
      setOperation(undefined);
    }
  };

  const copyConversation = async (conversationId = detail?.id) => {
    if (!conversationId) return;
    setOperation("copy");
    setError("");
    try {
      const completeDetail = detail?.id === conversationId &&
        detail.messages.length >= detail.messageCount
        ? detail
        : await window.agentEnv.readConversation(conversationId);
      await window.agentEnv.copyText(continuationText(completeDetail));
      setMessage(t("Conversation copied"));
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setOperation(undefined);
    }
  };

  const undoDeletion = async () => {
    if (!deletedBackupId || operation) return;
    setOperation("restore"); setError(""); setMessage("");
    try {
      await window.agentEnv.restoreDeletedConversation(deletedBackupId);
      notifyConversationRecoveryChange({ kind: "restored", backupIds: [deletedBackupId] });
      setDeletedBackupId(undefined); setMessage(t("Conversation restored"));
    } catch (error) { setError(String(error)); }
    finally { setOperation(undefined); }
  };
  const feedback: AppFeedbackMessage | undefined = operation === "restore"
    ? { kind: "loading", title: t("Restoring conversation…") }
    : error
    ? { kind: "error", title: t("Could not complete this step"), message: error }
    : warning
      ? {
          kind: "warning",
          title: t("Some Agent histories could not be refreshed"),
          message: warning
        }
      : message
        ? { kind: "success", title: message }
        : undefined;

  return (
    <>
      <section className="conversation-page">
        <h2 className="ui-visually-hidden">{t("Conversations")}</h2>

        {historyStatus && !historyStatus.config.enabled ? <EmptyState className="history-search-empty"
          icon={<MessagesSquare size={24} />} title={t("Search local and SSH conversation histories")}
          description={t("Histories are indexed locally. Original files are never changed.")}
          actions={<HistorySearchSettings entry="setup" />} /> : <div className="conversation-layout-shell">
          <MasterDetailLayout
            appearance="canvas"
            className="conversation-layout"
          >
          <aside className="conversation-list-pane" aria-label={t("Conversation list")}>
            <CatalogToolbar layout="pane" aria-label={t("Conversations")} search={
                <SearchField
                  ref={searchInputRef}
                  fieldClassName="conversation-search"
                  icon={searching
                    ? <LoaderCircle className="is-spinning" size={15} />
                    : <Search size={15} />}
                  label={t("Search conversations")}
                  value={query}
                  placeholder={t("Search")}
                  title={t("Searches all indexed conversations and message text.")}
                  onChange={(event) => {
                    const nextQuery = event.target.value;
                    if (!nextQuery.trim() && sortRef.current === "last-active-desc") {
                      sortRef.current = "recent";
                      setSort("recent");
                    }
                    setQuery(nextQuery);
                  }}
                />
              } controls={<>
                <ConversationSortMenu
                  queryActive={Boolean(query.trim())}
                  sort={sort}
                  onChange={setSort}
                />
                <FilterPopover
                  activeCount={Number(Boolean(agentFilter)) + Number(Boolean(workspaceFilter)) + Number(Boolean(deviceFilter)) + Number(includeTools) + Number(Boolean(updatedAfter))}
                  className="conversation-filter-popover"
                  icon={<ListFilter size={15} />}
                  label={t("Filter conversations")}
                  summary={repository?.root || workspaceFilter || undefined}
                  onOpen={() => {
                    if (linksRequested.current || !window.agentEnv.worktreeRepositoryLinks) return;
                    linksRequested.current = true;
                    void window.agentEnv.worktreeRepositoryLinks().then(setRepositories).catch(() => { linksRequested.current = false; });
                  }}
                >
                  <div className="catalog-filter-fields">
                    <SelectField label={t("Device")} value={deviceFilter} onChange={(e) => {
                      setDeviceFilter(e.currentTarget.value);
                      setRepository(undefined); setWorkspaceFilter("");
                    }}>
                      <option value="">{t("All devices")}</option>
                      {[...new Map(historyStatus?.availableSources.map((s) => [s.deviceId, s.deviceName]) ?? []).entries()].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </SelectField>
                    <SelectField label={t("Search content")} value={includeTools ? "tools" : "messages"} onChange={(e) => setIncludeTools(e.currentTarget.value === "tools")}>
                      <option value="messages">{t("Messages")}</option><option value="tools">{t("Messages and tool records")}</option>
                    </SelectField>
                    <SelectField label={t("Last activity")} value={updatedAfter} onChange={(e) => setUpdatedAfter(e.currentTarget.value)}>
                      <option value="">{t("Any time")}</option>
                      {[7,30,90].map((days) => <option key={days} value={new Date(Date.now()-days*86400000).toISOString().slice(0,10)}>{t("Last {{days}} days",{days})}</option>)}
                    </SelectField>
                    <SelectField
                      label={t("Agent")}
                      aria-label={t("Filter by Agent")}
                      value={agentFilter}
                      onChange={(event) => setAgentFilter(event.target.value)}
                    >
                      <option value="">{t("All Agents")}</option>
                      {filterTargets.map((target) => (
                        <option value={target.id} key={target.id}>
                          {target.name} ({agentCounts[target.id] ?? 0})
                        </option>
                      ))}
                    </SelectField>
                    <SelectField
                      label={t("Workspace")}
                      aria-label={t("Filter by workspace")}
                      title={repository?.root || workspaceFilter || undefined}
                      value={workspaceFilter}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        const group = repositories.find((item) => "repo:" + item.root === value);
                        setRepository(group);
                        if (group) setDeviceFilter("local");
                        setWorkspaceFilter(value);
                      }}
                    >
                      <option value="">{t("All workspaces")}</option>
                      {workspaceFilter && !workspacePaths.includes(workspaceFilter) && !repositories.some((item) => "repo:" + item.root === workspaceFilter) &&
                        <option value={workspaceFilter}>{workspaceName(repository?.root ?? workspaceFilter)}</option>}
                      {(!deviceFilter || deviceFilter === "local") && repositories.length > 0 && <optgroup label={t("Local repositories and Worktrees")}>
                        {repositories.map(({ root }) => <option key={root} title={root} value={"repo:" + root}>
                          {workspaceName(root)} · {t("Worktrees")}
                        </option>)}
                      </optgroup>}
                      {projectWorkspacePaths.length > 0 ? (
                        <optgroup label={t("Workspaces")}>
                          {projectWorkspacePaths.map((path) => (
                            <option value={path} key={path}>
                              {workspaceProjects[path]?.name ?? workspaceName(path)}
                            </option>
                          ))}
                        </optgroup>
                      ) : null}
                      {otherWorkspacePaths.length > 0 ? (
                        <optgroup label={t("Other folders")}>
                          {otherWorkspacePaths.map((path) => (
                            <option value={path} key={path}>{workspaceName(path)}</option>
                          ))}
                        </optgroup>
                      ) : null}
                    </SelectField>
                    <FilterReset
                      disabled={!agentFilter && !workspaceFilter && !deviceFilter && !includeTools && !updatedAfter}
                      onReset={() => {
                        setAgentFilter("");
                        setWorkspaceFilter(""); setRepository(undefined);
                        setDeviceFilter(""); setIncludeTools(false); setUpdatedAfter("");
                      }}
                    />
                  </div>
                </FilterPopover>
              </>} actions={
                <HistorySearchSettings renderTrigger={(openSources) => (
                  <ToolbarOverflowMenu label={t("More")} menuLabel={t("Conversations")} busy={refreshBusy} allowWhileBusy items={[
                    { id: "recently-deleted", label: t("Recently deleted"), icon: <Trash2 size={15} />, onSelect: () => setRecentlyDeletedOpen(true) },
                    { id: "refresh", label: t("Refresh"), icon: <RefreshCw size={15} />,
                      disabled: refreshBusy || !historyStatus?.config.enabled || historyStatus.config.paused,
                      onSelect: () => void refresh() },
                    { id: "sources", label: t("Conversation sources"), icon: <Settings2 size={15} />,
                      title: t("Search approved local and SSH histories. Background indexing runs every five minutes while the app is open."),
                      onSelect: openSources }
                  ]} />
                )} />
              } context={<>
              {historyStatus?.config.paused ? <IconButton label={t("Resume")} busy={pauseBusy} onClick={() => void toggleHistoryPause()}><Play size={16} /></IconButton> : null}
              <span title={`${items.length < total
                  ? t("{{loaded}} of {{total}} conversations", {
                      loaded: items.length,
                      total
                    })
                  : t("{{count}} conversations", { count: total })} · ${formatConversationSize(totalSizeBytes)}`}>
                {items.length < total ? `${items.length}/${total}` : total}
                {" · "}{formatConversationSize(totalSizeBytes)}
              </span>
            </>} />
            <div
              className="conversation-list"
              ref={conversationListRef}
              role="listbox"
              aria-busy={loading || searching || refreshBusy || historyStatus?.running}
              onScroll={updateConversationListEnd}
            >
              {loading ? (
                <div className="conversation-empty">
                  <LoaderCircle className="is-spinning" size={19} aria-hidden="true" />
                  <span>{t("Loading conversations")}</span>
                </div>
              ) : items.length === 0 && (refreshBusy || historyStatus?.running) ? (
                <div className="conversation-empty" role="status" aria-live="polite">
                  <LoaderCircle className="is-spinning" size={19} aria-hidden="true" />
                  <span>{t("Refreshing conversations")}</span>
                </div>
              ) : items.length === 0 ? (
                <div className="conversation-empty">
                  <ProductIcon name="conversations" size={20} />
                  <strong>
                    {agentFilter && !query && !workspaceFilter
                      ? t("No conversations found for {{name}}", {
                          name: targets.find((target) => target.id === agentFilter)?.name ??
                            agentFilter
                        })
                      : query || agentFilter || workspaceFilter
                      ? t("No matching conversations")
                      : t("No conversations indexed")}
                  </strong>
                  <span>
                    {workspaceFilter && !query ? <TextAction title={repository?.root || workspaceFilter}
                      onClick={() => { setRepository(undefined); setWorkspaceFilter(""); setDeviceFilter(""); }}>
                      {workspaceName(repository?.root || workspaceFilter)} · {t("All workspaces")}
                    </TextAction> : agentFilter && !query
                      ? t("No supported local history was found for this Agent.")
                      : query || agentFilter || workspaceFilter
                      ? t("Try another search.")
                      : t("Refresh to scan enabled Agents.")}
                  </span>
                </div>
              ) : items.map((item, index) => {
                const target = targets.find((candidate) => candidate.id === item.agentId);
                const icon = targetIconFor(target ?? {
                  id: item.agentId,
                  name: item.agentName
                });
                const dateGroup = conversationDateGroup(item.updatedAt);
                const previousDateGroup = index > 0
                  ? conversationDateGroup(items[index - 1].updatedAt)
                  : undefined;
                const searchPreview = item.matchSnippet ||
                  item.snippet ||
                  t("No preview available");
                const normalizedQuery = query.replace(/\s+/g, " ").trim().toLowerCase();
                const normalizedPreview = searchPreview
                  .replace(/\s+/g, " ")
                  .trim()
                  .toLowerCase();
                const showSearchPreview = Boolean(
                  normalizedQuery &&
                  normalizedPreview.includes(normalizedQuery) &&
                  normalizedPreview !==
                    item.title.replace(/\s+/g, " ").trim().toLowerCase()
                );
                return (
                  <Fragment key={item.id}>
                    {sort === "recent" && !query.trim() && dateGroup !== previousDateGroup ? (
                      <div className="conversation-date-group" role="presentation">
                        {t(dateGroup)}
                      </div>
                    ) : null}
                    <button
                      className={[
                        "conversation-list-item",
                        selectedId === item.id ? "is-selected" : "",
                        showSearchPreview ? "has-search-preview" : ""
                      ].filter(Boolean).join(" ")}
                      type="button"
                      role="option"
                      aria-selected={selectedId === item.id}
                      id={`conversation-option-${index}`}
                      onClick={() => selectConversation(item.id)}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        if (busy) return;
                        contextReturnFocusRef.current = event.currentTarget;
                        selectedSearchFocusRef.current = queryRef.current.trim()
                          ? { conversationId: item.id, query: queryRef.current.trim() }
                          : undefined;
                        setSelectedId(item.id);
                        setContextMenu({
                          conversationId: item.id,
                          left: event.clientX,
                          top: event.clientY
                        });
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                          event.preventDefault();
                          if (busy) return;
                          const bounds = event.currentTarget.getBoundingClientRect();
                          contextReturnFocusRef.current = event.currentTarget;
                          selectedSearchFocusRef.current = queryRef.current.trim()
                            ? { conversationId: item.id, query: queryRef.current.trim() }
                            : undefined;
                          setSelectedId(item.id);
                          setContextMenu({
                            conversationId: item.id,
                            left: bounds.left + 28,
                            top: bounds.top + 28
                          });
                          return;
                        }
                        let nextIndex: number | undefined;
                        if (event.key === "ArrowDown") {
                          nextIndex = Math.min(index + 1, items.length - 1);
                        } else if (event.key === "ArrowUp") {
                          nextIndex = Math.max(index - 1, 0);
                        } else if (event.key === "Home") {
                          nextIndex = 0;
                        } else if (event.key === "End") {
                          nextIndex = items.length - 1;
                        }
                        if (nextIndex === undefined || nextIndex === index) return;
                        event.preventDefault();
                        const nextId = items[nextIndex]?.id;
                        if (nextId) selectConversation(nextId);
                        document.getElementById(`conversation-option-${nextIndex}`)?.focus();
                      }}
                    >
                      <span
                        className={`conversation-agent-icon conversation-agent-icon--${icon.flavor} conversation-list-item__icon`}
                        aria-hidden="true"
                      >
                        {icon.assetUrl
                          ? <img src={icon.assetUrl} alt="" />
                          : item.agentName.slice(0, 1)}
                      </span>
                      <span className="conversation-list-item__copy">
                        <span className="conversation-list-item__primary">
                          <OverflowTooltip
                            className="conversation-list-item__title"
                            text={item.title}
                          />
                          <span className="conversation-list-item__metric">
                              <time
                                aria-label={t("Last reply {{time}}", {
                                  time: formatDetailTime(item.updatedAt)
                                })}
                                dateTime={item.updatedAt}
                                title={t("Last reply {{time}}", {
                                  time: formatDetailTime(item.updatedAt)
                                })}
                              >
                                {formatListTime(item.updatedAt)}
                              </time>
                          </span>
                        </span>
                        {showSearchPreview ? (
                          <OverflowTooltip
                            className="conversation-list-item__snippet"
                            text={searchPreview}
                          />
                        ) : null}
                        <small>
                          <span className="conversation-list-item__agent">{item.agentName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="conversation-list-item__size" title={t("Size")}>
                            {item.sizeBytes === undefined ? t("Unavailable") : formatConversationSize(item.sizeBytes)}
                          </span>
                          {item.origin && item.origin.deviceId !== "local" ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <OverflowTooltip className="history-device-name" text={item.origin.deviceName} />
                            </>
                          ) : null}
                          {item.workspacePath ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <OverflowTooltip
                                className="conversation-list-item__workspace"
                                displayText={workspaceName(item.workspacePath)}
                                text={item.workspacePath}
                              />
                            </>
                          ) : null}
                          {sort === "messages-desc" ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="conversation-list-item__message-count">
                                {t(item.messageCount === 1 ? "1 message" : "{{count}} messages", { count: item.messageCount })}
                              </span>
                            </>
                          ) : null}
                        </small>
                      </span>
                    </button>
                  </Fragment>
                );
              })}
              {items.length < total && (conversationListAtEnd || loadingMore) ? (
                <div className="conversation-list-footer">
                  <Button
                    size="compact"
                    disabled={loadingMore}
                    icon={loadingMore
                      ? <LoaderCircle className="is-spinning" size={14} />
                      : undefined}
                    onClick={() => void loadMore()}
                  >
                    {t(
                      loadingMore ? "Loading {{count}} more" : "Load {{count}} more",
                      { count: nextConversationPageCount }
                    )}
                  </Button>
                </div>
              ) : null}
            </div>
          </aside>

          <article className="conversation-detail" aria-busy={detailLoading}>
            {detailLoading && !detail ? (
              <div className="conversation-empty conversation-empty--detail">
                <LoaderCircle className="is-spinning" size={20} aria-hidden="true" />
                <span>{t("Loading conversation")}</span>
              </div>
            ) : !detail ? (
              <div className="conversation-empty conversation-empty--detail">
                <ProductIcon name="conversations" size={22} />
                <strong>{t("Select a conversation")}</strong>
              </div>
            ) : (
              <>
                <header className="conversation-detail-header">
                  <div className="conversation-detail-title">
                    <span
                      className={`conversation-agent-icon conversation-agent-icon--${detailIcon?.flavor ?? "generic"}`}
                      aria-hidden="true"
                    >
                      {detailIcon?.assetUrl
                        ? <img src={detailIcon.assetUrl} alt="" />
                        : detail.agentName.slice(0, 1)}
                    </span>
                    <div className="conversation-detail-title__copy">
                      <h3>
                        <OverflowTooltip
                          className="conversation-detail-heading"
                          text={detail.title}
                        />
                      </h3>
                    </div>
                  </div>
                  <div className="conversation-detail-metadata">
                      {detail.workspacePath ? (
                        <span
                          aria-label={`${t("Working directory")}: ${detail.workspacePath}`}
                          className="conversation-detail-workspace-path"
                        >
                          <FolderOpen size={12} aria-hidden="true" />
                          <span className="selectable">{detail.workspacePath}</span>
                          {sourceCanMove ? (
                            <IconButton
                              appearance="inline"
                              busy={operation === "move"}
                              label={t("Move conversation…")}
                              title={t("Move this conversation to another working directory.")}
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void chooseMoveDestination()}
                            >
                              <FolderInput />
                            </IconButton>
                          ) : null}
                        </span>
                      ) : null}
                        <span className="conversation-detail-metadata__agent">
                          {detail.origin?.deviceId !== "local" ? `${detail.origin?.deviceName ?? ""} · ` : ""}
                          {detail.agentName}
                          <IconButton appearance="inline" label={t("History location")} onClick={()=>setSourceLocationOpen(true)}><Info size={12} /></IconButton>
                        </span>
                        <span className="conversation-detail-metadata__time">
                          <Clock3 size={12} aria-hidden="true" />
                          <time
                            dateTime={detail.updatedAt}
                            title={formatDate(detail.updatedAt)}
                          >
                            {formatDetailTime(detail.updatedAt)}
                          </time>
                        </span>
                        {detail.archived ? <Badge>{t("Archived")}</Badge> : null}
                        {detail.detailState === "summary-only"
                          ? <Badge tone="warning">{t("Summary only")}</Badge>
                          : null}
                  </div>
                  <ControlGroup className="conversation-detail-actions">
                    <span className="conversation-detail-secondary-actions">
                      <IconButton
                        label={t("Copy conversation")}
                        disabled={busy}
                        variant="ghost"
                        onClick={() => void copyConversation()}
                      >
                        {operation === "copy"
                          ? <LoaderCircle className="is-spinning" size={14} />
                          : <Copy size={14} />}
                      </IconButton>
                      {sourceCanOpenOriginal ? (
                        <IconButton
                          label={t("Open original")}
                          disabled={busy}
                          variant="ghost"
                          onClick={() => void openOriginal()}
                        >
                          {operation === "open-original"
                            ? <LoaderCircle className="is-spinning" size={14} />
                            : <ExternalLink size={14} />}
                        </IconButton>
                      ) : null}
                    </span>
                    <ConversationActionsMenu
                      onDelete={detail.origin?.deviceId === "local" && !detail.origin.readOnly && targets.find((target) => target.id === detail.agentId)?.conversationCapabilities.delete?.state === "available" ? async () => { setDeleteId(detail.id); } : undefined}
                      busy={busy}
                      operation={operation}
                      agentName={detail.agentName}
                      canOpenOriginal={sourceCanOpenOriginal}
                      canMove={sourceCanMove}
                      onCopy={async () => copyConversation()}
                      onOpenOriginal={async () => {
                        await openOriginal();
                      }}
                      onMove={async () => {
                        await chooseMoveDestination();
                      }}
                    />
                    {detailProject ? (
                      <Button
                        icon={<FolderGit2 size={14} />}
                        onClick={() => onOpenProject?.(detailProject)}
                      >
                        {t("Open Workspace")}
                      </Button>
                    ) : null}
                    {(!detail.origin || (detail.origin.deviceId === "local" && !detail.origin.readOnly)) ? <TargetMenu
                      targets={continuationDestinations}
                      sourceAgentId={detail.agentId}
                      disabled={continuationDestinations.length === 0}
                      disabledReason={
                        continuationDestinations.length === 0
                          ? detail.detailState !== "full"
                            ? t("Full transcript is unavailable")
                            : t("No Agent can continue this conversation")
                          : undefined
                      }
                      busy={busy}
                      onSelect={chooseTarget}
                    /> : null}
                  </ControlGroup>
                </header>
                {includeTools && detail.toolText ? <details className="history-tool-records"><summary>{t("Tool records")}</summary><pre className="selectable">{detail.toolText}</pre></details> : null}
                {detail.detailState === "summary-only" ? (
                  <div className="conversation-summary-view">
                    <div className="conversation-summary-only inline-state">
                      <TriangleAlert size={17} aria-hidden="true" />
                      <div>
                        <strong>{t("Full transcript is unavailable")}</strong>
                        <p>{t("This Agent currently exposes conversation metadata but not portable message text.")}</p>
                      </div>
                    </div>
                    {detail.snippet ? (
                      <section className="conversation-summary-preview">
                        <span>{t("Conversation summary")}</span>
                        <ConversationMarkdown
                          text={detail.snippet}
                          onOpenExternal={(href) => {
                            void window.agentEnv.openExternalUrl(href).catch(
                              (unknownError) => setError(
                                unknownError instanceof Error
                                  ? unknownError.message
                                  : String(unknownError)
                              )
                            );
                          }}
                        />
                      </section>
                    ) : null}
                  </div>
                ) : (
                  <div className="conversation-transcript" ref={conversationTranscriptRef}>
                    <div className="conversation-transcript__inner">
                      {detail.loadedMessageOffset ? (
                        <div className="conversation-transcript__history">
                          <Button
                            size="compact"
                            disabled={loadingEarlier}
                            icon={loadingEarlier
                              ? <LoaderCircle className="is-spinning" size={14} />
                              : undefined}
                            onClick={() => void loadEarlierMessages()}
                          >
                            {t(loadingEarlier ? "Loading earlier messages" : "Load earlier messages")}
                          </Button>
                          <span>
                            {t("{{count}} earlier messages", {
                              count: detail.loadedMessageOffset
                            })}
                          </span>
                        </div>
                      ) : null}
                      {messageGroups.map((group) => (
                        <section
                          className={`conversation-turn conversation-turn--${group.role}`}
                          key={group.entries[0].id}
                        >
                          <header className="conversation-turn__header">
                            {group.role === "user" ? (
                              <span className="conversation-turn__avatar conversation-turn__avatar--user">
                                <UserRound size={14} aria-hidden="true" />
                              </span>
                            ) : (
                              <span
                                className={`conversation-turn__avatar conversation-agent-icon--${detailIcon?.flavor ?? "generic"}`}
                                aria-hidden="true"
                              >
                                {detailIcon?.assetUrl
                                  ? <img src={detailIcon.assetUrl} alt="" />
                                  : detail.agentName.slice(0, 1)}
                              </span>
                            )}
                            <strong>
                              {group.role === "user" ? t("You") : detail.agentName}
                            </strong>
                            {group.entries[0].createdAt ? (
                              <time dateTime={group.entries[0].createdAt}>
                                {formatListTime(group.entries[0].createdAt)}
                              </time>
                            ) : null}
                          </header>
                          <div className="conversation-turn__messages">
                            {group.entries.map((entry) => (
                              <div
                                className={`conversation-message${
                                  query.trim() && detail.matchedMessageId === entry.id
                                    ? " is-search-match"
                                    : ""
                                }`}
                                data-conversation-message-id={entry.id}
                                data-testid={`conversation-message-${entry.id}`}
                                key={entry.id}
                              >
                                <ConversationMarkdown
                                  text={entry.text}
                                  onOpenExternal={(href) => {
                                    void window.agentEnv.openExternalUrl(href).catch(
                                      (unknownError) => setError(
                                        unknownError instanceof Error
                                          ? unknownError.message
                                          : String(unknownError)
                                      )
                                    );
                                  }}
                                />
                              </div>
                            ))}
                          </div>
                        </section>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </article>
          </MasterDetailLayout>
        </div>}

        {sourceLocationOpen && detail ? <ModalFrame className="ui-dialog-shell" ariaLabel={t("History location")} dialogRef={sourceLocationRef} onDismiss={()=>setSourceLocationOpen(false)}>
          <DialogHeader title={t("History location")} />
          <DialogBody><dl className="history-location-fields">
            <dt>{t("Device")}</dt><dd>{detail.origin?.deviceName ?? t("This Mac")}</dd>
            <dt>{t("Connection")}</dt><dd className="selectable">{detail.origin?.connection ?? t("Local history")}</dd>
            <dt>{t("Working directory")}</dt><dd className="selectable">{detail.workspacePath ?? t("Unavailable")} {linkedPath === detail.workspacePath && linkedPath && <Button onClick={() => onWorktree?.(linkedPath)}>{t("View Worktree")}</Button>}</dd>
            <dt>{t("Session ID")}</dt><dd className="selectable">{detail.sourceId}</dd>
            <dt>{t("History file")}</dt><dd className="selectable">{detail.origin?.historyPath ?? t("Unavailable")}</dd>
            <dt>{t("Messages")}</dt><dd>{detail.messageCount}</dd>
            <dt>{t("Size")}</dt><dd>{detail.sizeBytes === undefined ? t("Unavailable") : formatConversationSize(detail.sizeBytes)}</dd>
          </dl>{locationCopyError ? <p role="alert"><DiagnosticMessage message={locationCopyError} /></p> : null}</DialogBody>
          <DialogFooter><Button onClick={()=>setSourceLocationOpen(false)}>{t("Close")}</Button>
            <IconButton label={locationCopy === "copied" ? t("Copied") : t("Copy history location")} busy={locationCopy === "busy"} onClick={() => {
              setLocationCopy("busy"); setLocationCopyError("");
              void window.agentEnv.copyText([detail.origin?.connection,detail.workspacePath,detail.sourceId,detail.origin?.historyPath].filter(Boolean).join("\n"))
                .then(() => setLocationCopy("copied"))
                .catch((cause) => { setLocationCopy("idle"); setLocationCopyError(String(cause)); });
            }}>{locationCopy === "copied" ? <Check size={16} /> : <Copy size={16} />}</IconButton>
          </DialogFooter>
        </ModalFrame> : null}
        {review ? (
          <ModalFrame
            ariaLabel={t("Review continuation")}
            className="profile-form-dialog--compact conversation-review-dialog ui-dialog-shell"
            dialogRef={reviewDialogRef}
            dismissDisabled={busy}
            onDismiss={() => setReview(undefined)}
          >
            <DialogHeader
              title={t("Continue in {{name}}", { name: review.targetName })}
              description={review.mode === "clipboard" ? t("Paste the copied prompt in the new session when ready.") : undefined}
            />
            <DialogBody className="conversation-review-body">
              <div className="conversation-review-destination">
                <span
                  className={`conversation-agent-icon conversation-agent-icon--${reviewTargetIcon?.flavor ?? "generic"}`}
                  aria-hidden="true"
                >
                  {reviewTargetIcon?.assetUrl
                    ? <img src={reviewTargetIcon.assetUrl} alt="" />
                    : review.targetName.slice(0, 1)}
                </span>
                <span className="conversation-review-destination__copy">
                  <strong>{review.targetName}</strong>
                  {review.mode !== "clipboard" ? <small>{reviewModeLabel}</small> : null}
                </span>
                <span className="conversation-review-count">
                  {t("{{portable}} of {{total}} messages", {
                    portable: review.portableMessageCount,
                    total: review.totalMessageCount
                  })}
                </span>
              </div>
              {review.workspacePath ? (
                <div className="conversation-review-workspace">
                  <FolderOpen size={16} aria-hidden="true" />
                  <span>
                    <small>{t("Working directory")}</small>
                    <OverflowTooltip
                      className="conversation-review-workspace__path"
                      text={review.workspacePath}
                    />
                  </span>
                  <Badge tone={review.workspacePreservation === "preserved" ? "success" : "warning"}>
                    {review.workspacePreservation === "preserved"
                      ? t("Preserved")
                      : t("Best effort")}
                  </Badge>
                </div>
              ) : null}
              {review.warnings.length > 0 ? (
                <div className="conversation-review-warning">
                  <TriangleAlert size={16} aria-hidden="true" />
                  <div>
                    <strong>{t("Needs attention")}</strong>
                    <ul>
                      {review.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : null}
            </DialogBody>
            <DialogFooter className="preview-actions">
              <Button
                ref={reviewCancelRef}
                disabled={busy}
                onClick={() => setReview(undefined)}
              >
                {t("Cancel")}
              </Button>
              <Button
                variant="primary"
                busy={busy}
                busyLabel={t("Opening…")}
                disabled={busy}
                onClick={() => void executeContinuation(review.previewId)}
              >
                {reviewActionLabel}
              </Button>
            </DialogFooter>
          </ModalFrame>
        ) : null}
        {movePreview || moveResult ? (
          <ModalFrame
            ariaLabel={t(moveResult ? "Conversation moved" : "Move conversation")}
            className="profile-form-dialog--compact conversation-move-dialog ui-dialog-shell"
            dialogRef={moveDialogRef}
            dismissDisabled={operation === "move"}
            onDismiss={() => {
              setMovePreview(undefined);
              setMoveResult(undefined);
              setMoveError("");
            }}
          >
            <DialogHeader
              title={t(moveResult ? "Conversation moved" : "Move conversation")}
              description={t(moveResult
                ? "The same native conversation now opens in the new working directory."
                : "Keep the same Agent, session, and history while changing its working directory.")}
            />
            <DialogBody className="conversation-move-body">
              {movePreview ? (
                <div className="conversation-move-route">
                  <div className="conversation-review-workspace">
                    <FolderOpen size={16} aria-hidden="true" />
                    <span>
                      <small>{t("Current directory")}</small>
                      <OverflowTooltip
                        className="conversation-review-workspace__path"
                        text={movePreview.sourcePath ?? t("Not recorded")}
                      />
                    </span>
                  </div>
                  <ArrowRight className="conversation-move-route__arrow" size={16} aria-hidden="true" />
                  <div className="conversation-review-workspace">
                    <FolderInput size={16} aria-hidden="true" />
                    <span>
                      <small>{t("New directory")}</small>
                      <OverflowTooltip
                        className="conversation-review-workspace__path"
                        text={movePreview.destinationPath}
                      />
                    </span>
                  </div>
                </div>
              ) : moveResult ? (
                <div className="conversation-review-workspace conversation-move-result">
                  <Check size={16} aria-hidden="true" />
                  <span>
                    <small>{t("Working directory")}</small>
                    <OverflowTooltip
                      className="conversation-review-workspace__path"
                      text={moveResult.conversation.workspacePath ?? ""}
                    />
                  </span>
                </div>
              ) : null}
              <p className="conversation-move-footprint">
                {t("Project files will not be moved or modified.")}
              </p>
              {movePreview?.warnings.length ? (
                <div className="conversation-review-warning">
                  <TriangleAlert size={16} aria-hidden="true" />
                  <div>
                    <strong>{t("Needs attention")}</strong>
                    <ul>
                      {movePreview.warnings.map((item) => <li key={item}>{item}</li>)}
                    </ul>
                  </div>
                </div>
              ) : null}
              {moveError ? <p className="ui-field__error" role="alert"><DiagnosticMessage message={moveError} /></p> : null}
            </DialogBody>
            <DialogFooter className="preview-actions">
              {movePreview ? (
                <>
                  <Button
                    ref={moveCancelRef}
                    disabled={operation === "move"}
                    onClick={() => {
                      setMovePreview(undefined);
                      setMoveError("");
                    }}
                  >
                    {t("Cancel")}
                  </Button>
                  <Button
                    variant="primary"
                    busy={operation === "move"}
                    busyLabel={t("Moving…")}
                    disabled={operation === "move"}
                    onClick={() => void executeMove(movePreview.previewId)}
                  >
                    {t("Move conversation")}
                  </Button>
                </>
              ) : moveResult ? (
                <>
                  {movedConversationCanOpenOriginal ? (
                    <Button
                      disabled={busy}
                      onClick={() => void openOriginal(moveResult.conversation.id)}
                    >
                      {t("Open in {{name}}", { name: moveResult.conversation.agentName })}
                    </Button>
                  ) : null}
                  <Button
                    ref={moveCancelRef}
                    variant="primary"
                    onClick={() => {
                      setMoveResult(undefined);
                      setMoveError("");
                    }}
                  >
                    {t("Close")}
                  </Button>
                </>
              ) : null}
            </DialogFooter>
          </ModalFrame>
        ) : null}
      </section>
      {contextMenu ? (() => {
        const item = items.find((candidate) => candidate.id === contextMenu.conversationId);
        if (!item) return null;
        const local = !item.origin || (item.origin.deviceId === "local" && !item.origin.readOnly);
        const canOpenOriginal = local && targets.find((target) => target.id === item.agentId)
          ?.conversationCapabilities.openOriginal.state === "available";
        const closeAndRun = (action: () => Promise<unknown>) => {
          setContextMenu(undefined);
          void action();
        };
        return createPortal(
          <ActionMenu
            ariaLabel={t("Conversation actions")}
            className="conversation-detail-overflow-menu conversation-row-context-menu"
            menuRef={contextMenuRef}
            style={{ left: contextMenu.left, top: contextMenu.top, width: 220 }}
          >
            <ConversationActionItems
              onDelete={local && targets.find((target) => target.id === item.agentId)?.conversationCapabilities.delete?.state === "available" ? () => { setContextMenu(undefined); setDeleteId(item.id); } : undefined}
              agentName={item.agentName}
              canOpenOriginal={Boolean(canOpenOriginal)}
              canMove={local && Boolean(targets.find((target) => target.id === item.agentId)
                ?.conversationCapabilities.move?.state === "available")}
              onCopy={() => closeAndRun(() => copyConversation(item.id))}
              onOpenOriginal={() => closeAndRun(() => openOriginal(item.id))}
              onMove={() => closeAndRun(() => chooseMoveDestination(item.id))}
            />
          </ActionMenu>,
          document.body
        );
      })() : null}
      <AppFeedback
        feedback={deletedBackupId && feedback?.kind === "success" ? { ...feedback, action: { label: t("Undo"), onClick: () => void undoDeletion() } } : feedback}
        onDismiss={() => {
          setError("");
          setWarning("");
          setMessage("");
          setDeletedBackupId(undefined);
        }}
      />
      {deleteId ? <ConversationDeletionDialog id={deleteId} onClose={() => setDeleteId(undefined)} onDeleted={(backupId) => {
        setDeleteId(undefined); setDeletedBackupId(backupId); setSelectedId(""); setDetail(undefined);
        setMessage(t("Conversation moved to Recently deleted")); invalidateConversationListPrefetch();
        void loadList().catch((e) => setError(String(e)));
      }} /> : null}
      {recentlyDeletedOpen ? <ConversationRecoveryDialog targets={targets} onClose={() => { setRecentlyDeletedOpen(false); }} /> : null}
    </>
  );
};
