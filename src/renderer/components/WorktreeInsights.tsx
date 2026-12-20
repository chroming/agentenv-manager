import { useEffect, useState } from "react";
import type { ConversationSummary } from "../../shared/types";
import type { WorktreeEntry } from "../../shared/worktrees";
import { useI18n } from "../i18n";
import { ExternalLink } from "lucide-react";
import { IconButton, ChoiceInput, SectionLabel, TextAction } from "./ui";

export function useLocalActivity(open: boolean, scannedAt?: string) {
  const [activity, setActivity] = useState(new Map<string, string>());
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const clear = () => { setActivity(new Map()); setRevision((n) => n + 1); };
    window.addEventListener("agentenv-history-changed", clear);
    return () => window.removeEventListener("agentenv-history-changed", clear);
  }, []);
  useEffect(() => {
    if (!open || !scannedAt || !window.agentEnv.listConversations) return;
    let valid = true;
    void window.agentEnv.listConversations({ localActivity: true, limit: 1 }).then((result) => {
      if (valid) setActivity(new Map(result.historyStatus?.config.enabled ? result.localActivity?.map(({ path, updatedAt }) => [path, updatedAt]) : []));
    }).catch(() => { if (valid) setActivity(new Map()); });
    return () => { valid = false; };
  }, [open, revision, scannedAt]);
  return activity;
}

export function RelatedConversations({ entry, onConversation, onContext }: {
  entry: WorktreeEntry;
  onConversation?(item: ConversationSummary, query: string): void;
  onContext(titles: string[]): void;
}) {
  const { t, formatDate } = useI18n();
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    const clear = () => { active = false; setItems([]); onContext([]); };
    window.addEventListener("agentenv-history-changed", clear);
    void (async () => {
      const status = await window.agentEnv.conversationHistoryStatus();
      const sources = status.config.sources.filter((s) => s.deviceId === "local").map((s) => s.id);
      if (!active || !status.config.enabled || !sources.length) return;
      const result = await window.agentEnv.listConversations({ historySourceIds: sources, workspacePaths: [entry.path], limit: 10 });
      if (active) setItems(result.items.filter((item) => item.origin?.deviceId === "local" && item.workspacePath === entry.path));
    })().catch(() => {});
    return () => { active = false; window.removeEventListener("agentenv-history-changed", clear); };
  }, [entry.path, onContext]);
  if (!items.length) return null;
  return <section>
    <SectionLabel as="h4">{t("Recent local conversations")}</SectionLabel>
    {items.map((item) => <div key={item.id} className="worktree-related">
      <TextAction title={item.title} onClick={() => onConversation?.(item, "")}>{item.title}</TextAction>
      <small>{item.agentName} · {formatDate(item.updatedAt)}</small>
      {!item.origin?.readOnly && <IconButton variant="ghost" label={t("Open original")} onClick={async () => {
        try { setMessage((await window.agentEnv.openOriginalConversation(item.id)).message); }
        catch (error) { setMessage(String(error)); }
      }}><ExternalLink size={14} /></IconButton>}
    </div>)}
    <label><ChoiceInput type="checkbox" onChange={(e) => onContext(e.currentTarget.checked ? items.map((item) => item.title.slice(0, 200)) : [])} /> {t("Include these titles in the next AI analysis")}</label>
    <div><TextAction onClick={async () => {
      try {
        await window.agentEnv.copyText(t("Review this Worktree read-only. Compare local edits, untracked files and commits against the integration branch. List what to preserve before cleanup. Do not change or delete anything.") + "\n" + entry.path);
        setMessage(t("Copied"));
      } catch (error) { setMessage(String(error)); }
    }}>{t("Copy review prompt for Agent")}</TextAction> {message}</div>
  </section>;
}
