import { RemovalPaths } from "./ReviewDetails";
import { FileCode } from "lucide-react";
import type { SkillLibraryEntry } from "../../shared/types";
import { useI18n } from "../i18n";
import { BatchReviewDialog } from "./BatchReviewDialog";
import { Notice } from "./ui";

function References({ title, names }: { title: string; names: string[] }) {
  if (!names.length) return null;
  if (names.length === 1) return <div>{title}: {names[0]}</div>;
  return <details><summary>{title} ({names.length})</summary>
    {names.map((name, index) => <div key={index}>{name}</div>)}
  </details>;
}

export function SkillBatchDialog({ hashes, skills, remove, usage, onClose, onChanged }: {
  hashes: Map<string, string[]>; skills: SkillLibraryEntry[]; remove: boolean; usage: Record<string, string[]>;
  onClose(): void; onChanged(): void;
}) {
  const { t } = useI18n();
  const action = t(remove ? "Remove from library" : "Disable globally");
  return <BatchReviewDialog title={action} confirm={action} danger={remove} onClose={onClose} onChanged={onChanged}
    description={t(remove ? "Review references and installs before removal. Each Skill has its own recovery copy." :
      "Disabled Skills are excluded from future Apply operations. Agent files stay unchanged.")}
    items={skills.map(skill => ({
      id: skill.id, name: skill.name, icon: <FileCode size={16} />,
      detail: [skill.id !== skill.name && skill.id, skill.contentHash?.slice(0, 8), usage[skill.id]?.length && t("Profiles") + ": " + usage[skill.id].length].filter(Boolean).join(" · "),
      prepare: async selection => {
        if (!remove) return {
          detail: <div className="batch-detail">{skill.path}</div>,
          commit: async () => { await window.agentEnv.setSkillAvailability({ id: skill.id, enabled: false }); }
        };
        const peers = hashes.get(skill.contentHash) ?? [];
        const entireSet = peers.length > 1 && peers.every(id => selection.has(id));
        const plan = await window.agentEnv.previewRemoveLibrarySkill(skill.id);
        return {
          impact: { profiles: plan.profiles.map(row => row.id), groups: plan.groups.map(row => row.id),
            installs: plan.installs.map(row => row.path) },
          review: entireSet || Boolean(plan.sharedPaths?.length || plan.installs.length || plan.profiles.length || plan.groups.length),
          detail: <div className="batch-detail">
            {!!plan.sharedPaths?.length && <Notice tone="warning">{t("Removing shared copies affects every Agent that reads this folder, including Agents not listed here.")}</Notice>}
            {entireSet && <Notice tone="warning">{t("All identical copies are selected. Recheck only those to remove.")}</Notice>}
            {peers.length > 1 && <References title={t("Identical content")} names={peers} />}
            <References title={t("Profiles")} names={plan.profiles.map(row => row.name)} />
            <References title={t("Groups")} names={plan.groups.map(row => row.name)} />
            <RemovalPaths items={[...new Set([plan.libraryPath, ...plan.installs.map(row => row.path), ...(plan.sharedPaths ?? [])])]
              .map(path => ({ path }))} />
          </div>,
          commit: async () => { await window.agentEnv.removeSkillFromLibrary(skill.id, plan.previewId); }
        };
      }
    }))} />;
}
