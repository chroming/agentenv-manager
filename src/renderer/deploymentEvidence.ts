import type { SkillInventoryEntry, TargetManagementState, TargetInfo } from "../shared/types";
import type { TranslationValues } from "./i18n";

type Translate = (key: string, values?: TranslationValues) => string;

export const runtimeEvidence = (item: SkillInventoryEntry, targetId: string, t: Translate) => {
  const perAgent = item.runtimeStates?.find((state) => state.targetId === targetId);
  const availability = perAgent?.availability ?? (item.foundIn.length === 1 ? item.runtimeAvailability : undefined);
  const verified = (perAgent?.confidence ?? item.runtimeConfidence) === "verified";
  const status = availability === "shadowed" ? "Shadowed" : availability === "disabled" ? "Disabled" :
    availability === "enabled" ? verified ? "Enabled" : "Likely enabled" : "Not verified";
  const source = item.externalEvidence?.displayName ?? (item.sharedLocation ? t("Shared folder") :
    item.locationRole === "compatibility-runtime" ? t("Compatibility folder") : undefined);
  const manual = item.invocationMode === "manual" && (!item.invocationTargetId || item.invocationTargetId === targetId);
  return [source, t(status), manual && t("Explicit only"), ...new Set((perAgent?.issues ?? item.runtimeIssues ?? []).map((issue) => issue.message))]
    .filter(Boolean).join(" · ");
};

export const copyStatus = (item: SkillInventoryEntry, t: Translate) =>
  item.status !== "managed" ? t("Outside AgentEnv") : item.contentMatchesLibrary === false ? t("Changes pending")
    : item.contentMatchesLibrary === true ? t("Up to date") : t("Not checked");

export const deploymentName = (target: TargetInfo) => target.location
  ? target.location.agentName + " · SSH · " + target.location.deviceName : target.name;

export function previousInstalls(id: string, states: TargetManagementState[], observed: SkillInventoryEntry[]) {
  return states.flatMap((state) => [
    ...(state.remoteDeployment ?? []).filter((entry) => entry.kind === "skill" && entry.id === id),
    ...(state.skillReceipts ?? []).filter((receipt) =>
      receipt.libraryId === id && receipt.outcome === "managed-active" && !receipt.localOverride &&
      !observed.some((item) => item.foundIn.includes(state.targetId) && (!receipt.path || receipt.path === item.path))
    )
  ].map((receipt) => ({ state, receipt })));
}
