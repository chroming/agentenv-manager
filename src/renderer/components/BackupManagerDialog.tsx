import { CopyPathButton } from "./CopyPathButton";
import { useState, type RefObject } from "react";
import {
  ChevronRight,
  Database,
  FileText,
  GitFork,
  History,
  LoaderCircle,
  Trash2
} from "lucide-react";
import type {
  ManagedBackupInventory,
  ManagedBackupItem,
  ManagedBackupPreview
} from "../../shared/types";
import { useI18n, type TranslationValues } from "../i18n";
import { FileTypeIcon } from "./FileTypeIcon";
import { Button, SegmentedControl, SelectControl, SortMenu, ToolbarOverflowMenu } from "./ui";
import { useCatalogView } from "../hooks/useCatalogView";
import { projectBackups, compareCatalogNames } from "../catalogSort";
import { CatalogFilters, FilterReset } from "./ui";
import { DiagnosticMessage } from "./ui/DiagnosticCopyButton";
import type { TargetNameIndex } from "../targetPresentation";

type Translate = (message: string, values?: TranslationValues) => string;

export interface BackupManagerNotice {
  kind: "success" | "error";
  message: string;
}

interface BackupManagerDialogProps {
  targetNames?: TargetNameIndex;
  initialSection?: "recovery" | "deleted";
  onRestoreConversation?(item: ManagedBackupItem): void;
  busy: boolean;
  cleanupConfirm: boolean;
  deleteCandidate?: ManagedBackupItem;
  dialogRef: RefObject<HTMLElement | null>;
  initialFocusRef: RefObject<HTMLButtonElement | null>;
  inventory?: ManagedBackupInventory;
  inventoryLoading: boolean;
  notice?: BackupManagerNotice;
  preview?: ManagedBackupPreview;
  previewCandidate?: ManagedBackupItem;
  previewLoading: boolean;
  onBackOrClose(): void;
  onCleanup(scope: "recovery" | "deleted"): void;
  onDelete(): void;
  onOpenCleanupConfirm(): void;
  onOpenDelete(item: ManagedBackupItem): void;
  onPreview(item: ManagedBackupItem): void;
  onCancelCleanup(): void;
  onCancelDelete(): void;
  formatBytes(bytes: number): string;
  formatDate(value: string): string;
}

const managedBackupTitle = (item: ManagedBackupItem, t: Translate, targetNames: TargetNameIndex): string =>
  item.kind === "worktree-recovery" ? t("Worktree recovery · {{name}}", { name: item.worktreePath ?? item.id })
  : item.kind === "conversation-delete" ? item.conversationTitle ?? t("Conversation") : item.kind === "skill-cleanup"
    ? t(item.restored ? "Restored skill cleanup · {{name}}" : "Skill cleanup · {{name}}", {
        name: item.libraryId ?? item.id
      })
    : item.kind === "workspace-sync"
      ? t("Workspace update")
      : item.profileName
        ? t("{{profile}} · {{target}}", {
            profile: item.profileName,
            target: item.targetId ? targetNames[item.targetId] ?? t("Unknown Agent") : t("Agent")
          })
        : t("Agent recovery · {{target}}", {
            target: item.targetId ? targetNames[item.targetId] ?? t("Unknown Agent") : t("Unknown Agent")
          });

const managedBackupStatusLabel = (item: ManagedBackupItem, t: Translate, localeTag: string): string => {
  if (item.kind === "worktree-recovery") {
    const label = item.requiredReason === "worktree-recovery-incomplete"
      ? "Incomplete Worktree recovery" : "Protected Worktree recovery";
    return t(label);
  }
  if (item.kind === "conversation-delete" && item.restored) return t("Restored");
  if (item.kind === "conversation-delete" && item.cleanupStatus !== "required") return item.expiresAt
    ? t("Expires {{date}}", { date: new Date(item.expiresAt).toLocaleDateString(localeTag) }) : t("Kept until deleted");
  if (item.requiredReason === "recovery-required") return t("Required for recovery");
  if (item.requiredReason === "workspace-sync-recovery") {
    return t("Required for Workspace recovery");
  }
  if (item.requiredReason === "takeover-baseline") return t("Takeover baseline");
  if (item.cleanupStatus === "retained") return t("Latest recovery point");
  if (item.cleanupStatus === "eligible") return t("Ready to clean");
  return t("Kept by policy");
};

export const BackupManagerDialog = ({
  targetNames = {},
  initialSection = "recovery",
  onRestoreConversation,
  busy,
  cleanupConfirm,
  deleteCandidate,
  dialogRef,
  initialFocusRef,
  inventory,
  inventoryLoading,
  notice,
  preview,
  previewCandidate,
  previewLoading,
  onBackOrClose,
  onCleanup,
  onDelete,
  onOpenCleanupConfirm,
  onOpenDelete,
  onPreview,
  onCancelCleanup,
  onCancelDelete,
  formatBytes,
  formatDate
}: BackupManagerDialogProps) => {
  const { t, localeTag } = useI18n();
  const titleFor = (item: ManagedBackupItem) => managedBackupTitle(item, t, targetNames);
  const statusFor = (item: ManagedBackupItem) => managedBackupStatusLabel(item, t, localeTag);
  const sizeFor = (item: ManagedBackupItem) => item.sizeIncomplete
    ? item.sizeBytes === 0 ? t("Not measured") : t("At least {{size}}", { size: formatBytes(item.sizeBytes) }) : formatBytes(item.sizeBytes);
  const [section, setSection] = useState(initialSection);
  const [view, updateView] = useCatalogView("backups", {
    sort: "newest", kindFilter: "all", statusFilter: "all", targetFilter: "all"
  });
  const sectionItems = (inventory?.items ?? []).filter((item) => (item.kind === "conversation-delete") === (section === "deleted"));
  const visibleItems = projectBackups(sectionItems, section === "deleted" ? { ...view, kindFilter: "all" } : view);
  const eligibleItems = sectionItems.filter((item) => item.kind !== "worktree-recovery" && item.deletable && item.cleanupStatus === "eligible");
  const eligibleBytes = eligibleItems.reduce((sum, item) => sum + item.sizeBytes, 0);
  const countLabel = section === "deleted"
    ? sectionItems.length === 1 ? "1 conversation · {{size}}" : "{{count}} conversations · {{size}}"
    : sectionItems.length === 1 ? "{{count}} backup · {{size}}" : "{{count}} backups · {{size}}";
  const cleanupCountLabel = section === "deleted" ? "Permanently delete {{count}} saved conversations and free approximately {{size}}."
    : eligibleItems.length === 1 ? "Delete 1 backup and free approximately {{size}}." : "Delete {{count}} backups and free approximately {{size}}.";
  const deleteDescription = deleteCandidate?.kind === "conversation-delete" ? "The saved conversation files will be permanently deleted. This cannot be undone." : "This recovery point cannot be restored after deletion. Profiles, Library resources, and current Agent files are unchanged.";
  const cleanupDescription = section === "deleted" ? "Expired deleted conversations will be permanently removed. Incomplete recovery records stay available." : "Only recovery points outside the retention period are removed. Required recovery and takeover backups stay available.";
  const emptyPreviewDescription = previewCandidate?.kind === "worktree-recovery"
    ? "No saved file paths are available for this Worktree recovery record."
    : "This recovery point did not need to save an existing file.";
  const targetIds = [...new Set(inventory?.items.flatMap((item) => item.targetId ? [item.targetId] : []) ?? [])]
    .sort(compareCatalogNames);
  const filterCount = [section === "deleted" ? "all" : view.kindFilter, view.statusFilter, view.targetFilter].filter((value) => value !== "all").length;

  return (
    <div
      className="preview-modal-backdrop"
      data-dismiss-policy="intentional"
    >
      <section
        ref={dialogRef}
        className="profile-form-dialog backup-manager-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("Backups & recovery")}
        onClick={(event) => event.stopPropagation()}
      >
        {notice ? <div className={`backup-manager-notice is-${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>{notice.kind === "error" ? <DiagnosticMessage message={notice.message} /> : notice.message}</div> : null}
        {!previewCandidate && !deleteCandidate && !cleanupConfirm && inventory?.issues?.length ? (
          <div className="backup-manager-notice is-error" role="alert">
            <p>{t("Worktree recovery backups could not be listed.")}</p>
            <DiagnosticMessage message={inventory.issues.join("\n")} />
          </div>
        ) : null}
        {previewCandidate ? (
          <>
            <header className="profile-dialog-header backup-preview-header">
              <div className="ui-dialog-header__copy">
                <div className="section-title ui-dialog-title">{t("Backup contents")}</div>
                <p className="muted ui-dialog-description">
                  {titleFor(previewCandidate)}
                </p>
              </div>
              <span className="backup-preview-count">
                {previewCandidate.fileCount === 1 ? t("1 file") : t("{{count}} files", { count: previewCandidate.fileCount })}
              </span>
            </header>
            {previewCandidate.kind === "worktree-recovery" ? (
              <div className="backup-manager-notice" role="status">
                {t("Worktree recovery may hold the only copy of uncommitted files. Retention cleanup and manual deletion are disabled. Git recovery references are preserved.")}
                {previewCandidate.requiredReason === "worktree-recovery-incomplete" ? <p>{t("This recovery record is incomplete or unavailable. Keep all saved files and Git recovery references for inspection.")}</p> : null}
              </div>
            ) : null}
            {preview?.truncated && !previewLoading ? (
              <div className="backup-manager-notice" role="status">
                {t("Only part of the saved file list is shown. No saved files were changed.")}
              </div>
            ) : null}
            <div className="backup-preview-list" aria-busy={previewLoading}>
              {previewLoading ? (
                <div className="backup-manager-empty" role="status">
                  <LoaderCircle className="is-spinning" size={20} aria-hidden="true" />
                  <span>{t("Loading backup contents...")}</span>
                </div>
              ) : preview?.files.length ? (
                preview.files.map((file, index) => (
                  <div className="backup-preview-file" key={`${file.path}:${index}`}>
                    <FileTypeIcon kind={file.kind ?? "file"} path={file.path} />
                    <div className="review-path"><code title={file.path}>{file.path}</code><CopyPathButton path={file.path} /></div>
                    {file.state === "missing" ? (
                      <span>{t("Missing before change")}</span>
                    ) : null}
                  </div>
                ))
              ) : (
                <div className="backup-manager-empty">
                  <FileText size={22} aria-hidden="true" />
                  <strong>{t("No file entries")}</strong>
                  <span>{t(emptyPreviewDescription)}</span>
                </div>
              )}
            </div>
            <footer className="preview-actions backup-manager-actions">
              <span>
                {formatDate(previewCandidate.createdAt)} · {sizeFor(previewCandidate)}
              </span>
              <Button
                ref={initialFocusRef}
                disabled={previewLoading || busy}
                onClick={onBackOrClose}
              >
                {t("Back")}
              </Button>
              {previewCandidate.kind === "conversation-delete" && !previewCandidate.restored && onRestoreConversation ? (
                <Button variant="primary" busy={busy} disabled={previewLoading || busy} onClick={() => onRestoreConversation(previewCandidate)}>{t("Restore conversation")}</Button>
              ) : null}
            </footer>
          </>
        ) : deleteCandidate ? (
          <>
            <header className="profile-dialog-header">
              <div className="ui-dialog-header__copy">
                <div className="section-title ui-dialog-title">{deleteCandidate.kind === "conversation-delete" ? t("Permanently delete conversation?") : t("Delete backup?")}</div>
                <p className="muted ui-dialog-description">
                  {titleFor(deleteCandidate)}
                </p>
              </div>
            </header>
            <div className="backup-confirm-summary">
              <strong>{sizeFor(deleteCandidate)}</strong>
              <p>
                {t(deleteDescription)}
              </p>
            </div>
            <footer className="preview-actions">
              <Button
                ref={initialFocusRef}
                disabled={busy}
                onClick={onCancelDelete}
              >
                {t("Cancel")}
              </Button>
              <Button variant="danger" busy={busy} disabled={busy || inventoryLoading || !deleteCandidate.deletable || deleteCandidate.kind === "worktree-recovery"} onClick={onDelete}>
                {deleteCandidate.kind === "conversation-delete" ? t("Delete permanently") : t("Delete backup")}
              </Button>
            </footer>
          </>
        ) : cleanupConfirm ? (
          <>
            <header className="profile-dialog-header">
              <div className="ui-dialog-header__copy">
                <div className="section-title ui-dialog-title">{section === "deleted" ? t("Permanently delete expired conversations?") : t("Clean up backups?")}</div>
                <p className="muted ui-dialog-description">
                  {t(
                    cleanupCountLabel,
                    {
                      count: eligibleItems.length,
                      size: formatBytes(eligibleBytes)
                    }
                  )}
                </p>
              </div>
            </header>
            <div className="backup-confirm-summary">
              <p>
                {t(cleanupDescription)}
              </p>
            </div>
            <footer className="preview-actions">
              <Button
                ref={initialFocusRef}
                disabled={busy}
                onClick={onCancelCleanup}
              >
                {t("Cancel")}
              </Button>
              <Button variant="danger" busy={busy} disabled={busy || inventoryLoading} onClick={() => onCleanup(section)}>
                {section === "deleted" ? t("Delete permanently") : t(
                  eligibleItems.length === 1
                    ? "Clean up 1 backup"
                    : "Clean up {{count}} backups",
                  { count: eligibleItems.length }
                )}
              </Button>
            </footer>
          </>
        ) : (
          <>
            <header className="profile-dialog-header backup-manager-header">
              <div className="ui-dialog-header__copy">
                <div className="section-title ui-dialog-title">{t("Backups & recovery")}</div>
                <p className="muted ui-dialog-description">
                  {t(
                    countLabel,
                    {
                      count: sectionItems.length,
                      size: sectionItems.some((item) => item.sizeIncomplete)
                        ? t("At least {{size}}", { size: formatBytes(sectionItems.reduce((sum, item) => sum + item.sizeBytes, 0)) })
                        : formatBytes(sectionItems.reduce((sum, item) => sum + item.sizeBytes, 0))
                    }
                  )}
                </p>
              </div>
              <div className="ui-dialog-header__actions">
              <SegmentedControl<"recovery" | "deleted"> label={t("Recovery type")} value={section} disabled={busy} options={[{value: "recovery", label: t("Recovery points")}, {value: "deleted", label: t("Recently deleted")}]} onChange={setSection} />
              <SortMenu label={t("Sort backups")} value={view.sort} active={view.sort !== "newest"}
                options={[{ value: "newest", label: t("Newest first") }, { value: "oldest", label: t("Oldest first") },
                  { value: "size", label: t("Largest first") }]} onChange={(sort) => updateView({ sort })} />
              <CatalogFilters count={filterCount}>
                <div className="catalog-filter-fields">
                  {section === "recovery" && <label><span>{t("Type")}</span>
                    <SelectControl controlWidth="fill" aria-label={t("Backup type filter")} value={view.kindFilter}
                      onChange={(event) => updateView({ kindFilter: event.currentTarget.value as typeof view.kindFilter })}>
                      <option value="all">{t("All types")}</option><option value="target-recovery">{t("Agent recovery")}</option>
                      <option value="skill-cleanup">{t("Skill cleanup")}</option><option value="workspace-sync">{t("Device Sync")}</option>
                      <option value="worktree-recovery">{t("Worktree recovery")}</option>
                    </SelectControl></label>}
                  <label><span>{t("Status")}</span>
                    <SelectControl controlWidth="fill" aria-label={t("Backup status filter")} value={view.statusFilter}
                      onChange={(event) => updateView({ statusFilter: event.currentTarget.value as typeof view.statusFilter })}>
                      <option value="all">{t("All")}</option><option value="eligible">{t("Ready to clean")}</option>
                      <option value="protected">{t("Protected")}</option>
                    </SelectControl></label>
                  <label><span>{t("Agent")}</span>
                    <SelectControl controlWidth="fill" aria-label={t("Backup Agent filter")} value={view.targetFilter}
                      onChange={(event) => updateView({ targetFilter: event.currentTarget.value })}>
                      <option value="all">{t("All Agents")}</option>
                      {targetIds.map((id) => <option key={id} value={id}>{targetNames[id] ?? t("Unknown Agent")}</option>)}
                    </SelectControl></label>
                  <FilterReset disabled={!filterCount} onReset={() => updateView({ kindFilter: "all", statusFilter: "all", targetFilter: "all" })} />
                </div>
              </CatalogFilters>
              </div>
            </header>
            <div className="backup-manager-list" aria-busy={inventoryLoading}>
              {inventoryLoading && !inventory ? (
                <div className="backup-manager-empty">{t("Calculating storage...")}</div>
              ) : visibleItems.length ? (
                visibleItems.map((item) => (
                  <article className="backup-manager-row" key={`${item.kind}:${item.id}`}>
                    <button
                      className="backup-row-preview"
                      type="button"
                      disabled={busy}
                      aria-label={t("Preview backup {{name}}", {
                        name: titleFor(item)
                      })}
                      onClick={() => onPreview(item)}
                    >
                      <span className={`backup-kind-icon is-${item.kind}`} aria-hidden="true">
                        {item.kind === "skill-cleanup" ? (
                          <Database size={17} />
                        ) : item.kind === "workspace-sync" || item.kind === "worktree-recovery" ? (
                          <GitFork size={17} />
                        ) : (
                          <History size={17} />
                        )}
                      </span>
                      <span className="backup-row-copy">
                        <strong title={titleFor(item)}>
                          {titleFor(item)}
                        </strong>
                        <small>
                          {formatDate(item.createdAt)} ·{" "}
                          {item.fileCount === 1 ? t("1 file") : t("{{count}} files", { count: item.fileCount })} ·{" "}
                          {sizeFor(item)}
                        </small>
                      </span>
                      <span
                        className={`backup-status is-${item.cleanupStatus}`}
                        title={statusFor(item)}
                      >
                        {statusFor(item)}
                      </span>
                      <ChevronRight
                        className="backup-row-chevron"
                        size={15}
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
                    </button>
                    {item.deletable && item.kind !== "worktree-recovery" ? (
                      <ToolbarOverflowMenu
                        disabled={busy || inventoryLoading}
                        label={t("More actions for {{name}}", {
                          name: titleFor(item)
                        })}
                        menuLabel={t("Actions for {{name}}", {
                          name: titleFor(item)
                        })}
                        items={[{
                          id: "delete",
                          icon: <Trash2 size={15} aria-hidden="true" />,
                          label: item.kind === "conversation-delete" ? t("Delete permanently") : t("Delete backup"),
                          onSelect: () => onOpenDelete(item)
                        }]}
                      />
                    ) : (
                      <span
                        className="backup-required-lock"
                        title={statusFor(item)}
                      >
                        {t("Required")}
                      </span>
                    )}
                  </article>
                ))
              ) : (
                <div className="backup-manager-empty">
                  <History size={22} aria-hidden="true" />
                  <strong>{section === "deleted" ? t("No deleted conversations") : t(inventory?.items.length ? "No matching backups" : "No managed backups")}</strong>
                  <span>
                    {sectionItems.length ? t("Try another search or reset the filters.") : section === "deleted" ? t("Deleted conversations stay here until their retention period ends.") : t("Recovery points will appear here after AgentEnv changes local environments.")}
                  </span>
                </div>
              )}
            </div>
            <footer className="preview-actions backup-manager-actions">
              <span>
                {eligibleItems.length
                  ? t("{{count}} eligible · {{size}}", {
                      count: eligibleItems.length,
                      size: formatBytes(eligibleBytes)
                    })
                  : t("Nothing to clean")}
              </span>
              <Button
                ref={initialFocusRef}
                disabled={busy}
                onClick={onBackOrClose}
              >
                {t("Close")}
              </Button>
              <Button
                variant="danger"
                disabled={busy || inventoryLoading || !eligibleItems.length}
                onClick={onOpenCleanupConfirm}
              >
                {t("Clean up now")}
              </Button>
            </footer>
          </>
        )}
      </section>
    </div>
  );
};
