import type { SkillInventoryEntry, SkillLibraryEntry, TargetManagementState } from "../shared/types";

export type ReviewFilter = "all" | "duplicates" | "removed" | "unobserved";

export function reviewEvidence(skills: SkillLibraryEntry[], inventory: SkillInventoryEntry[], states: TargetManagementState[]) {
  const hashes = new Map<string, string[]>();
  const copies = new Map<string, SkillInventoryEntry[]>();
  const deployed = new Set<string>();
  for (const skill of skills) {
    if (!skill.contentHash || skill.readIssue) continue;
    const ids = hashes.get(skill.contentHash) ?? [];
    ids.push(skill.id);
    hashes.set(skill.contentHash, ids);
  }
  for (const item of inventory) {
    const id = item.libraryId ?? item.id;
    const rows = copies.get(id) ?? [];
    rows.push(item);
    copies.set(id, rows);
    deployed.add(id);
  }
  for (const state of states) {
    for (const item of state.remoteDeployment ?? []) if (item.kind === "skill") deployed.add(item.id);
    for (const receipt of state.skillReceipts ?? []) if (receipt.outcome === "managed-active") deployed.add(receipt.libraryId);
  }
  return { hashes, copies, deployed };
}
