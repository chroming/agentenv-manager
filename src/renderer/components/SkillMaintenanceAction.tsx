import { CircleArrowUp, SearchCheck } from "lucide-react";
import { useI18n } from "../i18n";
import { Button, IconButton } from "./ui";

export const SkillMaintenanceAction = ({ action, scope = "skills", count, busy, disabled, onClick, label, className = "" }: {
  action: "check" | "update";
  scope?: "skills" | "sources" | "groups";
  count?: number;
  className?: string;
  busy?: boolean;
  disabled?: boolean;
  onClick(): void;
  label?: string;
}) => {
  const { t } = useI18n();
  const checking = action === "check";
  const text = t(checking ? "Check updates" : "Update all");
  if (checking) return <IconButton variant="ghost" label={label ?? text} busy={busy} disabled={disabled} onClick={onClick}
    title={scope === "groups" ? t("Check {{count}} Skills in visible groups", { count: count ?? 0 }) : t(scope === "sources" ? "Check all monitored sources, regardless of filters." : "Check all monitored Skills in this view, regardless of filters.")}>
    <SearchCheck size={16} />
  </IconButton>;
  return <Button aria-label={label ?? text} className={`library-toolbar-action ${className}`} variant="secondary"
    busy={busy} busyLabel={text} disabled={disabled}
    icon={<CircleArrowUp size={15} strokeWidth={2.2} />}
    title={t("Review {{count}} updates in current results", { count: count ?? 0 })}
    onClick={onClick}>{text}</Button>;
};
