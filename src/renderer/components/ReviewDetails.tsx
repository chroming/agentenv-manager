import type { ReactNode } from "react";
import { Minus, Pencil, Plus } from "lucide-react";
import type { ActivationPreview, SkillInventoryEntry } from "../../shared/types";
import { copyStatus, runtimeFields } from "../deploymentEvidence";
import { useI18n } from "../i18n";
import { CopyPathButton } from "./CopyPathButton";

export function PathDetail({ path }: { path: string }) {
  return <div className="review-path"><span>{path}</span><CopyPathButton path={path} /></div>;
}

export function EvidenceRow({ name, state, detail, children }: {
  name: ReactNode; state?: ReactNode; detail?: ReactNode; children?: ReactNode;
}) {
  return <details className="review-evidence">
    <summary><span>{name}</span><span>{state}</span><span>{detail}</span></summary>
    <div className="deployment-path">{children}</div>
  </details>;
}

export function CopyEvidence({ item, id, name, sharedPath = false }: { item: SkillInventoryEntry; id: string; name: ReactNode; sharedPath?: boolean }) {
  const { t } = useI18n();
  const { source, status, manual, issues } = runtimeFields(item, id, t);
  const method = item.installMethod === "linked" ? t("Live link") : item.installMethod === "copied" ? t("Copied") : undefined;
  return <>
    <EvidenceRow name={name} state={copyStatus(item, t)} detail={manual ? status + " · " + t("Explicit only") : status}>
      <div>{[source, method, item.contentHash && t("Version") + ": " + item.contentHash.slice(0, 8)].filter(Boolean).join(" · ")}</div>
      {!sharedPath && <PathDetail path={item.path} />}
    </EvidenceRow>
    {issues.map(message => <div key={message} className="review-issue">{message}</div>)}
  </>;
}

export function ChangeLine({ action, path, name }: { action: string; path: string; name?: string }) {
  const { t } = useI18n();
  const Icon = action === "remove" ? Minus : action === "install" ? Plus : Pencil;
  return <div className="review-change" data-remove={action === "remove" || undefined}>
    <span><Icon size={13} aria-hidden />{t(action === "remove" ? "Remove" : action === "install" ? "Install" : action === "replace" ? "Replace" : "Write")}</span>
    <span>{name && path.split(/[\\/]/).pop() !== name && <span>{name}<br /></span>}{path}</span>
  </div>;
}

// Group only exact siblings; never normalize paths or hide a removal behind a disclosure.
export function RemovalPaths({ items }: { items: Array<{ path: string; name?: string }> }) {
  const { t } = useI18n();
  const folders = new Map<string, typeof items>();
  for (const item of items) {
    const end = item.path.lastIndexOf(item.path.includes("/") ? "/" : "\\") + 1;
    const folder = end && end < item.path.length ? item.path.slice(0, end) : "";
    if (!folders.has(folder)) folders.set(folder, []);
    folders.get(folder)!.push(item);
  }
  return <>{[...folders].map(([folder, rows]) => folder && rows.length >= 3 ?
    <div className="review-removals" key={folder}>
      <div className="review-change" data-remove>
        <span><Minus size={13} aria-hidden />{t("Remove")} ({rows.length})</span>
        <span>{folder}</span>
      </div>
      <ul>{rows.map(({ name, path }, i) => {
        const file = path.slice(folder.length);
        return <li key={i} title={path}>{name && name !== file ? name + " · " : ""}{file}</li>;
      })}</ul>
    </div> : rows.map((row, i) => <ChangeLine key={i} action="remove" path={row.path} name={row.name} />))}</>;
}

export function PlanChanges({ plan, compact = false }: { plan: ActivationPreview; compact?: boolean }) {
  const { t } = useI18n();
  const changes = [...plan.changes, ...plan.resourceChanges];
  const removed = new Set(changes.filter(change => change.action === "remove").map(change => change.path));
  const rest = changes.filter(change => change.action !== "remove");
  const lines = rest.map((change, index) => <ChangeLine key={index} action={change.action ?? "write"}
    path={change.path} name={"name" in change ? change.name : undefined} />);
  const reviewed = plan.issues.filter(issue => issue.code === "outside-skill-removal" &&
    issue.disposition === "review" && issue.path && removed.has(issue.path));
  const grouped = new Set(reviewed.length > 1 ? reviewed : []);
  return <div className="review-plan">
    {grouped.size > 0 && <details>
      <summary>{t("Review removal of {{count}} unmanaged Skills", { count: grouped.size })}</summary>
      {reviewed.map(issue => <div key={issue.id}>{issue.message}</div>)}
    </details>}
    {plan.issues.filter(issue => !grouped.has(issue) && (compact || issue.disposition !== "notice")).map(issue =>
      <div key={issue.id}>{issue.message}{issue.path && !removed.has(issue.path) && <div className="deployment-path">{issue.path}</div>}</div>)}
    <RemovalPaths items={changes.filter(change => change.action === "remove")} />
    {compact && rest.length ? <details><summary>{t(removed.size ? "Other changed paths" : "Affected paths")} ({rest.length})</summary>{lines}</details> : lines}
  </div>;
}
