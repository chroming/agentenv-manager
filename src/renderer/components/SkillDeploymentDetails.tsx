import type { ProjectSummary, SkillInventoryEntry, SkillLibraryEntry, TargetManagementState } from "../../shared/types";
import { copyStatus, previousInstalls, runtimeEvidence } from "../deploymentEvidence";
import { useI18n } from "../i18n";
import { projectSnapshotCache } from "../projectSnapshotCache";
import { targetNameFor, type TargetNameIndex } from "../targetPresentation";
import { DetailList, TextAction } from "./ui";

export function SkillDeploymentDetails({ skill, inventory, notice, states, projects, names, onAgent, onProject }: {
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
  const matches = projects.flatMap((project) => {
    const snapshot = projectSnapshotCache.get(project.id);
    if (!snapshot || snapshot.projectRoot !== project.rootPath || !skill.contentHash) return [];
    return snapshot.resources.filter((item) => item.kind === "skill" && item.contentHash === skill.contentHash)
      .map((item) => ({ project, path: item.relativePath }));
  });
  return <DetailList items={[
    { label: t("Agent copies"), value: <>
      {notice && <div>{notice}</div>}
      {!observed.length && !notice && t("No detected copies")}
      {[...copies].map(([key, group]) => <div key={key} className="deployment-copy">
        {group.flatMap((item) => item.foundIn.map((id) => {
          const name = targetNameFor(id, names, id);
          const method = item.installMethod === "linked" ? t("Live link") : item.installMethod === "copied" ? t("Copied") : undefined;
          return <div key={id}>
            {names[id] ? <TextAction onClick={() => onAgent(id)}>{name}</TextAction> : name}
            {" · "}{[method, copyStatus(item, t), runtimeEvidence(item, id, t)].filter(Boolean).join(" · ")}
          </div>;
        }))}
        <div className="deployment-path">{[group[0].contentHash?.slice(0, 8), group[0].path].filter(Boolean).join(" · ")}</div>
      </div>)}
    </> },
    ...(previous.length ? [{ label: t("Last applied · not verified"), value: previous.map(({ state, receipt }) => {
      const name = targetNameFor(state.targetId, names, state.targetId);
      return <div key={state.targetId + receipt.path} className="deployment-copy">
        {names[state.targetId] ? <TextAction onClick={() => onAgent(state.targetId)}>{name}</TextAction> : name}
        {" · "}{[state.activeProfileName, state.lastAppliedAt && formatDate(state.lastAppliedAt),
          receipt.invocationMode === "manual" && t("Explicit only"), receipt.contentHash?.slice(0, 8)].filter(Boolean).join(" · ")}
        <div className="deployment-path">{receipt.path}</div>
      </div>;
    }) }] : []),
    ...(matches.length ? [{ label: t("Matching Workspace snapshots"), value: matches.map(({ project, path }) =>
      <div key={project.id + path}><TextAction onClick={() => onProject(project.id)}>{[project.deviceName, project.name].filter(Boolean).join(" · ")}</TextAction> · {path}</div>) }] : [])
  ]} />;
}
