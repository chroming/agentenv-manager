import { CircleAlert, Clock3, Info, TriangleAlert } from "lucide-react";
import type { TargetLifecycleStatus } from "../../shared/types";
import { StatusHint, TextAction } from "./ui";

export const TargetEnvironmentSummary = ({ lifecycle, lifecycleStatus, profileName, emptyLabel, onConfigure }: {
  lifecycle: string;
  lifecycleStatus?: TargetLifecycleStatus;
  profileName?: string;
  emptyLabel: string;
  onConfigure?: () => void;
}) => {
  const exceptional = Boolean(
    lifecycleStatus && lifecycleStatus !== "applied" && lifecycleStatus !== "unmanaged"
  );
  const primary = profileName ?? (exceptional ? lifecycle : emptyLabel);
  return (
    <span className="target-workflow-environment">
      <span className="target-workflow-profile" title={lifecycle}>
        {onConfigure && !profileName && !exceptional ? <TextAction onClick={onConfigure}>{primary}</TextAction> : primary}
      </span>
      {profileName && exceptional ? (
      <StatusHint
        label={lifecycle}
        detail={profileName}
        icon={lifecycleStatus === "pending" ? <Clock3 /> : lifecycleStatus === "recovery-required" ? <TriangleAlert /> : lifecycleStatus === "drifted" ? <CircleAlert /> : <Info />}
      />
      ) : null}
    </span>
  );
};
