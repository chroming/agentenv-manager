import { useEffect, useRef, useState } from "react";
import type { ActivationPreview, EnvironmentEvent, NativeInstructionSnapshot, NativeInstructionsInspectionIssue, NativeMcpConnection, NativeMcpInspectionIssue, SkillInventoryEntry, TargetInfo, TargetManagementState } from "../../shared/types";
import { useModalDialog } from "../hooks/useModalDialog";
import { useI18n } from "../i18n";
import { profileDeploymentStatusLabels, summarizeProfileApplications } from "../profileSummary";
import { activationPreviewHasWork } from "../activationPreview";
import { agentSkillGroups, deploymentName } from "../deploymentEvidence";
import { ArrowRight } from "lucide-react";
import { TabBar, Button, ControlGroup, DetailList, DialogBody, DialogFooter, DialogHeader, IconButton, ModalFrame, TextAction } from "./ui";
import { DiagnosticMessage } from "./ui/DiagnosticCopyButton";

import { CopyEvidence, EvidenceRow, PathDetail, PlanChanges } from "./ReviewDetails";

function History({ events }: { events: EnvironmentEvent[] }) {
  const { t, formatDate } = useI18n();
  const groups = new Map<string, EnvironmentEvent[]>();
  for (const event of events) {
    const key = event.at + ":" + (event.kind === "Profile" ? "profile" : "detected");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(event);
  }
  return <DetailList items={[...groups].map(([key, rows]) => ({
    key,
    label: formatDate(rows[0].at) + "\n" + (rows[0].kind === "Profile" ? "AgentEnv" : t("Detected")),
    value: rows.map((event, index) => <div className="review-event" key={index}>
      <span>{t(event.kind)}</span><span>{event.name}</span><span>{t(event.action)}</span>
    </div>)
  }))} />;
}

export type DeploymentView = { kind: "agent"; target: TargetInfo } | { kind: "profile"; id: string; name: string };

function DeploymentRow({ target, state, profileId, label, onSelect }: {
  target?: TargetInfo; state: TargetManagementState; profileId: string; label: string; onSelect(id: string): void;
}) {
  const { t, formatDate } = useI18n();
  const [checking, setChecking] = useState(false);
  const [differences, setDifferences] = useState<ActivationPreview>();
  const [error, setError] = useState("");
  const check = async () => {
    setChecking(true); setError(""); setDifferences(undefined);
    try {
      const preview = await window.agentEnv.previewApply(profileId, state.targetId);
      setDifferences(preview);
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setChecking(false); }
  };
  return <DetailList items={[{
    label: target ? deploymentName(target) : state.targetId,
    value: <>
      {[target ? label : t("Unavailable"), state.lastAppliedAt && formatDate(state.lastAppliedAt)].filter(Boolean).join(" · ")}
      {state.lifecycleReason && <div>{state.lifecycleReason}</div>}
      {error && <DiagnosticMessage message={error} />}
      {differences && <>
        <PlanChanges plan={differences} />
        {!differences.changes.length && !differences.resourceChanges.length &&
          !differences.issues.some(issue => issue.disposition !== "notice") &&
          t(activationPreviewHasWork(differences) ? "Management records only" : "No changes to apply")}
      </>}
    </>,
    action: target && <ControlGroup density="compact">
      <Button size="compact" busy={checking} disabled={checking} onClick={() => void check()}>
        {t(differences || error ? "Check again" : "Check differences")}
      </Button>
      <IconButton variant="ghost" size="compact" label={t("Select Agent") + ": " + deploymentName(target)}
        onClick={() => onSelect(state.targetId)}><ArrowRight /></IconButton>
    </ControlGroup>
  }]} />;
}

export function DeploymentDialog({ view, targets, states, inventory, scanReady, checking, mcp, issues, snapshots, instructionIssues, onLocalSkills, onClose, onSelect }: {
  view: DeploymentView; targets: TargetInfo[]; states: TargetManagementState[]; inventory: SkillInventoryEntry[];
  snapshots: NativeInstructionSnapshot[]; instructionIssues: NativeInstructionsInspectionIssue[];
  scanReady: boolean; checking: boolean; mcp?: NativeMcpConnection[]; issues: NativeMcpInspectionIssue[];
  onLocalSkills?(): void; onClose(): void; onSelect(id: string): void;
}) {
  const { t, formatDate } = useI18n();
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useModalDialog({ open: true, dialogRef, initialFocusRef: closeRef, onDismiss: onClose });
  const agent = view.kind === "agent" ? view.target : undefined;
  const title = t(agent ? "Inspect environment" : "Profile deployments");
  const [tab, setTab] = useState<"current" | "history">("current");
  const [events, setEvents] = useState<Awaited<ReturnType<typeof window.agentEnv.environmentHistory>>>();
  const [failure, setFailure] = useState("");
  useEffect(() => {
    if (!agent || tab !== "history") return;
    let active = true;
    setFailure("");
    setEvents(undefined);
    void window.agentEnv.environmentHistory(agent.id).then(rows => {
      if (active) setEvents(rows);
    }).catch(error => { if (active) setFailure(String(error)); });
    return () => { active = false; };
  }, [agent?.id, tab, inventory, mcp, snapshots, states]);
  const state = states.find((row) => row.targetId === agent?.id);
  const deployments = view.kind === "profile" ? summarizeProfileApplications(view.id, states, targets) : undefined;
  const connections = mcp?.filter((row) => row.targetId === agent?.id);
  const byPath = new Map<string, string[]>();
  for (const row of connections ?? []) {
    const names = byPath.get(row.sourcePath) ?? [];
    names.push(row.name + " · " + t(row.enabled ? "Enabled" : "Disabled"));
    byPath.set(row.sourcePath, names);
  }
  const skills = agent ? agentSkillGroups(inventory, agent.id) : [];
  const instructions = new Map(agent?.health.checks.filter((row) => row.id === "instructions")
    .map((row) => [row.path, t(row.exists ? "Detected" : "Not detected")]));
  for (const row of snapshots) if (row.targetId === agent?.id) instructions.set(row.path, t("Detected"));
  for (const row of instructionIssues) if (row.targetId === agent?.id) instructions.set(row.path, row.message);
  return <ModalFrame className="ui-dialog-shell" size="wide" ariaLabel={title} dialogRef={dialogRef} onDismiss={onClose}>
    <DialogHeader title={title} description={view.kind === "agent" ? deploymentName(view.target) : view.name} />
    <DialogBody>
      {agent && !agent.location && <TabBar<"current" | "history"> label={title} value={tab} onChange={setTab}
        options={[{ value: "current", label: t("Current setup") }, { value: "history", label: t("History") }]} />}
      {agent && tab === "history" && (failure ? <DiagnosticMessage message={failure} /> : !events
        ? <p role="status">{t("Loading...")}</p> : !events.length ? <p>{t("No changes recorded yet.")}</p>
        : <History events={events} />)}
      {agent && tab === "current" && <DetailList items={[
        { label: t("Profile"), value: state?.activeProfileName ?? t("Not applied"),
          action: state?.activeProfileId && <TextAction onClick={() => onSelect(agent.id)}>{t("Open Profile")}</TextAction> },
        ...(state?.lastAppliedAt ? [{ label: t("Last applied"), value: formatDate(state.lastAppliedAt) }] : []),
        ...(agent.location ? [{
          label: t("Last applied · not verified"),
          value: state?.remoteDeployment?.length ? state.remoteDeployment.map(item =>
            <EvidenceRow key={item.path} name={item.kind === "skill" ? item.id : t("Instructions")}
              state={item.invocationMode === "manual" && t("Explicit only")} detail={item.contentHash.slice(0, 8)}>
              <PathDetail path={item.path} />
            </EvidenceRow>) : t("Not verified")
        }] : [
        { label: t("Instructions"), value: instructions.size ? [...instructions].map(([path, status]) =>
          <div key={path}>{status}<PathDetail path={path} /></div>) : t("Not verified") },
        { label: "MCP", value: <>
          {!byPath.size && !issues.some((issue) => issue.targetId === agent.id) && t(connections ? "None" : "Not checked")}
          {[...byPath].map(([path, names]) => <div key={path}>{names.join("\n")}<PathDetail path={path} /></div>)}
          {issues.filter((issue) => issue.targetId === agent.id).map((issue) => issue.message).join("\n")}
        </> },
        { label: t("Skills") + (skills.length ? " (" + skills.length + ")" : ""), action: onLocalSkills && <TextAction onClick={onLocalSkills}>{t("Local Skills")}</TextAction>, value: <>
          {!scanReady && <div>{t(checking ? "Checking local Skills" : "Scan incomplete. Refresh Local Skills to check Agent copies.")}</div>}
          {scanReady && !skills.length && t("No detected copies")}
          {skills.map(({ name, copies }) => <div key={name}>
            {copies.length > 1 && <div>{name} · {t("Multiple locations")} ({copies.length})</div>}
            {copies.map(item => <CopyEvidence key={item.path} item={item} id={agent.id}
              name={copies.length > 1 ? item.path : name} />)}
          </div>)}
        </> }
        ])
      ]} />}
      {view.kind === "profile" && deployments?.applications.map(({ target, state: application }, index) =>
        <DeploymentRow key={application.targetId} target={target} state={application} profileId={view.id}
          label={t(profileDeploymentStatusLabels[deployments.items[index].state])} onSelect={onSelect} />)}
    </DialogBody>
    <DialogFooter><Button ref={closeRef} onClick={onClose}>{t("Close")}</Button></DialogFooter>
  </ModalFrame>;
}
