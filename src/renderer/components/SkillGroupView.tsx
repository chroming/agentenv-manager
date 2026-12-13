import { FolderTree, Pencil, Plus, Trash2, SearchCheck } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useSearchDisclosure } from "../hooks/useSearchDisclosure";
import type {
  CreateSkillGroupInput,
  ResourceIconKey,
  SkillGroup,
  SkillLibraryEntry,
  UpdateSkillGroupInput
} from "../../shared/types";
import type { SkillUpdateInfo } from "../../shared/types";
import type { SkillUpdateActivity } from "../skillUpdateActivity";
import { useModalDialog } from "../hooks/useModalDialog";
import { useI18n } from "../i18n";
import { useCatalogView } from "../hooks/useCatalogView";
import { compareCatalogNames } from "../catalogSort";
import { LibrarySkillPicker } from "./LibrarySkillPicker";
import { OverflowTooltip } from "./OverflowTooltip";
import {
  ResourceIconArtwork,
  ResourceIconPicker
} from "./ResourceIconPicker";
import {
  AlignedResourceList,
  Button,
  DialogBody,
  DialogFooter,
  DialogHeader,
  EmptyState,
  IconButton,
  InteractiveStatus,
  ModalFrame,
  ResourceDisclosureSection,
  ResourceRow,
  SearchField,
  SelectControl,
  SortMenu,
  TextAction,
  TextField,
  ToolbarOverflowMenu
} from "./ui";
import { SkillMaintenanceStatus } from "./SkillMaintenanceStatus";
import { SkillMaintenanceAction } from "./SkillMaintenanceAction";
import { skillMaintenanceState } from "../skillMaintenanceState";
import { CatalogFilters, CatalogToolbar, FilterReset } from "./ui";

interface SkillGroupViewProps {
  catalogMenuItems?: import("./ui/ToolbarOverflowMenu").ToolbarOverflowMenuItem[];
  onFilterChange?(filter: "all" | "updates"): void;
  filter?: "all" | "updates";
  updates?: SkillUpdateInfo[];
  updateActivity?: SkillUpdateActivity;
  onCheckUpdates?(ids: string[]): Promise<void>;
  onPreviewUpdate?(id: string): Promise<void>;
  onPreviewUpdates?(ids: string[]): void | Promise<void>;
  active: boolean;
  groups: SkillGroup[];
  skills: SkillLibraryEntry[];
  onOpenSkill?(skill: SkillLibraryEntry): void;
  onCreate(input: CreateSkillGroupInput): Promise<boolean>;
  onUpdate(input: UpdateSkillGroupInput): Promise<boolean>;
  onRemove(id: string): Promise<boolean>;
}

interface GroupDraft {
  id?: string;
  name: string;
  description: string;
  iconKey?: ResourceIconKey;
  skillIds: string[];
}

const emptyDraft = (): GroupDraft => ({
  name: "",
  description: "",
  iconKey: "folder",
  skillIds: []
});

export const SkillGroupView = ({
  catalogMenuItems = [], onFilterChange = () => undefined,
  active,
  groups = [],
  skills = [],
  onOpenSkill,
  onCreate,
  onUpdate,
  onRemove,
  updates = [], updateActivity, onCheckUpdates, onPreviewUpdate, onPreviewUpdates, filter = "all"
}: SkillGroupViewProps) => {
  const { t } = useI18n();
  const [groupView, updateGroupView] = useCatalogView("groups", { sort: "name", filter });
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [draft, setDraft] = useState<GroupDraft>();
  const [deleteCandidate, setDeleteCandidate] = useState<SkillGroup>();
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const searchDisclosure = useSearchDisclosure(query);
  const [checkingGroup, setCheckingGroup] = useState<string>();
  const updatesById = new Map(updates.map((item) => [item.id, item]));
  const eligible = (skill: SkillLibraryEntry) => skill.globallyEnabled !== false && skill.updatePolicy === "tracked";
  const hasUpdate = (skill: SkillLibraryEntry) => skillMaintenanceState(skill, updatesById.get(skill.id)) === "update";
  const checkGroup = async (id: string, ids: string[]) => {
    setCheckingGroup(id);
    try { await onCheckUpdates?.(ids); } finally { setCheckingGroup(undefined); }
  };
  const dialogRef = useRef<HTMLElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const deleteDialogRef = useRef<HTMLElement>(null);
  const deleteCancelRef = useRef<HTMLButtonElement>(null);
  const skillsById = useMemo(() => new Map(skills.map((skill) => [skill.id, skill])), [skills]);
  const visibleGroups = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    return groups.filter((group) => (!normalized || [group.name, group.description, ...group.skillIds]
      .some((value) => value.toLocaleLowerCase().includes(normalized))) &&
      (filter === "all" || group.skillIds.some((id) => { const skill = skillsById.get(id); return skill && hasUpdate(skill); })))
      .sort((a, b) => {
        const count = (ids: string[]) => new Set(ids.filter((id) => {
          const skill = skillsById.get(id); return skill && hasUpdate(skill);
        })).size;
        return (groupView.sort === "updates" ? count(b.skillIds) - count(a.skillIds) : 0) ||
          compareCatalogNames(a.name, b.name) || compareCatalogNames(a.id, b.id);
      });
  }, [groups, query, filter, skillsById, updates, groupView.sort]);
  const visibleSkillIds = [...new Set(groups.flatMap((group) => group.skillIds))];
  const visibleCheckIds = visibleSkillIds.filter((id) => {
    const skill = skillsById.get(id);
    return skill && eligible(skill);
  });
  const visibleUpdateIds = visibleCheckIds.filter((id) => hasUpdate(skillsById.get(id)!));

  const closeEditor = () => {
    if (!saving) setDraft(undefined);
  };
  useModalDialog({
    open: Boolean(draft),
    dialogRef,
    initialFocusRef: cancelRef,
    onDismiss: closeEditor,
    focusKey: draft?.id ?? "new-group"
  });
  useModalDialog({
    open: Boolean(deleteCandidate),
    dialogRef: deleteDialogRef,
    initialFocusRef: deleteCancelRef,
    onDismiss: () => setDeleteCandidate(undefined),
    focusKey: deleteCandidate?.id
  });

  const editGroup = (group: SkillGroup) => setDraft({
    id: group.id,
    name: group.name,
    description: group.description,
    iconKey: group.iconKey,
    skillIds: [...group.skillIds]
  });
  const saveGroup = async () => {
    if (!draft?.name.trim()) return;
    setSaving(true);
    const input = {
      name: draft.name.trim(),
      description: draft.description.trim(),
      iconKey: draft.iconKey,
      skillIds: draft.skillIds
    };
    const saved = draft.id
      ? await onUpdate({ ...input, id: draft.id })
      : await onCreate(input);
    setSaving(false);
    if (saved) setDraft(undefined);
  };

  if (!active) return null;

  return (
    <section className="skill-group-view" aria-label={t("Skill Groups")}>
      <CatalogToolbar className="skill-group-toolbar" aria-label={t("Skill actions")} search={
        <SearchField
          fieldClassName="skill-group-search"
          label={t("Search Skill Groups")}
          placeholder={t("Search Groups...")}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        } controls={<>
          <SortMenu label={t("Sort groups")} value={groupView.sort} active={groupView.sort !== "name"}
            options={[{ value: "name", label: t("Name") }, { value: "updates", label: t("Updates") }]}
            onChange={(sort) => updateGroupView({ sort })} />
          <CatalogFilters count={Number(filter !== "all")} summary={t("Updates")}>
            <div className="catalog-filter-fields"><label><span>{t("Status")}</span>
              <SelectControl controlWidth="fill" aria-label={t("Skill status filters")} value={filter}
                onChange={(event) => onFilterChange(event.currentTarget.value as "all" | "updates")}>
                <option value="all">{t("All")}</option><option value="updates">{t("Updates")}</option>
              </SelectControl></label>
              <FilterReset disabled={filter === "all"} onReset={() => onFilterChange("all")} />
            </div>
          </CatalogFilters>
          </>} actions={<>
          {onCheckUpdates ? <SkillMaintenanceAction action="check" scope="groups" count={visibleCheckIds.length} busy={checkingGroup === "all"}
            disabled={Boolean(updateActivity) || visibleCheckIds.length === 0}
            onClick={() => void checkGroup("all", visibleCheckIds)} /> : null}
          {visibleUpdateIds.length > 0 && onPreviewUpdates ? <SkillMaintenanceAction action="update" count={visibleUpdateIds.length}
            disabled={Boolean(updateActivity)}
            busy={updateActivity?.kind === "preview-skills"}
            onClick={() => void onPreviewUpdates(visibleUpdateIds)} /> : null}
          <ToolbarOverflowMenu label={t("More Skill actions")} menuLabel={t("Skill actions")}
            items={[{ id: "new-group", label: t("New group"), icon: <Plus size={15} />,
              onSelect: () => setDraft(emptyDraft()) }, ...catalogMenuItems]} />
        </>} />

      <div className="skill-group-list">
        {visibleGroups.length === 0 ? (
          <EmptyState
            className="skill-group-empty"
            icon={<FolderTree size={22} strokeWidth={1.8} />}
            title={query || filter !== "all" ? t("No matching Skill Groups") : t("No Skill Groups")}
            description={query || filter !== "all"
              ? t("Try another search.")
              : t("Create a group to add several Skills to a Profile together.")}
          />
        ) : null}
        {visibleGroups.map((group) => {
          const expanded = searchDisclosure.expanded(group.id, expandedIds.includes(group.id));
          const memberSkills = group.skillIds.flatMap((id) => {
            const skill = skillsById.get(id);
            return skill ? [skill] : [];
          });
          const checkIds = memberSkills.filter(eligible).map((skill) => skill.id);
          const updateIds = checkIds.filter((id) => updatesById.get(id)?.updateAvailable && !updatesById.get(id)?.error && updatesById.get(id)?.sourceStatus !== "removed");
          const updateCount = new Set(memberSkills.filter(hasUpdate).map((skill) => skill.id)).size;
          return (
            <ResourceDisclosureSection
              key={group.id}
              actions={(
                <>
                  {checkingGroup === group.id ? <InteractiveStatus size="metadata" statusKind="working" label={t("Checking...")} busy /> : updateIds.length > 0 ? <SkillMaintenanceStatus state="update"
                    disabled={Boolean(updateActivity)}
                    onReview={() => void onPreviewUpdates?.(updateIds)} /> : null}
                  <IconButton
                    label={t("Add Skills to {{name}}", { name: group.name })}
                    size="compact"
                    variant="ghost"
                    onClick={() => editGroup(group)}
                  >
                    <Plus size={14} strokeWidth={2.2} />
                  </IconButton>
                  <ToolbarOverflowMenu
                    variant="ghost"
                    items={[
                      ...(onCheckUpdates ? [{ id: "check", label: t("Check updates"), icon: <SearchCheck size={14} />,
                        disabled: Boolean(updateActivity) || Boolean(checkingGroup) || checkIds.length === 0,
                        onSelect: () => { void checkGroup(group.id, checkIds); } }] : []),
                      {
                        id: "edit",
                        icon: <Pencil size={14} strokeWidth={2.1} />,
                        label: t("Edit"),
                        onSelect: () => editGroup(group)
                      },
                      {
                        id: "delete",
                        icon: <Trash2 size={14} strokeWidth={2.1} />,
                        label: t("Delete"),
                        onSelect: () => setDeleteCandidate(group)
                      }
                    ]}
                    label={t("More actions for {{name}}", { name: group.name })}
                    menuLabel={t("Actions for {{name}}", { name: group.name })}
                  />
                </>
              )}
              className="skill-group-card"
              density="compact"
              description={group.description || undefined}
              expanded={expanded}
              icon={(
                <ResourceIconArtwork
                  fallbackIconKey="folder"
                  iconKey={group.iconKey}
                  size={17}
                />
              )}
              id={group.id}
              nested
              onToggle={() => searchDisclosure.toggle(group.id, () => setExpandedIds((current) =>
                current.includes(group.id)
                  ? current.filter((id) => id !== group.id)
                  : [...current, group.id]
              ))}
              summary={[...(updateCount > 0 ? [t(updateCount === 1 ? "{{count}} update" : "{{count}} updates", { count: updateCount })] : []),
                t("{{count}} Skills", { count: group.skillIds.length })].join(" · ")}
              title={group.name}
              toggleLabel={t("Toggle {{name}}", { name: group.name })}
            >
              <AlignedResourceList actionTrack="compact" className="skill-group-members" role="list">
                {memberSkills.map((skill) => (
                  <ResourceRow
                    appearance="plain"
                    state={<SkillMaintenanceStatus state={skillMaintenanceState(skill, updatesById.get(skill.id))}
                      detail={skill.readIssue ?? updatesById.get(skill.id)?.error}
                      busy={updateActivity?.kind === "preview-skill" && updateActivity.skillId === skill.id}
                      disabled={Boolean(updateActivity)}
                      onReview={hasUpdate(skill) || skillMaintenanceState(skill, updatesById.get(skill.id)) === "error" ? () => void onPreviewUpdate?.(skill.id) : undefined}
                    />}
                    actionsVisibility="contextual"
                    density="compact"
                    icon={(
                      <ResourceIconArtwork
                        fallbackIconKey={skill.sourceType === "github" || skill.sourceType === "git" ? "github" : "folder"}
                        iconKey={skill.iconKey}
                        sourceUrl={skill.sourceType === "github" || skill.sourceType === "git" ? skill.source : undefined}
                        size={16}
                      />
                    )}
                    key={skill.id}
                    role="listitem"
                    title={onOpenSkill ? (
                      <TextAction
                        className="skill-group-member-button"
                        onClick={() => onOpenSkill(skill)}
                      >
                        <OverflowTooltip className="skill-group-member-name" text={skill.name} />
                      </TextAction>
                    ) : <OverflowTooltip className="skill-group-member-name" text={skill.name} />}
                    actions={(
                      <ToolbarOverflowMenu
                        variant="ghost"
                        items={[{
                          id: "remove-from-group",
                          icon: <Trash2 size={14} strokeWidth={2.1} />,
                          label: t("Remove from group"),
                          onSelect: () => void onUpdate({
                            id: group.id,
                            name: group.name,
                            description: group.description,
                            iconKey: group.iconKey,
                            skillIds: group.skillIds.filter((id) => id !== skill.id)
                          })
                        }]}
                        label={t("More actions for {{name}}", { name: skill.name })}
                        menuLabel={t("Actions for {{name}}", { name: skill.name })}
                      />
                    )}
                  />
                ))}
              </AlignedResourceList>
            </ResourceDisclosureSection>
          );
        })}
      </div>

      {draft ? (
        <ModalFrame
          ariaLabel={t(draft.id ? "Edit Skill Group" : "New Skill Group")}
          className="skill-group-dialog ui-dialog-shell"
          dialogRef={dialogRef}
          dismissPolicy="intentional"
          onDismiss={closeEditor}
        >
          <DialogHeader
            title={t(draft.id ? "Edit Skill Group" : "New Skill Group")}
          />
          <DialogBody className="skill-group-dialog__body">
            <div className="skill-group-fields">
              <div className="skill-group-identity-fields">
                <ResourceIconPicker
                  className="skill-group-icon-picker"
                  fallbackIconKey="folder"
                  iconKey={draft.iconKey}
                  label={draft.name || t("Skill Group")}
                  triggerLabel={t("Choose Group icon")}
                  onChange={(iconKey) => setDraft({ ...draft, iconKey })}
                />
                <TextField
                  autoFocus
                  label={t("Group name")}
                  maxLength={120}
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
                />
              </div>
              <TextField
                label={t("Description")}
                maxLength={500}
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.currentTarget.value })}
              />
            </div>
            <LibrarySkillPicker
              onChange={(skillIds) => setDraft({ ...draft, skillIds })}
              selectedIds={draft.skillIds}
              selectionMode="multiple"
              skills={skills.filter((skill) => skill.globallyEnabled !== false)}
            />
          </DialogBody>
          <DialogFooter>
            <Button ref={cancelRef} disabled={saving} onClick={closeEditor}>{t("Cancel")}</Button>
            <Button
              busy={saving}
              disabled={!draft.name.trim()}
              variant="primary"
              onClick={() => void saveGroup()}
            >
              {t("Save")}
            </Button>
          </DialogFooter>
        </ModalFrame>
      ) : null}

      {deleteCandidate ? (
        <ModalFrame
          ariaLabel={t("Delete {{name}}", { name: deleteCandidate.name })}
          className="confirm-dialog ui-dialog-shell"
          dialogRef={deleteDialogRef}
          onDismiss={() => setDeleteCandidate(undefined)}
        >
          <DialogHeader
            title={t("Delete {{name}}?", { name: deleteCandidate.name })}
            description={t("Skills stay in Library. Profiles already using this group are unchanged.")}
          />
          <DialogFooter>
            <Button ref={deleteCancelRef} onClick={() => setDeleteCandidate(undefined)}>{t("Cancel")}</Button>
            <Button
              variant="danger"
              onClick={() => void onRemove(deleteCandidate.id).then((removed) => {
                if (removed) setDeleteCandidate(undefined);
              })}
            >
              {t("Delete group")}
            </Button>
          </DialogFooter>
        </ModalFrame>
      ) : null}
    </section>
  );
};
