import { DiffWorkspaceDialog } from "./DiffWorkspaceDialog";
import { AlertTriangle, History, RotateCcw, Eye } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type {
  AppliedProfileSnapshotSummary,
  ProfileDetail,
  ProfileRecoverySummary
} from "../../shared/types";
import { useModalDialog } from "../hooks/useModalDialog";
import { useI18n } from "../i18n";
import {
  Button,
  DialogBody,
  DialogFooter,
  DialogHeader,
  ModalFrame,
  Notice,
  TextAction,
  ResourceRow
} from "./ui";

export type ProfileRecoveryMode = "applied" | "history";

export const ProfileRecoveryDialog = ({
  mode,
  open,
  profileId,
  profileName,
  targetName,
  appliedSnapshot,
  onClose,
  onRestored,
  onRestoreApplied
}: {
  mode: ProfileRecoveryMode;
  open: boolean;
  profileId: string;
  profileName: string;
  targetName?: string;
  appliedSnapshot?: AppliedProfileSnapshotSummary;
  onClose(): void;
  onRestored(profile: ProfileDetail): Promise<void> | void;
  onRestoreApplied?(): Promise<void>;
}) => {
  const { t, formatDate } = useI18n();
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [items, setItems] = useState<ProfileRecoverySummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string>();
  const [error, setError] = useState("");

  const [review, setReview] = useState<Awaited<ReturnType<typeof window.agentEnv.previewProfileRecovery>> & { item: ProfileRecoverySummary }>();
  const [file, setFile] = useState<string>();
  const load = async () => {
    setReview(undefined);
    setFile(undefined);
    setLoading(true);
    setItems([]);
    setError("");
    try {
      setItems(await window.agentEnv.listProfileRecovery(profileId));
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && mode === "history") void load();
  }, [mode, open, profileId]);

  useModalDialog({
    open,
    dialogRef,
    initialFocusRef: closeRef,
    dismissDisabled: Boolean(busyId),
    onDismiss: onClose
  });

  const restore = async (item: ProfileRecoverySummary) => {
    setBusyId(item.id);
    setError("");
    try {
      if (!review) {
        setReview({ ...await window.agentEnv.previewProfileRecovery(profileId, item.id), item });
        return;
      }
      const restored = await window.agentEnv.restoreProfileRecovery(profileId, item.id, review.token);
      await onRestored(restored);
      onClose();
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setBusyId(undefined);
    }
  };

  const restoreApplied = async () => {
    if (!onRestoreApplied) return;
    setBusyId("applied");
    setError("");
    try {
      await onRestoreApplied();
      onClose();
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setBusyId(undefined);
    }
  };

  if (!open) return null;
  const dialogTitle = mode === "applied"
    ? t("Restore last applied Profile")
    : t("Profile Recovery");
  const sessions: ProfileRecoverySummary[][] = [];
  for (const item of items) {
    const session = sessions.at(-1);
    if (session && Date.parse(session[0].createdAt) - Date.parse(item.createdAt) < 300_000) session.push(item);
    else sessions.push([item]);
  }
  return (
    <><ModalFrame suspended={Boolean(file)}
      ariaLabel={dialogTitle}
      className="project-recovery-dialog ui-dialog-shell"
      dialogRef={dialogRef}
      dismissDisabled={Boolean(busyId)}
      onDismiss={onClose}
    >
      <DialogHeader
        title={dialogTitle}
        description={mode === "applied"
          ? t("Restore {{name}} to the version last successfully applied to {{target}}. Agent files will not be changed.", {
              name: profileName,
              target: targetName ?? t("this Agent")
            })
          : t("Restore an earlier saved version of {{name}}. Agents will not be changed.", { name: profileName })}
      />
      <DialogBody className="project-recovery-dialog__body">
        {error ? (
          <Notice tone="danger" role="alert" icon={<AlertTriangle size={15} />}>{error}</Notice>
        ) : null}
        {mode === "history" && loading ? <div className="project-editor-loading">{t("Loading recovery points…")}</div> : null}
        {mode === "history" && !loading && items.length === 0 ? (
          <div className="project-recovery-empty">{t("No earlier Profile versions are available.")}</div>
        ) : null}
        {mode === "applied" && appliedSnapshot ? (
          <ResourceRow
            className="project-recovery-entry"
            density="default"
            description={t("{{skills}} Skills · {{mcps}} MCPs · {{characters}} instruction characters", {
              skills: appliedSnapshot.skillCount,
              mcps: appliedSnapshot.mcpCount,
              characters: appliedSnapshot.instructionsLength
            })}
            icon={<RotateCcw size={15} />}
            metadata={t("Applied {{date}}", { date: formatDate(appliedSnapshot.capturedAt) })}
            title={appliedSnapshot.profileName}
          />
        ) : null}
        {review && <>
          <strong>{formatDate(review.item.createdAt)}</strong>
          <p>{t("Only Profile settings and references are restored. Library content stays unchanged.")}</p>
          {!review.changes.length && <p>{t("No changes to apply")}</p>}
          {review.changes.map(change => <ResourceRow icon={<History size={15} />} key={change.path} title={change.path}
            actions={<TextAction onClick={() => setFile(change.path)}>{t("View changes")}</TextAction>} />)}
        </>}
        {mode === "history" && !review && sessions.map(session => {
          const row = (item: ProfileRecoverySummary) => (
          <ResourceRow
            className="project-recovery-entry"
            density="default"
            description={t("{{skills}} Skills · {{mcps}} MCPs · {{characters}} instruction characters", {
              skills: item.skillCount,
              mcps: item.mcpCount,
              characters: item.instructionsLength
            })}
            icon={<History size={15} />}
            key={item.id}
            metadata={formatDate(item.createdAt)}
            title={item.profileName}
            actions={(
              <Button
                size="compact"
                icon={<Eye size={14} />}
                busy={busyId === item.id}
                disabled={Boolean(busyId)}
                onClick={() => void restore(item)}
              >
                {t("Preview")}
              </Button>
            )}
          />
          );
          return <div key={session[0].id}>{row(session[0])}
            {session.length > 1 && <details><summary>{t("Earlier saves")} ({session.length - 1})</summary>
              {session.slice(1).map(row)}</details>}
          </div>;
        })}
      </DialogBody>
      <DialogFooter>
        <Button ref={closeRef} disabled={Boolean(busyId)} onClick={review ? () => { setReview(undefined); setError(""); } : onClose}>{t(review ? "Back" : "Close")}</Button>
        {review && <Button variant="primary" busy={!!busyId} disabled={!!busyId || !review.changes.length}
          onClick={() => void restore(review.item)}>{t("Restore Profile")}</Button>}
        {mode === "applied" ? (
          <Button
            variant="primary"
            icon={<RotateCcw size={14} />}
            busy={busyId === "applied"}
            disabled={Boolean(busyId) || !appliedSnapshot || !onRestoreApplied}
            onClick={() => void restoreApplied()}
          >
            {t("Restore Profile")}
          </Button>
        ) : null}
      </DialogFooter>
    </ModalFrame>
    {file && review && <DiffWorkspaceDialog open title={dialogTitle} changes={review.changes} initialPath={file} onClose={() => setFile(undefined)} />}</>
  );
};
