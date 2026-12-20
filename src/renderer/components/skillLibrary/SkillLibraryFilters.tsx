import { skillTagKey } from "../../../shared/skillTags";
import { useI18n } from "../../i18n";
import type { SkillLibraryViewState } from "../../libraryViewState";
import { FilterReset, SelectControl } from "../ui";

interface SkillLibraryFiltersProps {
  availableTags: readonly string[];
  review: import("../../skillReview").ReviewFilter;
  onReview(value: import("../../skillReview").ReviewFilter): void;
  activeCount: number;
  statusFilter: SkillLibraryViewState["statusFilter"];
  sourceFilter: SkillLibraryViewState["sourceFilter"];
  tagFilter: SkillLibraryViewState["tagFilter"];
  targetFilter: SkillLibraryViewState["targetFilter"];
  usageFilter: SkillLibraryViewState["usageFilter"];
  onChange(patch: Partial<Omit<SkillLibraryViewState, "scrollTop">>): void;
  onReset(): void;
}

export function SkillLibraryFilters({
  availableTags,
  activeCount, review, onReview,
  statusFilter,
  sourceFilter,
  tagFilter,
  targetFilter,
  usageFilter,
  onChange,
  onReset
}: SkillLibraryFiltersProps) {
  const { t } = useI18n();

  return (
    <div className="catalog-filter-fields" role="group" aria-label={t("Skill filters")}>
      <label>
        <span>{t("Status")}</span>
        <SelectControl controlWidth="fill" aria-label={t("Skill status filters")} value={statusFilter}
          onChange={(event) => onChange({ statusFilter: event.currentTarget.value as typeof statusFilter })}>
          <option value="all">{t("All")}</option>
          <option value="enabled">{t("Enabled")}</option>
          <option value="updates">{t("Updates")}</option>
          <option value="disabled">{t("Disabled")}</option>
        </SelectControl>
      </label>
      <label>
        <span>{t("Source")}</span>
        <SelectControl
          controlWidth="fill"
          aria-label={t("Skill source filter")}
          value={sourceFilter}
          onChange={(event) => onChange({
            sourceFilter: event.currentTarget.value as typeof sourceFilter
          })}
        >
          <option value="all">{t("All sources")}</option>
          <option value="online">{t("Online")}</option>
          <option value="local">{t("Local")}</option>
        </SelectControl>
      </label>
      <label>
        <span>{t("Usage")}</span>
        <SelectControl
          controlWidth="fill"
          aria-label={t("Skill usage filter")}
          value={usageFilter}
          onChange={(event) => onChange({
            usageFilter: event.currentTarget.value as typeof usageFilter
          })}
        >
          <option value="all">{t("All usage")}</option>
          <option value="referenced">{t("Referenced")}</option>
          <option value="unreferenced">{t("Unreferenced")}</option>
        </SelectControl>
      </label>
      <label>
        <span>{t("Tags")}</span>
        <SelectControl
          controlWidth="fill"
          aria-label={t("Skill tag filter")}
          value={tagFilter}
          onChange={(event) => onChange({ tagFilter: event.currentTarget.value })}
        >
          <option value="all">{t("All tags")}</option>
          {availableTags.map((tag) => (
            <option key={skillTagKey(tag)} value={tag}>{tag}</option>
          ))}
        </SelectControl>
      </label>
      <label>
        <span>{t("Management")}</span>
        <SelectControl
          controlWidth="fill"
          aria-label={t("Skill management filter")}
          value={targetFilter}
          onChange={(event) => onChange({
            targetFilter: event.currentTarget.value as typeof targetFilter
          })}
        >
          <option value="all">{t("All")}</option>
          <option value="managed">{t("Managed")}</option>
          <option value="library">{t("Imported")}</option>
          <option value="outside">{t("Unmanaged")}</option>
          <option value="left-unmanaged">{t("Left unmanaged")}</option>
          <option value="not-installed">{t("Not installed")}</option>
        </SelectControl>
      </label>
      <label>
        <span>{t("Library review")}</span>
        <SelectControl controlWidth="fill" aria-label={t("Library review")} value={review}
          onChange={event => onReview(event.currentTarget.value as typeof review)}>
          <option value="all">{t("All")}</option>
          <option value="duplicates">{t("Identical content")}</option>
          <option value="removed">{t("Removed upstream")}</option>
          <option value="unobserved">{t("No recorded calls (90 days)")}</option>
        </SelectControl>
      </label>
      <FilterReset disabled={activeCount === 0} onReset={onReset} />
    </div>
  );
}
