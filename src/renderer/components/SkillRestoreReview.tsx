import { useEffect, useRef, useState } from "react";
import type { ManagedBackupPreview, SkillCleanupBackupSummary } from "../../shared/types";
import { useI18n } from "../i18n";
import { useModalDialog } from "../hooks/useModalDialog";
import { Button, DiagnosticMessage, DialogBody, DialogFooter, DialogHeader, ModalFrame, Notice, PathListPreview, SectionLabel } from "./ui";

export function SkillRestoreReview({ backup, onClose, onRestore }: {
  backup: SkillCleanupBackupSummary;
  onClose(): void;
  onRestore(id: string): void;
}) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLElement>(null);
  const [preview, setPreview] = useState<ManagedBackupPreview>();
  const [error, setError] = useState("");
  useModalDialog({ open: true, dialogRef, onDismiss: onClose });
  useEffect(() => {
    let active = true;
    const kind = backup.operation === "retire" ? "target-recovery" : "skill-cleanup";
    void window.agentEnv.previewManagedBackup({ id: backup.id, kind, includeRestoreScope: true }).then((result) => {
      if (active) setPreview(result);
    }).catch((cause) => {
      if (active) setError(String(cause));
    });
    return () => { active = false; };
  }, [backup.id, backup.operation]);
  const title = t("Restore backup");
  return <ModalFrame className="ui-dialog-shell" ariaLabel={title} dialogRef={dialogRef} onDismiss={onClose}>
    <DialogHeader title={title} description={backup.libraryId} />
    <DialogBody>
      {error ? <Notice tone="danger"><DiagnosticMessage message={error} /></Notice>
        : !preview ? <p role="status">{t("Loading backup contents...")}</p>
        : !preview.files.length || preview.truncated ? <Notice tone="warning">{t("Incomplete restore preview")}</Notice>
        : (["saved", "missing"] as const).map((state) => {
          const paths = preview.files.filter((file) => file.state === state).map((file) => file.path);
          return paths.length ? <section key={state}>
            <SectionLabel count={paths.length}>{state === "saved" ? t("Restore from backup") : t("Remove if present")}</SectionLabel>
            <PathListPreview paths={paths} />
          </section> : null;
        })}
    </DialogBody>
    <DialogFooter>
      <Button onClick={onClose}>{t("Cancel")}</Button>
      <Button variant="danger" disabled={!preview?.files.length || preview.truncated}
        onClick={() => { onClose(); onRestore(backup.id); }}>{t("Restore")}</Button>
    </DialogFooter>
  </ModalFrame>;
}
