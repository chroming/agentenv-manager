import { PlanChanges } from "./ReviewDetails";
import { useState } from "react";
import type { ActivationPreview, ProfileDetail, TargetInfo, TargetManagementState } from "../../shared/types";
import { activationPreviewHasWork } from "../activationPreview";
import { deploymentName } from "../deploymentEvidence";
import { useI18n } from "../i18n";
import { summarizeProfileApplications } from "../profileSummary";
import { createValidationRows } from "../profileValidationRows";
import { AgentEndpointIcon } from "./AgentEndpointIcon";
import { BatchReviewDialog } from "./BatchReviewDialog";
import { DiffWorkspaceDialog } from "./DiffWorkspaceDialog";
import { Badge, TextAction } from "./ui";

export function BatchApplyDialog({ profile, targets, states, onChanged, onClose }: {
  profile: ProfileDetail; targets: TargetInfo[]; states: TargetManagementState[];
  onChanged(): void; onClose(): void;
}) {
  const { t } = useI18n();
  const [diff, setDiff] = useState<ActivationPreview>();
  const summary = summarizeProfileApplications(profile.id, states, targets);
  return <>
    <BatchReviewDialog title={t("Apply to Agents")} description={profile.manifest.name}
      confirm={t("Apply")} suggestion={t("Select pending")} onChanged={onChanged} onClose={onClose}
      items={targets.map(target => {
        const active = states.find(state => state.targetId === target.id);
        const index = summary.applications.findIndex(entry => entry.state.targetId === target.id);
        const pending = summary.items[index]?.state === "pending";
        return {
          id: target.id, name: deploymentName(target), suggested: pending && target.health.canWrite,
          icon: <AgentEndpointIcon target={target} size={16} />,
          detail: [active?.activeProfileName, pending && t("Pending"), !target.health.canWrite && t("Unavailable")].filter(Boolean).join(" · "),
          prepare: async () => {
            if (!target.health.canWrite) throw new Error(target.health.summary || t("Unavailable"));
            const invalid = createValidationRows(profile, target).find(row => row.source !== "access" && row.source !== "conflicts" && row.level === "error");
            if (invalid) throw new Error(invalid.detail || invalid.label);
            const plan = await window.agentEnv.previewApply(profile.id, target.id);
            if (plan.targetId !== target.id || plan.profileId !== profile.id) throw new Error(t("Review again"));
            const blocked = plan.issues.some(issue => issue.disposition === "block");
            const review = plan.issues.some(issue => issue.disposition === "review") || plan.operation === "takeover";
            const work = activationPreviewHasWork(plan);
            return {
              review,
              detail: <div className="batch-detail">
                {blocked ? <Badge tone="danger">{t("Cannot apply")}</Badge> :
                  plan.operation === "takeover" && <span>{t("Start managing this Agent")}</span>}
                <PlanChanges plan={plan} compact />
                {!blocked && !work && t("No changes to apply")}
                {!blocked && work && !plan.changes.length && !plan.resourceChanges.length && t("Management records only")}
                {!!plan.changes.length && <TextAction onClick={() => setDiff(plan)}>{t("View changes")} ({plan.changes.length})</TextAction>}
              </div>,
              commit: blocked || !work ? undefined : async () => {
                const result = await window.agentEnv.applyProfile(profile.id, plan.id);
                if (!result.ok && result.kind !== "no-op") throw new Error(result.errors.join("\n") || t("Review again"));
              }
            };
          }
        };
      })} />
    {diff && <DiffWorkspaceDialog open changes={diff.changes} initialPath={diff.changes[0].path}
      title={deploymentName(targets.find(target => target.id === diff.targetId)!)} onClose={() => setDiff(undefined)} />}
  </>;
}
