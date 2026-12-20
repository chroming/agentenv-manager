import { CopyEvidence, EvidenceRow, PathDetail } from "./ReviewDetails";
import type { ProjectSummary, SkillInventoryEntry, SkillLibraryEntry, TargetManagementState } from "../../shared/types";
import { previousInstalls, runtimeName, deploymentName } from "../deploymentEvidence";
import { useI18n } from "../i18n";
import { projectSnapshotCache } from "../projectSnapshotCache";
import { targetNameFor, type TargetNameIndex } from "../targetPresentation";
import { DetailList, TextAction } from "./ui";

export function SkillDeploymentDetails({ targets, skill, inventory, notice, states, projects, names, onAgent, onProject }: {
  targets?: import("../../shared/types").TargetInfo[];
  skill: SkillLibraryEntry; inventory: SkillInventoryEntry[]; notice?: string;
  states: TargetManagementState[]; projects: ProjectSummary[]; names: TargetNameIndex;
  onAgent(id: string): void; onProject(id: string): void;
}) {
  const { t, formatDate } = useI18n();
  const observed = inventory.filter((item) => (item.libraryId ?? item.id) === skill.id);
  const copies = new Map<string, SkillInventoryEntry[]>();
  for (const item of observed) {
    const key = JSON.stringify([item.path, item.contentHash]);
    const group = copies.get(key) ?? [];
    group.push(item);
    copies.set(key, group);
  }
  const previous = previousInstalls(skill.id, states, observed);
  const unseen = targets?.filter(target => !observed.some(row => row.foundIn.includes(target.id)) &&
    !previous.some(row => row.state.targetId === target.id)) ?? [];
  const runtimeNames = new Set([skill.name, ...observed.map(runtimeName)]);
  const others = inventory.filter(item => (item.libraryId ?? item.id) !== skill.id && runtimeNames.has(runtimeName(item)));
  const matches = projects.flatMap((project) => {
    const snapshot = projectSnapshotCache.get(project.id);
    if (!snapshot || snapshot.projectRoot !== project.rootPath) return [];
    return snapshot.resources.filter((item) => item.kind === "skill" && (runtimeNames.has(item.name) ||
      Boolean(skill.contentHash && item.contentHash === skill.contentHash)))
      .map((item) => ({ project, path: item.relativePath, item }));
  });
  return <DetailList items={[
    { label: t("Agent copies"), value: <>
      {notice && <div>{notice}</div>}
      {!observed.length && !notice && t("No detected copies")}
      {[...copies].map(([key, group]) => <div key={key} className="deployment-copy">
        {group.flatMap((item) => item.foundIn.map((id) => {
          const name = targetNameFor(id, names, id);
          return <CopyEvidence sharedPath={group.length > 1 || item.foundIn.length > 1} key={id} item={item} id={id} name={names[id] ?
            <TextAction onClick={() => onAgent(id)}>{name}</TextAction> : name} />;
        }))}
        {(group.length > 1 || group[0].foundIn.length > 1) && <PathDetail path={group[0].path} />}
      </div>)}
    </> },
    ...(others.length ? [{ label: t("Same runtime name"), value: others.map(item =>
      <div key={item.path + item.foundIn.join()} className="deployment-copy">
        {item.foundIn.map(id => <CopyEvidence key={id} item={item} id={id} sharedPath name={targetNameFor(id, names, id)} />)}
        <PathDetail path={item.path} />
      </div>) }] : []),
    ...(!notice && unseen.length ? [{ label: t("No deployment evidence"), value: <details className="review-technical"><summary>{t("Agents")} ({unseen.length})</summary>{unseen.map(target =>
      <div key={target.id}><TextAction onClick={() => onAgent(target.id)}>{deploymentName(target)}</TextAction>
        {" · " + t(target.location ? "Not verified" : "Not detected")}</div>)}</details> }] : []),
    ...(previous.length ? [{ label: t("Last applied · not verified"), value: previous.map(({ state, receipt }) => {
      const name = targetNameFor(state.targetId, names, state.targetId);
      return <EvidenceRow key={state.targetId + receipt.path}
        name={names[state.targetId] ? <TextAction onClick={() => onAgent(state.targetId)}>{name}</TextAction> : name}
        state={state.activeProfileName} detail={state.lastAppliedAt && formatDate(state.lastAppliedAt)}>
        {[receipt.invocationMode === "manual" && t("Explicit only"), receipt.contentHash?.slice(0, 8)].filter(Boolean).join(" · ")}
        {receipt.path && <PathDetail path={receipt.path} />}
      </EvidenceRow>;
    }) }] : []),
    ...(matches.length ? [{ label: t("Workspace snapshots"), value: matches.map(({ project, path, item }) =>
      <EvidenceRow key={project.id + path}
        name={<TextAction onClick={() => onProject(project.id)}>{[project.deviceName, project.name].filter(Boolean).join(" · ")}</TextAction>}
        state={item.consumerAgentIds.map(id => targetNameFor(id, names, id)).join(", ")} detail={t("Not verified")}>
        {item.contentHash && t("Version") + ": " + item.contentHash.slice(0, 8)}
        <PathDetail path={path} />
      </EvidenceRow>) }] : [])
  ]} />;
}
