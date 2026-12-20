import { useEffect, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { RotateCw, Sparkles } from "lucide-react";
import type { AIAnalysisSubject, AIAnalysisPreview, AIAnalysisRecord } from "../../shared/aiAssistance";
import { useAIPreferences } from "../hooks/useAIPreferences";
import { useI18n } from "../i18n";
import { Button, DialogBody, DialogFooter, EmptyState, IconButton, InteractiveStatus, Notice, TextAction } from "./ui";
import { AIReviewHeading } from "./AIReviewHeading";
import { SyntaxCodePreview } from "./SyntaxCodePreview";
import { AIServiceSetup } from "./AIServiceSetup";
import { AIReviewFindings, splitAIReviewFindings } from "./AIReviewFindings";
import { AIOriginalResponse, AIResponseNotice } from "./AIResponseNotice";
import { useAIRequestProgress } from "../hooks/useAIRequestProgress";
import { AIErrorNotice } from "./AIErrorNotice";

export const AIAnalysisReview = ({ subject, standalone = false, onClose, closeRef, actionsTarget }: {
  subject: AIAnalysisSubject; standalone?: boolean; onClose?(): void; closeRef?: Ref<HTMLButtonElement>; actionsTarget?: HTMLElement | null;
}) => {
  const { t, locale, formatDate } = useI18n();
  const prefs = useAIPreferences();
  const allowed = prefs.enabled(subject.kind);
  const [preview, setPreview] = useState<AIAnalysisPreview>();
  const objectIdentity = JSON.stringify(subject.kind === "profile" ? [subject.kind, subject.profileId, subject.targetId]
    : subject.kind === "comparison" ? [subject.kind, subject.runId] : subject.kind === "worktree" ? [subject.kind, subject.commonDir, subject.path, subject.titles] : [subject.kind, subject.objectId ?? subject.documents]);
  const [result, setResult] = useState<{ owner: string; value: AIAnalysisRecord }>();
  const record = result?.owner === objectIdentity ? result.value : undefined;
  const setRecord = (value: AIAnalysisRecord | undefined) => {
    setResult((old) => value ? { owner: objectIdentity, value } : old?.owner === objectIdentity ? old : undefined);
  };
  const [configuring, setConfiguring] = useState(false);
  const [needsConfig, setNeedsConfig] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"loading" | "generating" | undefined>();
  const [evidence, setEvidence] = useState("");
  const active = useRef(true);
  const request = useRef("");
  const progress = useAIRequestProgress(request);
  const cancelled = useRef(false);
  const revealRequested = useRef(false);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const [stopped, setStopped] = useState(false);
  const identity = JSON.stringify([subject, locale]);
  const currentIdentity = useRef(identity); currentIdentity.current = identity;
  useEffect(() => {
    active.current = true; setPreview(undefined); setError(""); setEvidence(""); setBusy(undefined); setConfiguring(false); setNeedsConfig(false);
    revealRequested.current = false; setStopped(false);
    let valid = true;
    const saved = subject.kind === "worktree";
    const load = saved ? window.agentEnv?.prepareAIAnalysis?.(subject, locale, "saved") : window.agentEnv?.prepareAIAnalysis?.(subject, locale);
    void load?.then((value) => { if (valid) { setPreview(value); setRecord(value.cached); } })
      .catch((error) => { if (valid) setError(String(error)); });
    return () => { valid = false; active.current = false; if (request.current) void window.agentEnv.cancelAIAnalysis(request.current); };
  }, [identity]);
  useEffect(() => {
    if (!allowed && request.current) void window.agentEnv.cancelAIAnalysis(request.current);
  }, [allowed]);
  useEffect(() => {
    if (revealRequested.current && !busy && (error || needsConfig || record || stopped)) {
      feedbackRef.current?.scrollIntoView?.({ block: "start", behavior: "instant" });
      revealRequested.current = false;
    }
  }, [busy, error, needsConfig, record, stopped]);
  const prepare = async (retrySave = false) => {
    if ((!allowed && !retrySave) || busy) return;
    setBusy("loading"); setError(""); setStopped(false); cancelled.current = false; revealRequested.current = true;
    try {
      const value = subject.kind === "worktree" ? undefined : await window.agentEnv.prepareAIAnalysis(subject, locale);
      const config = retrySave ? { endpoint: "", model: "" } : await window.agentEnv.readSkillSummaryConfig();
      if (active.current && currentIdentity.current === identity) {
        if (value) { setPreview(value); setRecord(value.cached); }
        if (!retrySave && (!config.model || !config.endpoint)) { setNeedsConfig(true); return; }
        setNeedsConfig(false); setBusy("generating");
        const id = crypto.randomUUID(); request.current = id;
        try {
          const generated = await window.agentEnv.generateAIAnalysis({ subject, locale, expectedKey: value?.key ?? (retrySave ? record?.key : undefined), requestId: id,
            expectedEndpoint: config.endpoint, expectedModel: config.model, confirmed: true, regenerate: Boolean(record) && !retrySave, retrySave });
          if (active.current && currentIdentity.current === identity) {
            setRecord(generated);
            if (subject.kind === "worktree") setPreview({ key: generated.key, documents: [], warnings: [], partial: generated.partial, snapshotStatus: "saved" });
          }
        } finally { if (request.current === id) request.current = ""; }
      }
    } catch (error) { if (active.current && currentIdentity.current === identity) {
      if (cancelled.current) setStopped(true);
      else setError(String(error));
    } }
    finally { if (active.current && currentIdentity.current === identity) setBusy(undefined); }
  };
  const action = subject.kind === "comparison" ? "Analyze results" : subject.kind === "duplicates" ? "Analyze differences" : subject.kind === "worktree" ? "Analyze retention" : "Analyze Profile";
  const heading = subject.kind === "duplicates" ? "Duplicate Skill analysis" : subject.kind === "worktree" ? "Worktree retention analysis" : "AI analysis";
  const partialMessage = "Partial analysis: some evidence is unavailable or could not be verified.";
  const shownDocument = record?.documents.find((doc) => doc.id === evidence);
  const priority = { risk: 0, unclassified: 1, suggestion: 2, observation: 3 };
  const findings = [...(record?.findings ?? [])].sort((a, b) => priority[a.category] - priority[b.category])
    .map((finding) => ({ ...finding, risk: finding.category === "risk" || finding.category === "unclassified",
      note: finding.category === "unclassified" ? t("Unclassified finding") : finding.evidenceStatus === "unverified" ? t("Evidence could not be verified") : undefined }));
  const { visible: visibleFindings, remaining: remainingFindings } = splitAIReviewFindings(findings);
  if (!allowed && !record && !standalone) return null;
  const actions = <>
    {busy === "generating" ? <Button onClick={() => { cancelled.current = true; void window.agentEnv.cancelAIAnalysis(request.current); }}>{t("Stop")}</Button> : null}
    {allowed && record ? <IconButton label={t("Regenerate")} busy={Boolean(busy)} disabled={configuring} onClick={() => void prepare()}><RotateCw size={15} /></IconButton>
      : allowed ? <Button variant={standalone && !record ? "primary" : "secondary"} icon={record ? <RotateCw size={15} /> : <Sparkles size={15} />} busy={Boolean(busy)} disabled={Boolean(busy || configuring)} onClick={() => void prepare()}>{t(record ? "Regenerate" : action)}</Button> : null}
  </>;
  const closeAction = <Button ref={closeRef} variant={record ? "primary" : "secondary"} onClick={onClose}>{t("Close")}</Button>;
  const content = <>
    {standalone && !record && !error && !configuring && !needsConfig ? <EmptyState icon={<Sparkles size={20} />} title={t("Review before applying")}
      description={t("Find conflicting instructions, resource gaps and practical improvements. Your Profile will not be changed.")} /> : null}
    <div ref={feedbackRef} />
    {stopped ? <Notice role="status">{t("Cancelled")}</Notice> : null}
    {busy === "generating" ? <div role="status"><InteractiveStatus busy statusKind="working" label={progress ?? t("Analyzing")} /></div> : null}
    {error ? <AIErrorNotice message={error} disabled={Boolean(busy)} onRetry={allowed && !configuring ? () => void prepare() : undefined} onConfigure={allowed && !configuring ? () => setConfiguring(true) : undefined} /> : null}
    {preview?.cacheDamaged && (!record || record.key !== preview.key) ? <Notice tone="warning">{t("Saved analysis is unreadable. Generate a new analysis; the old file will be preserved for diagnostics.")}</Notice> : null}
    {needsConfig || configuring ? <AIServiceSetup editing={configuring} onEditingChange={setConfiguring} onSaved={() => { setNeedsConfig(false); setError(""); }} /> : null}
    {record ? <div className="skill-summary-content">
      {preview?.snapshotStatus === "saved" ? <p className="muted">{t("Saved analysis. Analyze again to read the latest state.")}</p>
        : (!preview || record.key !== preview.key) ? <Notice tone="warning">{t("Inputs changed. This is the previous analysis; regenerate to analyze the current content.")}</Notice> : null}
      {standalone ? <AIReviewHeading title={t("AI analysis")} actions={actions} /> : null}
      <p className="ai-review-overview">{record.overview}</p>
      <AIResponseNotice result={record} busy={Boolean(busy)} onRetrySave={() => void prepare(true)} />
      {record.partial && !record.responseIssues?.length ? <Notice tone="warning">{t(partialMessage)}</Notice> : null}
      <AIReviewFindings items={visibleFindings} />
      {remainingFindings.length > 0 && <details className="ai-review-details">
        <summary>{t("More findings ({{count}})", { count: remainingFindings.length })}</summary>
        <AIReviewFindings items={remainingFindings} />
      </details>}
      <details className="ai-review-details"><summary>{t("Evidence and scope")}</summary><div className="skill-summary-content">
      <p className="muted">{t("AI-generated")} · {record.model} · {formatDate(record.generatedAt)}</p>
      <div className="skill-summary-files">{[...new Set(record.findings.flatMap((finding) => finding.evidence))].map((id) => <TextAction key={id} onClick={() => setEvidence(evidence === id ? "" : id)}>{record.documents.find((doc) => doc.id === id)?.label ?? id}</TextAction>)}</div>
      {shownDocument ? <SyntaxCodePreview path="evidence.md" code={shownDocument.content} /> : null}
      {!!record.limitations.length && <ul className="review-reasons muted">
        {record.limitations.map((limitation, index) => <li key={index}>{t(limitation)}</li>)}
      </ul>}
      <AIOriginalResponse result={record} />
      <p className="muted">{t("AI review is not a safety guarantee. Check the original diff when in doubt.")}</p>
      </div></details>
    </div> : null}
  </>;
  return standalone ? <>
    <DialogBody><div className="skill-summary-content">{content}</div></DialogBody>
    <DialogFooter>{record ? closeAction : <>{closeAction}{actions}</>}</DialogFooter>
  </> : <section className="skill-summary-review skill-summary-review--embedded" aria-label={t("AI analysis")}>
    {actionsTarget ? createPortal(actions, actionsTarget) : null}
    {record || !actionsTarget ? <AIReviewHeading title={record ? t(heading) : undefined} actions={actionsTarget ? undefined : actions} /> : null}
    {content}
  </section>;
};
