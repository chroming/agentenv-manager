import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { IconButton } from "./ui";

export function CopyPathButton({ path, label }: { path: string; label?: string }) {
  const { t } = useI18n();
  const [feedback, setFeedback] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(undefined), 2000);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  return <IconButton size="compact" variant="ghost"
    label={feedback ? t(feedback === "copied" ? "Copied" : "Copy failed. Try again.") : label ?? t("Copy path")}
    onClick={() => void window.agentEnv.copyText(path).then(() => setFeedback("copied"), () => setFeedback("failed"))}>
    {feedback === "copied" ? <Check size={15} /> : <Copy size={15} />}
  </IconButton>;
}
