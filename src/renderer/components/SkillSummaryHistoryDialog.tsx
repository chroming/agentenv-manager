import { useEffect, useRef, useState } from "react";
import type { SkillVersion, SkillUpdatePlan, PlannedFileChange } from "../../shared/types";
import type { SkillSummary } from "../../shared/skillSummaries";
import { useI18n } from "../i18n";
import { useModalDialog } from "../hooks/useModalDialog";
import { ResourceRow, TabBar, Button, DialogBody, DialogFooter, DialogHeader, IconButton, ModalFrame, Notice } from "./ui";
import { GitCompare, History, Maximize2, Minimize2 } from "lucide-react";
import { SkillSummaryContent } from "./SkillSummaryContent";
import { DiffWorkspaceDialog } from "./DiffWorkspaceDialog";

export const SkillSummaryHistoryDialog = ({ id, onClose, onReviewVersion }: { id: string; onReviewVersion?(plan: SkillUpdatePlan): void; onClose(): void }) => {
  const { t, formatDate } = useI18n();
  const [versions, setVersions] = useState<SkillVersion[]>();
  const [tab, setTab] = useState<"versions" | "summaries">("versions");
  const [busy, setBusy] = useState("");
  const [base, setBase] = useState<SkillVersion>();
  const [comparison, setComparison] = useState<{ changes: PlannedFileChange[]; title: string }>();
  const review = async (version: SkillVersion, from?: SkillVersion) => {
    setBusy(version.backupId);
    setError("");
    try {
      if (from) {
        const changes = await window.agentEnv.compareSkillVersions(id, from.backupId, version.backupId);
        if (changes.length) setComparison({ changes, title: [from, version].map(v =>
          (v.revision || v.contentHash)?.slice(0, 8) || formatDate(v.createdAt)).join(" → ") });
        else setError(t("No changes to apply"));
      } else {
        const plan = await window.agentEnv.previewSkillVersion(id, version.backupId);
        onClose();
        onReviewVersion?.(plan);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(""); }
  };
  const dialogRef = useRef<HTMLElement>(null);
  const initialFocusRef = useRef<HTMLButtonElement>(null);
  const [records, setRecords] = useState<SkillSummary[]>();
  const [error, setError] = useState("");
  const [maximized, setMaximized] = useState(false);
  const [evidence, setEvidence] = useState<{ record: SkillSummary; path: string }>();
  useModalDialog({ open: true, dialogRef, initialFocusRef, dismissDisabled: !!busy, onDismiss: onClose });
  useEffect(() => {
    let active = true;
    void window.agentEnv.listSkillVersions(id).then(rows => { if (active) setVersions(rows); })
      .catch(error => { if (active) { setVersions([]); setError(String(error)); } });
    void window.agentEnv.listSkillSummaries(id).then((next) => { if (active) setRecords(next); })
      .catch((error) => { if (active) setError(String(error)); });
    return () => { active = false; };
  }, [id]);
  return <><ModalFrame size="wide" dismissDisabled={!!busy} suspended={Boolean(evidence || comparison)} ariaLabel={t("Version history")} className="ui-dialog-shell" maximized={maximized}
    dialogRef={dialogRef} onDismiss={onClose}>
    <DialogHeader title={t("Version history")} description={id} actions={<IconButton label={t(maximized ? "Restore" : "Maximize preview")} onClick={() => setMaximized(!maximized)}>
      {maximized ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
    </IconButton>} />
    <DialogBody>
      <TabBar<"versions" | "summaries"> label={t("Version history")} value={tab} onChange={next => { setTab(next); setBase(undefined); }}
        options={[{ value: "versions", label: t("Saved versions") }, { value: "summaries", label: t("Update summaries") }]} />
      {error && <Notice tone="warning" role="alert">{error}</Notice>}
      {tab === "versions" ? !versions ? <p role="status">{t("Loading...")}</p> : !versions.length
        ? <p>{t("No earlier Skill versions are available.")}</p>
        : versions.map(version => <ResourceRow icon={<History size={15} />} key={version.backupId}
          title={formatDate(version.createdAt)} metadata={(version.revision || version.contentHash)?.slice(0, 8)}
          description={<span title={version.source}>{version.source}</span>} actions={<>
            {base ? base === version
              ? <Button size="compact" disabled={!!busy} onClick={() => setBase(undefined)}>{t("Cancel comparison")}</Button>
              : <Button size="compact" disabled={!!busy} busy={busy === version.backupId}
                  onClick={() => void review(version, base)}>{t("Compare")}</Button>
              : <>
                {versions.length > 1 && <IconButton size="compact" variant="ghost" disabled={!!busy}
                  label={t("Compare versions")} onClick={() => { setError(""); setBase(version); }}><GitCompare /></IconButton>}
                {onReviewVersion && <Button size="compact" busy={busy === version.backupId} disabled={!!busy}
                  onClick={() => void review(version)}>{t("Preview restore")}</Button>}
              </>}
          </>} />)
        : !records ? <p role="status">{t("Loading...")}</p> : !records.length ? <p>{t("No saved summaries. Generate one from an update preview.")}</p> : records.map((record) => <details key={record.key} open={records.length === 1}>
        <summary>{new Date(record.generatedAt).toLocaleString()} · {record.beforeHash.slice(0, 7)} → {record.afterHash.slice(0, 7)}</summary>
        <SkillSummaryContent summary={record} onViewFile={(path) => setEvidence({ record, path })} />
      </details>)}
    </DialogBody>
    <DialogFooter><Button ref={initialFocusRef} disabled={!!busy} onClick={onClose}>{t("Close")}</Button></DialogFooter>
  </ModalFrame>
  {comparison && <DiffWorkspaceDialog open changes={comparison.changes} initialPath={comparison.changes[0].path}
    title={comparison.title} onClose={() => setComparison(undefined)} />}
  {evidence ? <DiffWorkspaceDialog open changes={evidence.record.files.map((file) => ({ ...file, before: "", after: "", action: "write" as const }))}
    initialPath={evidence.path} title={t("Update summaries")} onClose={() => setEvidence(undefined)} /> : null}</>;
};
