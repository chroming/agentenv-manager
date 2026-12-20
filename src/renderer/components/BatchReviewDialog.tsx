import { useRef, useState, type ReactNode } from "react";
import { LoaderCircle, AlertTriangle } from "lucide-react";
import { useModalDialog } from "../hooks/useModalDialog";
import { useI18n } from "../i18n";
import { Badge, Button, ChoiceInput, DiagnosticMessage, DialogBody, DialogFooter, DialogHeader, ModalFrame, ResourceRow, TextAction } from "./ui";

type Impact = { profiles: string[]; groups: string[]; installs: string[] };

export interface BatchItem {
  id: string;
  name: string;
  detail?: string;
  icon: ReactNode;
  suggested?: boolean;
  prepare(selection: ReadonlySet<string>): Promise<{ detail: ReactNode; impact?: Impact; review?: boolean; commit?: () => Promise<void> }>;
}

type Result = { review?: boolean; impact?: Impact; detail?: ReactNode; commit?: () => Promise<void>; error?: string; done?: boolean };

export function BatchReviewDialog({ title, description, items, confirm, danger, suggestion, onClose, onChanged }: {
  title: string; description: string; items: BatchItem[]; confirm: string; danger?: boolean; suggestion?: string;
  onClose(): void; onChanged(): void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const stop = useRef(false);
  // Keep the reviewed selection stable when completed items disappear from the underlying view.
  const [rows] = useState(items);
  const [selected, setSelected] = useState(new Set<string>());
  const [results, setResults] = useState(new Map<string, Result>());
  const [stage, setStage] = useState<"pick" | "review" | "result">("pick");
  const [working, setWorking] = useState("");
  const [stopping, setStopping] = useState(false);
  const visible = rows.filter(row => stage === "pick" || (stage === "review" && results.has(row.id)) || selected.has(row.id));
  const ready = visible.filter(row => selected.has(row.id) && results.get(row.id)?.commit);
  const impacts = ready.flatMap(row => results.get(row.id)?.impact ?? []);
  const totals = (["profiles", "groups", "installs"] as const).map(key => ({
    label: key === "profiles" ? t("Profiles") : key === "groups" ? t("Groups") : t("Agent copies"),
    count: new Set(impacts.flatMap(item => item[key])).size
  })).filter(item => item.count);
  useModalDialog({ open: true, dialogRef: dialog, initialFocusRef: cancel, onDismiss: onClose, dismissDisabled: !!working });

  const run = async (apply: boolean) => {
    stop.current = false;
    setStopping(false);
    const queue = apply ? ready : visible.filter(row => selected.has(row.id) && !results.get(row.id)?.done);
    setStage(apply ? "result" : "review");
    let changed = false;
    const set = (id: string, result: Result) => setResults(current => new Map(current).set(id, result));
    try {
      for (const item of queue) {
        if (stop.current) break;
        setWorking(item.id);
        try {
          if (apply) {
            await results.get(item.id)!.commit!();
            changed = true;
            set(item.id, { done: true });
          } else {
            const result = await item.prepare(selected);
            if (result.review) setSelected(current => {
              const next = new Set(current);
              next.delete(item.id);
              return next;
            });
            set(item.id, result);
          }
        } catch (cause) {
          set(item.id, { error: cause instanceof Error ? cause.message : String(cause) });
        }
      }
    } finally {
      setWorking("");
      if (changed) onChanged();
    }
  };
  const pending = rows.filter(item => item.suggested);
  const toggle = (id: string) => setSelected(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return <ModalFrame size="wide" className="ui-dialog-shell" dialogRef={dialog} ariaLabel={title}
    onDismiss={onClose} dismissDisabled={!!working}>
    <DialogHeader title={title} description={description} actions={stage === "pick" && (!suggestion || pending.length > 0 || selected.size > 0) && (
      <TextAction onClick={() => setSelected(selected.size ? new Set() : new Set((suggestion ? pending : rows).map(item => item.id)))}
        disabled={!selected.size && !!suggestion && !pending.length}>
        {t(selected.size ? "Clear selection" : suggestion ?? "Select all")}
      </TextAction>
    )} />
    <DialogBody>
      {stage === "review" && !working && totals.length > 0 &&
        <div className="review-totals" role="status">{totals.map(item =>
          <span key={item.label}>{item.label}: {item.count}</span>)}</div>}
      {visible.map(item => {
        const result = results.get(item.id);
        const running = working === item.id;
        return <div key={item.id} className="review-unit">
          <ResourceRow title={item.name}
            description={item.detail} icon={item.icon}
            actions={running ? <LoaderCircle className="is-spinning" size={16} /> : result?.done ?
              <Badge tone="success">{t("Completed")}</Badge> : result?.error ?
              <Badge tone="danger"><AlertTriangle size={14} /> {t("Failed")}</Badge> : stage === "pick" || (stage === "review" && result?.commit) ?
              <>
                {stage === "review" && result?.review && !selected.has(item.id) &&
                  <Badge tone="warning">{t("Select to confirm")}</Badge>}
                <ChoiceInput type="checkbox" aria-label={item.name} checked={selected.has(item.id)} disabled={!!working}
                  onChange={() => toggle(item.id)} />
              </> : !result || result.commit ? t(working ? "Waiting" : "Skipped") : null} />
          {result?.error ? <div className="batch-detail"><DiagnosticMessage message={result.error} /></div> : result?.detail}
        </div>;
      })}
    </DialogBody>
    <DialogFooter>
      {working ? <Button disabled={stopping} onClick={() => { stop.current = true; setStopping(true); }}>{t(stopping ? "Stopping..." : "Stop")}</Button> : <>
        <Button ref={cancel} onClick={onClose}>{stage === "result" ? t("Close") : t("Cancel")}</Button>
        {stage === "review" && ![...results.values()].some(item => item.done) &&
          <Button onClick={() => { setResults(new Map()); setStage("pick"); }}>{t("Back")}</Button>}
        {stage === "result" ? visible.some(item => !results.get(item.id)?.done && (results.get(item.id)?.error || results.get(item.id)?.commit)) &&
          <Button onClick={() => void run(false)}>{t("Review again")}</Button>
          : stage === "pick" ? <Button variant="primary" disabled={!selected.size} onClick={() => void run(false)}>
            {t("Preview")} ({selected.size})</Button> :
          <Button variant={danger ? "danger" : "primary"} disabled={!ready.length} onClick={() => void run(true)}>
            {confirm} ({ready.length})</Button>}
      </>}
    </DialogFooter>
  </ModalFrame>;
}
