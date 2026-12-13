// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { SkillLibraryPanel } from "../../src/renderer/components/SkillLibraryPanel";
import type { SkillImportQueueOptions } from "../../src/renderer/skillLibraryContracts";
import { defaultSkillLibraryViewState } from "../../src/renderer/libraryViewState";
import type { SkillUpdateRun } from "../../src/renderer/skillUpdateQueue";
import type {
  GitHubSkillImportInput,
  RepositorySkillImportInput,
  SkillCleanupRequest
} from "../../src/shared/types";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "agentEnv");
});

const LegacySkillLibraryPanel = (props: Record<string, any>) => (
  <SkillLibraryPanel
    model={{
      status: {
        isLoading: props.isLoading,
        isBusy: props.isBusy,
        isRefreshingInventory: props.isRefreshingInventory
      },
      catalog: {
        librarySkills: props.librarySkills,
        skillGroups: props.skillGroups ?? [],
        skillUpdates: props.skillUpdates,
        skillUsage: props.skillUsage,
        installedTargetIds: props.installedTargetIds,
        activeProfileTargetIds: props.activeProfileTargetIds,
        targetNames: props.targetNames,
        preparedTargetsBySkill: props.preparedTargetsBySkill
      },
      sources: {
        sourceGroups: props.sourceGroups,
        sourceGroupsLoading: props.sourceGroupsLoading,
        libraryMode: props.libraryMode
      },
      cleanup: {
        skillInventory: props.skillInventory,
        cleanupBackups: props.cleanupBackups,
        cleanupScope: props.cleanupScope,
        originTargetId: props.originTargetId,
        focusCollectionPath: props.focusCollectionPath
      },
      updates: {
        selectedUpdatePlan: props.selectedUpdatePlan,
        bulkUpdatePlans: props.bulkUpdatePlans,
        bulkUpdateFailures: props.bulkUpdateFailures,
        updateRun: props.updateRun,
        bulkUpdateStopRequested: props.bulkUpdateStopRequested,
        updateActivity: props.updateActivity
      },
      workspace: {
        activeTool: props.activeTool,
        importConflictOpen: props.importConflictOpen
      },
      view: {
        viewState: props.viewState,
        searchInputRef: props.searchInputRef
      }
    }}
    actions={{
      navigation: {
        onCloseTool: props.onCloseTool,
        onFocusCollectionHandled: props.onFocusCollectionHandled,
        onLibraryModeChange: props.onLibraryModeChange,
        onCleanupScopeChange: props.onCleanupScopeChange,
        onViewStateChange: props.onViewStateChange,
        scrollOwnerRef: props.scrollOwnerRef
      },
      inventory: {
        onRefreshInventory: props.onRefreshInventory,
        onSelectLocalSkillSource: props.onSelectLocalSkillSource,
        onReleaseSkillArchive: props.onReleaseSkillArchive,
        onScanLocalSkillSource: props.onScanLocalSkillSource,
        onImportUnmanaged: props.onImportUnmanaged,
        onResolveCollectionConflict: props.onResolveCollectionConflict,
        onImportLocalSourceSkill: props.onImportLocalSourceSkill,
        onImportExternal: props.onImportExternal,
        onManageTargetSkill: props.onManageTargetSkill,
        onConsolidateSkillGroup: props.onConsolidateSkillGroup,
        onAutoConsolidateSkillGroups: props.onAutoConsolidateSkillGroups,
        onCopyCleanupDetails: props.onCopyCleanupDetails,
        onLeaveSkillGroupUnmanaged: props.onLeaveSkillGroupUnmanaged,
        onManageSkillGroupWithAgentEnv: props.onManageSkillGroupWithAgentEnv,
        onSetUnmanagedSkillLocations: props.onSetUnmanagedSkillLocations,
        onSetSkillCollectionDecision: props.onSetSkillCollectionDecision,
        onSetSharedSkillRetention: props.onSetSharedSkillRetention,
        onReadSharedSkillAreaState: props.onReadSharedSkillAreaState,
        onSetSharedSkillAreaMode: props.onSetSharedSkillAreaMode,
        onRetireSharedSkill: props.onRetireSharedSkill,
        onMoveSharedSkillToAgents: props.onMoveSharedSkillToAgents,
        onMoveSkillCollection: props.onMoveSkillCollection,
        onRestoreCleanup: props.onRestoreCleanup
      },
      files: {
        onListSkillFiles: props.onListSkillFiles,
        onReadSkillFile: props.onReadSkillFile
      },
      repository: {
        onScanGitHubSkills: props.onScanGitHubSkills,
        onImportGitHubSkills: props.onImportGitHubSkills,
        onScanRepositorySkills: props.onScanRepositorySkills,
        onImportRepositorySkills: props.onImportRepositorySkills,
        onCancelRepositoryOperations: props.onCancelRepositoryOperations
      },
      sources: {
        onCheckSourceGroup: props.onCheckSourceGroup,
        onCheckMonitoredSourceGroups: props.onCheckMonitoredSourceGroups,
        onSetSourceName: props.onSetSourceName,
        onSetSourceMonitored: props.onSetSourceMonitored,
        onSetSourceCandidateIgnored: props.onSetSourceCandidateIgnored,
        onPreviewSourceMerge: props.onPreviewSourceMerge,
        onMergeSources: props.onMergeSources
      },
      catalog: {
        onCreateGroup: props.onCreateGroup ?? vi.fn(),
        onUpdateGroup: props.onUpdateGroup ?? vi.fn(),
        onRemoveGroup: props.onRemoveGroup ?? vi.fn(),
        onSaveUpdateSettings: props.onSaveUpdateSettings,
        onSetAvailability: props.onSetAvailability,
        onSetIcon: props.onSetIcon,
        onSetTags: props.onSetTags,
        onRemoveLibrarySkill: props.onRemoveLibrarySkill,
        onPreviewSkillMerge: props.onPreviewSkillMerge,
        onMergeLibrarySkills: props.onMergeLibrarySkills,
        onReviewSkillUsage: props.onReviewSkillUsage,
        onOpenSource: props.onOpenSource,
        onCopySource: props.onCopySource
      },
      updates: {
        onPreviewLibrarySkillUpdate: props.onPreviewLibrarySkillUpdate,
        onCloseUpdatePreview: props.onCloseUpdatePreview,
        onUpdateLibrarySkill: props.onUpdateLibrarySkill,
        onUpdateAllLibrarySkills: props.onUpdateAllLibrarySkills,
        onStopBulkLibrarySkillUpdates: props.onStopBulkLibrarySkillUpdates,
        onPreviewAllLibrarySkillUpdates: props.onPreviewAllLibrarySkillUpdates,
        onCloseBulkUpdatePreview: props.onCloseBulkUpdatePreview,
        onCheckUpdates: props.onCheckUpdates
      }
    }}
  />
);

describe("SkillLibraryPanel", () => {
  it("displays the exact sort values in the existing information column without scanning", () => {
    const onRefreshInventory = vi.fn();
    const skills = [
      { id: "old", name: "Old", upstream: { kind: "local", locator: "/old", updatedAt: "2026-09-01T00:00:00Z" } },
      { id: "new", name: "New", upstream: { kind: "local", locator: "/new", updatedAt: "2026-10-04T00:00:00Z" } },
      { id: "unknown", name: "Unknown" }
    ].map((skill) => ({ ...skill, description: "Synthetic", sourceType: "local", contentHash: skill.id, path: `/library/${skill.id}` }));
    const Harness = () => {
      const [viewState, onViewStateChange] = useState(defaultSkillLibraryViewState);
      return <SkillLibraryPanel model={{
        status: {}, catalog: { librarySkills: skills, skillUsage: { old: ["Daily", "Daily", "Review"] },
          skillUpdates: [{ id: "old", name: "Old", sourceType: "local", latestUpdatedAt: "2026-12-01T00:00:00Z", updateAvailable: true }] },
        sources: { sourceGroups: [], libraryMode: "skills" }, cleanup: { skillInventory: [], cleanupBackups: [] },
        updates: {}, workspace: {}, view: { viewState }
      } as never} actions={{ navigation: { onViewStateChange }, inventory: { onRefreshInventory }, files: {}, repository: {},
        sources: {}, catalog: {}, updates: {} } as never} />;
    };
    const { container } = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Sort Skills: Name" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Source updated" }));
    const rows = () => [...container.querySelectorAll(".library-table-row")];
    expect(rows().map((row) => row.querySelector(".library-skill-name-button")!.textContent)).toEqual(["New", "Old", "Unknown"]);
    const compact = (value: string) => new Date(value).toLocaleString("en-US", { month: "short", day: "numeric" });
    expect(rows().map((row) => row.querySelector(".ui-catalog-sort-metric")!.textContent)).toEqual([
      compact("2026-10-04T00:00:00Z"), compact("2026-09-01T00:00:00Z"), "Unavailable"
    ]);
    expect(screen.getByLabelText(`Source updated: ${new Date("2026-09-01T00:00:00Z").toLocaleString("en-US")}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sort Skills: Source updated" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Profile references" }));
    expect(rows().map((row) => row.querySelector(".ui-catalog-sort-metric")!.textContent)).toEqual(["2", "0", "0"]);
    expect(container.querySelector(".library-table__head")).toHaveTextContent("Source");
    expect(rows().every((row) => row.querySelector(".library-source-primary"))).toBe(true);
    expect(onRefreshInventory).not.toHaveBeenCalled();
  });
  it("uses refreshed Skill metadata when opening settings from an existing inspector", async () => {
    const onListSkillFiles = vi.fn().mockResolvedValue([]);
    const skill = { id: "example", name: "Example", description: "Example Skill", sourceType: "local",
      source: "/tmp/old", path: "/tmp/library/example", updatePolicy: "untracked", contentHash: "hash", updatedAt: "2026-09-12T00:00:00Z" };
    const Panel = ({ updated }: { updated: boolean }) => <SkillLibraryPanel model={{
      status: { inventoryScanStatus: updated ? "ready" : "checking" },
      catalog: { librarySkills: [{ ...skill, source: updated ? "/tmp/current" : skill.source,
        updatePolicy: updated ? "tracked" : "untracked" }], skillGroups: [], skillUsage: {}, skillUpdates: [] },
      sources: { sourceGroups: [], libraryMode: "skills" }, cleanup: { skillInventory: [], cleanupBackups: [] },
      updates: {}, workspace: {}, view: { viewState: defaultSkillLibraryViewState }
    } as never} actions={{ navigation: {}, inventory: {}, files: { onListSkillFiles }, repository: {},
      sources: {}, catalog: {}, updates: {} } as never} />;
    const { rerender } = render(<Panel updated={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Example" }));
    fireEvent.click(screen.getByRole("tab", { name: "Details" }));
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Checking local Skills");
    rerender(<Panel updated />);
    expect(screen.getByRole("tabpanel")).toHaveTextContent("/tmp/current");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("No detected copies");
    fireEvent.click(screen.getByRole("button", { name: "Update settings" }));
    expect(await screen.findByRole("textbox", { name: "Update source for example" })).toHaveValue("/tmp/current");
    expect(screen.getByRole("switch", { name: "Track updates for example" })).toBeChecked();
  });

  it("allocates Tags only when the Library has tags and keeps the column when a filter excludes tagged Skills", () => {
    const skills = ["plain", "tagged"].map((id) => ({
      id, name: id, description: id, path: `/tmp/library/${id}`, sourceType: "local", contentHash: id,
      updatedAt: "2026-09-07T00:00:00.000Z"
    }));
    const Panel = ({ tagged }: { tagged: boolean }) => {
      const [viewState, onViewStateChange] = useState(defaultSkillLibraryViewState);
      return <SkillLibraryPanel model={{
        status: {}, catalog: { librarySkills: skills.map((skill) => ({ ...skill,
          tags: tagged && skill.id === "tagged" ? ["Review"] : [] })), skillUsage: {}, skillUpdates: [] },
        sources: { sourceGroups: [], libraryMode: "skills" }, cleanup: { skillInventory: [], cleanupBackups: [] },
        updates: {}, workspace: {}, view: { viewState }
      } as never} actions={{ navigation: { onViewStateChange }, inventory: {}, files: {}, repository: {},
        sources: {}, catalog: {}, updates: {} } as never} />;
    };
    const { container, rerender } = render(<Panel tagged={false} />);
    expect(container.querySelector(".library-table__head")!.children).toHaveLength(4);
    rerender(<Panel tagged />);
    expect(container.querySelector(".library-table__head")!.children).toHaveLength(5);
    const search = container.querySelector<HTMLInputElement>(".library-toolbar input")!;
    fireEvent.change(search, { target: { value: "plain" } });
    expect(container.querySelectorAll(".library-table-row")).toHaveLength(1);
    expect(container.querySelector(".library-table__head")!.children).toHaveLength(5);
  });

  it("previews updates only for matching Skills", () => {
    const preview = vi.fn();
    const skills = ["alpha", "beta"].map((id) => ({ id, name: id, description: id,
      path: "/tmp/library/" + id, sourceType: "local", updatePolicy: "tracked", contentHash: id }));
    render(<SkillLibraryPanel model={{
      status: {}, catalog: { librarySkills: skills, skillUsage: {}, skillUpdates: skills.map((skill) => ({ ...skill, updateAvailable: true })) },
      sources: { sourceGroups: [], libraryMode: "skills" }, cleanup: { skillInventory: [], cleanupBackups: [] },
      updates: {}, workspace: {}, view: { viewState: { ...defaultSkillLibraryViewState, search: "beta" } }
    } as never} actions={{ navigation: { onViewStateChange: vi.fn() }, inventory: {}, files: {}, repository: {},
      sources: {}, catalog: {}, updates: { onPreviewAllLibrarySkillUpdates: preview } } as never} />);
    fireEvent.click(screen.getByRole("button", { name: "Update all skills" }));
    expect(preview).toHaveBeenCalledExactlyOnceWith(["beta"]);
  });

  it("opens AI tags for the current filter after switching Updates to All", async () => {
    const prepare = vi.fn(async (ids: string[]) => ({
      items: ids.map((skillId) => ({ skillId, key: skillId, contentHash: "hash", partial: false })), errors: []
    }));
    Object.defineProperty(window, "agentEnv", { configurable: true, value: {
      readAIPreferences: vi.fn().mockResolvedValue({ enabled: true, features: { tags: true } }),
      prepareSkillTagSuggestions: prepare
    } });
    const skills = ["updated", "current", "disabled"].map((id) => ({
      id, name: id, description: id, path: `/tmp/library/${id}`, sourceType: "local",
      updatePolicy: "tracked", contentHash: id, updatedAt: "2026-09-07T00:00:00.000Z",
      globallyEnabled: id !== "disabled"
    }));
    const Harness = () => {
      const [viewState, onViewStateChange] = useState(defaultSkillLibraryViewState);
      return <SkillLibraryPanel model={{
        status: {}, catalog: { librarySkills: skills, skillUsage: {}, skillUpdates: [
          { id: "updated", name: "updated", sourceType: "local", updateAvailable: true }
        ] }, sources: { sourceGroups: [], libraryMode: "skills" },
        cleanup: { skillInventory: [], cleanupBackups: [] }, updates: {}, workspace: {}, view: { viewState }
      } as never} actions={{ navigation: { onViewStateChange }, inventory: {}, files: {}, repository: {},
        sources: {}, catalog: {}, updates: {} } as never} />;
    };
    render(<Harness />);
    const openTags = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "More Skill actions" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "AI tags..." }));
      return screen.getByRole("dialog", { name: "AI tags" });
    };
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "Skill status filters" }), { target: { value: "updates" } });
    fireEvent.keyDown(document, { key: "Escape" });
    let dialog = await openTags();
    await waitFor(() => expect(prepare).toHaveBeenLastCalledWith(["updated"], "en"));
    expect(within(dialog).getAllByRole("checkbox", { name: /^Select / })).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "Skill status filters" }), { target: { value: "all" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("button", { name: "current" })).toBeInTheDocument();
    dialog = await openTags();
    await waitFor(() => expect(prepare).toHaveBeenLastCalledWith(["current", "disabled", "updated"], "en"));
    expect(within(dialog).getAllByRole("checkbox", { name: /^Select / })).toHaveLength(4);
  });

  it("routes grouped model state and actions through the panel boundary", () => {
    const onCheckUpdates = vi.fn();

    render(
      <SkillLibraryPanel
        model={{
          status: {},
          catalog: {
            librarySkills: [{
              id: "contract-reviewer",
              name: "Contract Reviewer",
              description: "Proves grouped state reaches the panel",
              path: "/tmp/skills-library/contract-reviewer",
              sourceType: "local",
              updatePolicy: "untracked",
              contentHash: "contract-hash",
              updatedAt: "2026-08-08T00:00:00.000Z"
            }],
            skillUpdates: [],
            skillUsage: {}
          },
          sources: {
            sourceGroups: [],
            libraryMode: "skills"
          },
          cleanup: {
            skillInventory: [],
            cleanupBackups: []
          },
          updates: {},
          workspace: {},
          view: {
            viewState: defaultSkillLibraryViewState
          }
        } as never}
        actions={{
          navigation: {},
          inventory: {},
          files: {},
          repository: {},
          sources: {},
          catalog: {},
          updates: {
            onCheckUpdates
          }
        } as never}
      />
    );

    expect(screen.getByText("Contract Reviewer")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check updates" }));
    expect(onCheckUpdates).toHaveBeenCalledTimes(1);
  });

  it("keeps the skill list clean and routes secondary workflows through drawers and row actions", async () => {
    const onImportUnmanaged = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const onScanGitHubSkills = vi.fn().mockResolvedValue({
      owner: "acme",
      repo: "agent-skills",
      ref: "main",
      rootPath: "skills",
      sourceScope: {
        formatVersion: 1,
        canonicalLink: "https://github.com/acme/agent-skills/tree/main/skills",
        repository: "https://github.com/acme/agent-skills.git",
        ref: "main",
        directory: "skills"
      },
      truncated: false,
      candidates: [
        {
          id: "github-reviewer",
          name: "GitHub Reviewer",
          description: "Review from GitHub",
          remotePath: "skills/reviewer",
          sourceUrl: "https://github.com/acme/agent-skills/tree/main/skills/reviewer",
          ref: "main",
          revision: "revision-1",
          status: "ready"
        },
        {
          id: "release-check",
          name: "Release Check",
          description: "Check a release from GitHub",
          remotePath: "skills/release-check",
          sourceUrl: "https://github.com/acme/agent-skills/tree/main/skills/release-check",
          ref: "main",
          revision: "revision-1",
          status: "ready"
        }
      ]
    });
    let continueFirstReview: (() => void) | undefined;
    let continueFirstWrite: (() => void) | undefined;
    let continueSecondReview: (() => void) | undefined;
    let continueSecondWrite: (() => void) | undefined;
    const firstReview = new Promise<void>((resolve) => (continueFirstReview = resolve));
    const firstWrite = new Promise<void>((resolve) => (continueFirstWrite = resolve));
    const secondReview = new Promise<void>((resolve) => (continueSecondReview = resolve));
    const secondWrite = new Promise<void>((resolve) => (continueSecondWrite = resolve));
    const onImportGitHubSkills = vi.fn().mockImplementation(async (
      inputs: GitHubSkillImportInput[],
      options?: SkillImportQueueOptions
    ) => {
      const gates = [
        { review: firstReview, write: firstWrite },
        { review: secondReview, write: secondWrite }
      ];
      for (const [index, input] of inputs.entries()) {
        options?.onProgress?.({ sourceUrl: input.url, status: "reviewing" });
        await gates[index]?.review;
        options?.onProgress?.({ sourceUrl: input.url, status: "importing" });
        await gates[index]?.write;
        options?.onProgress?.({
          sourceUrl: input.url,
          status: index === 0 ? "imported" : "failed",
          error: index === 0 ? undefined : "GitHub request failed"
        });
      }
      return {
        imported: inputs.slice(0, 1).map((input, index) => ({
          id: input.id,
          name: index === 0 ? "GitHub Reviewer" : "Release Check",
          description: index === 0 ? "Review from GitHub" : "Check a release from GitHub",
          path: `/tmp/skills-library/${input.id}`,
          sourceType: "github" as const,
          source: input.url,
          updatePolicy: "tracked" as const,
          contentHash: `imported-hash-${index}`,
          updatedAt: "2026-07-17T00:00:00.000Z"
        })),
        failed: [{
          id: inputs[1]?.id ?? "release-check",
          sourceUrl: inputs[1]?.url ?? "",
          error: "GitHub request failed"
        }]
      };
    });
    const onScanRepositorySkills = vi.fn();
    const onImportRepositorySkills = vi.fn();
    const onPreviewLibrarySkillUpdate = vi.fn();
    const onCloseUpdatePreview = vi.fn();
    const onUpdateLibrarySkill = vi.fn();
    const onUpdateAllLibrarySkills = vi.fn();
    const onPreviewAllLibrarySkillUpdates = vi.fn();
    const onCloseBulkUpdatePreview = vi.fn();
    const onRemoveLibrarySkill = vi.fn();
    const onReviewSkillUsage = vi.fn();
    const onCheckUpdates = vi.fn();
    const onOpenSource = vi.fn();
    const onCopySource = vi.fn();
    const onCopyCleanupDetails = vi.fn().mockResolvedValue(true);
    const onSaveUpdateSettings = vi.fn().mockResolvedValue(true);
    const onImportExternal = vi.fn().mockResolvedValue(true);
    let resolveAvailability: ((succeeded: boolean) => void) | undefined;
    const onSetAvailability = vi.fn(
      () => new Promise<boolean>((resolve) => (resolveAvailability = resolve))
    );
    const onSetIcon = vi.fn();
    const onSetTags = vi.fn().mockResolvedValue(true);
    const onManageTargetSkill = vi.fn();
    const onConsolidateSkillGroup = vi.fn().mockResolvedValue(true);
    const onAutoConsolidateSkillGroups = vi.fn().mockImplementation(
      async (inputs: SkillCleanupRequest[]) => ({
        completedSkillKeys: inputs.map((input) => input.skillKey),
        failures: {}
      })
    );
    const onLeaveSkillGroupUnmanaged = vi.fn();
    const onManageSkillGroupWithAgentEnv = vi.fn();
    const onSetSharedSkillRetention = vi.fn().mockResolvedValue(true);
    const onReadSharedSkillAreaState = vi.fn().mockResolvedValue({ formatVersion: 1, receipts: [] });
    const onSetSharedSkillAreaMode = vi.fn().mockImplementation(async (mode) => ({
      formatVersion: 1 as const,
      mode,
      receipts: []
    }));
    const onRetireSharedSkill = vi.fn().mockResolvedValue(true);
    const onMoveSharedSkillToAgents = vi.fn().mockResolvedValue(true);
    const onRestoreCleanup = vi.fn();
    const onPreviewSkillMerge = vi.fn();
    const onMergeLibrarySkills = vi.fn().mockResolvedValue(true);
    const onCloseTool = vi.fn();
    const onCleanupScopeChange = vi.fn();
    const onRefreshInventory = vi.fn().mockResolvedValue(undefined);
    const onViewStateChange = vi.fn();
    const onListSkillFiles = vi.fn().mockResolvedValue([
      { kind: "file" as const, name: "SKILL.md", path: "SKILL.md", sizeBytes: 16 }
    ]);
    const onReadSkillFile = vi.fn().mockResolvedValue({
      path: "SKILL.md",
      kind: "text" as const,
      sizeBytes: 16,
      content: "# Shared Reviewer\n"
    });
    const onSelectLocalSkillSource = vi.fn().mockResolvedValue({
      kind: "folder" as const,
      path: "/tmp/opencode/skills/target-only-reviewer",
      rootPath: "/tmp/opencode/skills/target-only-reviewer"
    });
    const preparedTargets = {
      "compat-reviewer": [
        {
          targetId: "opencode",
          targetName: "compat-reviewer",
          disposition: "install" as const,
          libraryId: "compat-reviewer",
          sharedPaths: ["/tmp/home/.agents/skills/compat-reviewer"]
        },
        {
          targetId: "codex",
          targetName: "compat-reviewer",
          disposition: "omit" as const,
          libraryId: "compat-reviewer",
          sharedPaths: ["/tmp/home/.agents/skills/compat-reviewer"]
        }
      ]
    };
    let visiblePreparedTargets = preparedTargets;

    const renderPanel = (
      activeTool?: "import" | "discoveries",
      bulkUpdatePlans?: Array<{
        id: string;
        previewId: string;
        name: string;
        sourceType: "local";
        updateAvailable: boolean;
        changes: Array<{ path: string; before: string; after: string; diff: string }>;
        errors: string[];
        impact: {
          profileNames: string[];
          linkedInstallCount: number;
          linkedTargetIds: string[];
          copiedInstallCount: number;
          copiedTargetIds: string[];
        };
      }>,
      showSelectedUpdatePlan = false,
      bulkUpdateFailures: Array<{ id: string; error: string }> = [],
      updateRun: SkillUpdateRun = {},
      cleanupScope: { kind: "all" } | { kind: "shared" } = { kind: "all" }
    ) => (
      <LegacySkillLibraryPanel
        sourceGroups={[]}
        libraryMode="skills"
        onLibraryModeChange={vi.fn()}
        onCleanupScopeChange={onCleanupScopeChange}
        onCheckSourceGroup={vi.fn().mockResolvedValue(undefined)}
        onCheckMonitoredSourceGroups={vi.fn().mockResolvedValue(undefined)}
        onPreviewSourceMerge={vi.fn()}
        onMergeSources={vi.fn()}
        onSetSourceName={vi.fn()}
        targetNames={{
          opencode: "OpenCode",
          codex: "Codex",
          pi: "Pi",
          "trae-cli": "Trae CLI"
        }}
        librarySkills={[
          {
            id: "shared-reviewer",
            name: "Shared Reviewer",
            description: "Review code",
            path: "/tmp/skills-library/shared-reviewer",
            sourceType: "local",
            source: "/tmp/source/shared-reviewer",
            updatePolicy: "tracked",
            contentHash: "abc123",
            updatedAt: "2026-07-02T00:00:00.000Z",
            tags: ["Code Review"]
          },
          {
            id: "github-reviewer",
            name: "GitHub Reviewer",
            description: "Review from GitHub",
            path: "/tmp/skills-library/github-reviewer",
            sourceType: "github",
            source: "https://github.com/acme/agent-skills/tree/main/skills/reviewer",
            updatePolicy: "tracked",
            remoteRef: "main",
            remoteRevision: "revision-1",
            contentHash: "def456",
            updatedAt: "2026-07-02T00:00:00.000Z",
            upstream: {
              kind: "github",
              locator: "https://github.com/acme/agent-skills/tree/main/skills/reviewer",
              ref: "main",
              subpath: "skills/reviewer",
              updatedAt: "2026-07-18T08:30:00.000Z"
            }
          },
          {
            id: "represented-external",
            name: "Represented External",
            description: "External content already represented in Library",
            path: "/tmp/skills-library/represented-external",
            sourceType: "local",
            source: "/tmp/source/represented-external",
            updatePolicy: "untracked",
            contentHash: "represented-external-hash",
            updatedAt: "2026-07-02T00:00:00.000Z"
          },
          {
            id: "copied-local",
            name: "Copied Local",
            description: "Copied into the library",
            path: "/tmp/skills-library/copied-local",
            sourceType: "local",
            updatePolicy: "untracked",
            contentHash: "ghi789",
            updatedAt: "2026-07-02T00:00:00.000Z"
          },
          {
            id: "internal-review",
            name: "Internal Review",
            description: "Review internal code",
            path: "/tmp/skills-library/internal-review",
            sourceType: "git",
            source: "git@code.example:platform/agent-skills.git",
            updatePolicy: "tracked",
            remoteRef: "release/v2",
            remoteRevision: "tree-123",
            contentHash: "tree-123",
            updatedAt: "2026-07-17T00:00:00.000Z",
            upstream: {
              kind: "git",
              locator: "git@code.example:platform/agent-skills.git",
              ref: "release/v2",
              subpath: "skills/engineering/review"
            }
          }
        ]}
        skillInventory={[
          {
            id: "shared-reviewer",
            name: "Shared Reviewer",
            description: "Review code",
            path: "/tmp/opencode/skills/shared-reviewer",
            foundIn: ["opencode", "codex"],
            status: "managed",
            libraryId: "shared-reviewer",
            skillKey: "shared-reviewer",
            contentHash: "shared-hash",
            installMethod: "linked",
            contentMatchesLibrary: true
          },
          {
            id: "compat-reviewer",
            name: "Compatibility Reviewer",
            description: "Shared migration source",
            path: "/tmp/home/.agents/skills/compat-reviewer",
            foundIn: ["opencode", "codex"],
            status: "library",
            libraryId: "compat-reviewer",
            skillKey: "compat-reviewer",
            contentHash: "compat-hash",
            contentMatchesLibrary: true,
            locationRole: "compatibility-runtime",
            sharedLocation: true,
            sharedLocationId: "agents-skills"
          },
          {
            id: "compat-reviewer",
            name: "Compatibility Reviewer",
            description: "Managed OpenCode copy",
            path: "/tmp/opencode/skills/compat-reviewer",
            foundIn: ["opencode"],
            status: "managed",
            libraryId: "compat-reviewer",
            skillKey: "compat-reviewer",
            contentHash: "compat-hash",
            contentMatchesLibrary: true,
            locationRole: "preferred-runtime",
            sharedLocation: false
          },
          {
            id: "compat-reviewer",
            name: "Compatibility Reviewer",
            description: "Managed Codex copy",
            path: "/tmp/codex/skills/compat-reviewer",
            foundIn: ["codex"],
            status: "managed",
            libraryId: "compat-reviewer",
            skillKey: "compat-reviewer",
            contentHash: "compat-hash",
            contentMatchesLibrary: true,
            locationRole: "preferred-runtime",
            sharedLocation: false
          },
          {
            id: "copied-local",
            name: "Copied Local",
            description: "Managed target install",
            path: "/tmp/opencode/skills/copied-local",
            foundIn: ["opencode"],
            status: "managed",
            libraryId: "copied-local",
            skillKey: "copied-local",
            contentHash: "copied-hash",
            installMethod: "copied",
            contentMatchesLibrary: false
          },
          {
            id: "legacy-reviewer",
            name: "Legacy Reviewer",
            description: "Found on disk",
            path: "/tmp/opencode/skills/legacy-reviewer",
            foundIn: ["opencode"],
            status: "library",
            libraryId: "legacy-reviewer",
            skillKey: "legacy-reviewer",
            contentHash: "legacy-hash",
            contentMatchesLibrary: true
          },
          {
            id: "target-only-reviewer",
            name: "Target Only Reviewer",
            description: "Found on disk",
            path: "/tmp/opencode/skills/target-only-reviewer",
            foundIn: ["opencode"],
            status: "outside",
            skillKey: "target-only-reviewer",
            contentHash: "target-only-hash"
          },
          {
            id: "target-only-reviewer",
            name: "Target Only Reviewer",
            description: "Found on disk",
            path: "/tmp/codex/skills/target-only-reviewer",
            foundIn: ["codex"],
            status: "left-unmanaged",
            libraryId: undefined,
            skillKey: "target-only-reviewer",
            contentHash: "target-only-hash",
            unmanagedLocationId: "unmanaged-target-only-reviewer",
            unmanagedCoverage: "exact"
          },
          {
            id: "kept-reviewer",
            name: "Kept Reviewer",
            description: "Intentionally stays outside AgentEnv",
            path: "/tmp/opencode/skills/kept-reviewer",
            foundIn: ["opencode"],
            status: "left-unmanaged",
            skillKey: "kept-reviewer",
            contentHash: "kept-hash",
            unmanagedLocationId: "unmanaged-kept-reviewer",
            unmanagedCoverage: "exact"
          },
          {
            id: "conflict-reviewer",
            name: "Conflict Reviewer With A Deliberately Long Display Name",
            description: "Preserve the OpenCode variant with its full review workflow and detailed instructions.",
            path: "/tmp/opencode/skills/a-very-long-parent-directory/conflict-reviewer",
            foundIn: ["opencode"],
            status: "outside",
            skillKey: "conflict-reviewer",
            contentHash: "opencode-conflict-hash",
            modifiedAt: "2026-07-18T08:00:00.000Z"
          },
          {
            id: "conflict-reviewer",
            name: "Conflict Reviewer With A Deliberately Long Display Name",
            description: "Preserve the Codex variant with its alternate review workflow and detailed instructions.",
            path: "/tmp/codex/skills/another-very-long-parent-directory/conflict-reviewer",
            foundIn: ["codex"],
            status: "outside",
            skillKey: "conflict-reviewer",
            contentHash: "codex-conflict-hash",
            modifiedAt: "2026-07-20T09:30:00.000Z"
          },
          {
            id: "external-reviewer",
            name: "External Reviewer",
            description: "Installed with Skills CLI",
            path: "/tmp/opencode/skills/external-reviewer",
            foundIn: ["opencode"],
            status: "outside",
            skillKey: "external-reviewer",
            contentHash: "external-hash",
            externalEvidence: {
              manager: "skills-cli",
              lockPath: "/tmp/home/.agents/.skill-lock.json",
              lockVersion: 3,
              canonicalPath: "/tmp/home/.agents/skills/external-reviewer",
              confidence: "confirmed",
              state: "healthy",
              upstream: {
                kind: "github",
                locator: "https://github.com/acme/skills",
                ref: "main",
                subpath: "skills/external-reviewer"
              }
            }
          },
          {
            id: "represented-external",
            name: "Represented External",
            description: "External content already represented in Library",
            path: "/tmp/opencode/skills/represented-external",
            foundIn: ["opencode"],
            status: "outside",
            libraryId: "represented-external",
            contentMatchesLibrary: true,
            skillKey: "represented-external",
            contentHash: "represented-external-hash",
            externalEvidence: {
              manager: "skills-cli",
              lockPath: "/tmp/home/.agents/.skill-lock.json",
              lockVersion: 3,
              canonicalPath: "/tmp/home/.agents/skills/represented-external",
              confidence: "confirmed",
              state: "healthy",
              upstream: {
                kind: "github",
                locator: "https://github.com/acme/skills",
                ref: "main",
                subpath: "skills/represented-external"
              }
            }
          },
          {
            id: "external-reviewer",
            name: "External Reviewer Local Copy",
            description: "Same identity without manager evidence",
            path: "/tmp/codex/skills/external-reviewer",
            foundIn: ["codex"],
            status: "outside",
            skillKey: "external-reviewer",
            contentHash: "local-copy-hash"
          },
          {
            id: "external-cli-skill",
            name: "external-cli-skill",
            description: "Retained shared compatibility copy",
            path: "/tmp/home/.agents/skills/external-cli-skill",
            foundIn: ["codex", "opencode", "pi", "trae-cli"],
            status: "left-unmanaged",
            libraryId: "external-cli-skill",
            skillKey: "external-cli-skill",
            contentHash: "external-cli-skill-hash",
            contentMatchesLibrary: true,
            locationRole: "compatibility-runtime",
            sharedLocation: true,
            sharedLocationId: "agents-skills",
            unmanagedLocationId: "unmanaged-external-cli-skill-shared",
            unmanagedCoverage: "exact"
          },
          {
            id: "external-cli-skill",
            name: "external-cli-skill",
            description: "Library-backed Agent copy",
            path: "/tmp/claude/skills/external-cli-skill",
            foundIn: ["claude-code", "opencode"],
            status: "library",
            libraryId: "external-cli-skill",
            skillKey: "external-cli-skill",
            contentHash: "external-cli-skill-hash",
            contentMatchesLibrary: true,
            locationRole: "preferred-runtime",
            sharedLocation: false
          },
          {
            id: "debug-helper",
            name: "Debug Helper",
            description: "Managed OpenCode copy",
            path: "/tmp/opencode/skills/debug-helper",
            foundIn: ["opencode"],
            status: "managed",
            libraryId: "debug-helper",
            skillKey: "debug-helper",
            contentHash: "4a6d205",
            contentMatchesLibrary: true
          },
          {
            id: "debug-helper",
            name: "Debug Helper",
            description: "Managed Pi copy",
            path: "/tmp/pi/skills/debug-helper",
            foundIn: ["pi"],
            status: "managed",
            libraryId: "debug-helper",
            skillKey: "debug-helper",
            contentHash: "4a6d205",
            contentMatchesLibrary: true
          },
          {
            id: "debug-helper",
            name: "Debug Helper",
            description: "Unavailable Trae link",
            path: "/tmp/trae/skills/debug-helper",
            foundIn: ["trae-cli"],
            status: "outside",
            libraryId: "debug-helper",
            skillKey: "debug-helper",
            contentHash: "",
            runtimeAvailability: "unknown",
            runtimeIssues: [{
              code: "unreadable-skill",
              severity: "warning",
              message: "Skill link target is unavailable: /tmp/trae/skills/debug-helper"
            }]
          }
        ]}
        cleanupBackups={[
          {
            id: "cleanup-1",
            libraryId: "shared-reviewer",
            createdAt: "2026-07-10T08:00:00.000Z",
            locationCount: 2
          }
        ]}
        cleanupScope={cleanupScope}
        skillUpdates={[
          {
            id: "github-reviewer",
            name: "GitHub Reviewer",
            sourceType: "github",
            currentRevision: "revision-1",
            latestRevision: "revision-2",
            updateAvailable: true
          },
          {
            id: "shared-reviewer",
            name: "Shared Reviewer",
            sourceType: "local",
            currentRevision: "abc123",
            latestRevision: "abc124",
            updateAvailable: true
          },
          {
            id: "broken-reviewer",
            name: "Broken Reviewer",
            sourceType: "github",
            updateAvailable: false,
            error: "Network failed"
          }
        ]}
        selectedUpdatePlan={showSelectedUpdatePlan ? {
          id: "shared-reviewer",
          previewId: "preview-shared-reviewer",
          name: "Shared Reviewer",
          sourceType: "local",
          source: "/tmp/source/shared-reviewer",
          currentRevision: "abc123",
          latestRevision: "abc124",
          updateAvailable: true,
          changes: [
            {
              path: "SKILL.md",
              before: "# v1\n",
              after: "# v2\n",
              diff: "--- before\n+++ after\n@@\n-# v1\n+# v2\n"
            }
          ],
          errors: [],
          impact: {
            profileNames: ["Daily Coding"],
            linkedInstallCount: 1,
            linkedTargetIds: ["opencode"],
            copiedInstallCount: 0,
            copiedTargetIds: []
          }
        } : undefined}
        bulkUpdatePlans={bulkUpdatePlans}
        bulkUpdateFailures={bulkUpdateFailures}
        updateRun={updateRun}
        skillUsage={{ "shared-reviewer": ["Daily Coding"] }}
        installedTargetIds={["opencode", "codex"]}
        activeProfileTargetIds={["opencode", "codex"]}
        preparedTargetsBySkill={visiblePreparedTargets}
        activeTool={activeTool}
        isRefreshingInventory={false}
        onCloseTool={onCloseTool}
        onRefreshInventory={onRefreshInventory}
        onSelectLocalSkillSource={onSelectLocalSkillSource}
        onReleaseSkillArchive={vi.fn().mockResolvedValue(undefined)}
        onListSkillFiles={onListSkillFiles}
        onReadSkillFile={onReadSkillFile}
        onImportUnmanaged={onImportUnmanaged}
        onImportExternal={onImportExternal}
        onScanGitHubSkills={onScanGitHubSkills}
        onImportGitHubSkills={onImportGitHubSkills}
        onScanRepositorySkills={onScanRepositorySkills}
        onImportRepositorySkills={onImportRepositorySkills}
        onCancelRepositoryOperations={vi.fn().mockResolvedValue(undefined)}
        onPreviewLibrarySkillUpdate={onPreviewLibrarySkillUpdate}
        onCloseUpdatePreview={onCloseUpdatePreview}
        onUpdateLibrarySkill={onUpdateLibrarySkill}
        onUpdateAllLibrarySkills={onUpdateAllLibrarySkills}
        onPreviewAllLibrarySkillUpdates={onPreviewAllLibrarySkillUpdates}
        onCloseBulkUpdatePreview={onCloseBulkUpdatePreview}
        onRemoveLibrarySkill={onRemoveLibrarySkill}
        onPreviewSkillMerge={onPreviewSkillMerge}
        onMergeLibrarySkills={onMergeLibrarySkills}
        onReviewSkillUsage={onReviewSkillUsage}
        onCheckUpdates={onCheckUpdates}
        onOpenSource={onOpenSource}
        onCopySource={onCopySource}
        onCopyCleanupDetails={onCopyCleanupDetails}
        onSaveUpdateSettings={onSaveUpdateSettings}
        onSetAvailability={onSetAvailability}
        onSetIcon={onSetIcon}
        onSetTags={onSetTags}
        onManageTargetSkill={onManageTargetSkill}
        onConsolidateSkillGroup={onConsolidateSkillGroup}
        onAutoConsolidateSkillGroups={onAutoConsolidateSkillGroups}
        onLeaveSkillGroupUnmanaged={onLeaveSkillGroupUnmanaged}
        onManageSkillGroupWithAgentEnv={onManageSkillGroupWithAgentEnv}
        onSetSharedSkillRetention={onSetSharedSkillRetention}
        onReadSharedSkillAreaState={onReadSharedSkillAreaState}
        onSetSharedSkillAreaMode={onSetSharedSkillAreaMode}
        onRetireSharedSkill={onRetireSharedSkill}
        onMoveSharedSkillToAgents={onMoveSharedSkillToAgents}
        onRestoreCleanup={onRestoreCleanup}
        viewState={{ ...defaultSkillLibraryViewState, scrollTop: 180 }}
        onViewStateChange={onViewStateChange}
      />
    );

    const { rerender } = render(renderPanel());

    const sharedIcon = screen.getByRole("button", { name: "Change icon for Shared Reviewer" });
    expect(sharedIcon).toHaveAttribute("data-icon", "folder");
    fireEvent.click(sharedIcon);
    const iconMenu = screen.getByRole("menu", { name: "Icons for Shared Reviewer" });
    fireEvent.click(within(iconMenu).getByRole("menuitemradio", { name: "Rocket" }));
    expect(onSetIcon).toHaveBeenCalledWith({ id: "shared-reviewer", iconKey: "rocket" });
    expect(
      screen.getByRole("button", { name: "Change icon for GitHub Reviewer" })
    ).toHaveAttribute("data-icon", "source");
    expect(screen.getByRole("button", { name: "Change icon for GitHub Reviewer" }).querySelector("img"))
      .toHaveAttribute("src", "https://github.com/favicon.ico");
    fireEvent.click(screen.getByRole("button", { name: "Change icon for GitHub Reviewer" }));
    const sourceIconMenu = screen.getByRole("menu", { name: "Icons for GitHub Reviewer" });
    expect(within(sourceIconMenu).getAllByRole("menuitemradio").length).toBeGreaterThan(30);
    fireEvent.click(within(sourceIconMenu).getByRole("menuitemradio", { name: "Use source icon" }));
    expect(onSetIcon).toHaveBeenCalledWith({ id: "github-reviewer", iconKey: undefined });
    const githubSourceDetails = screen.getByLabelText("Full source for github-reviewer");
    expect(githubSourceDetails).not.toHaveTextContent(/Source updated/);
    fireEvent.mouseEnter(githubSourceDetails);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(/Source updated.*7\/18\/2026/);
    fireEvent.mouseLeave(githubSourceDetails);
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());

    fireEvent.change(screen.getByRole("searchbox", { name: "Search skills" }), {
      target: { value: "github" }
    });
    expect(onViewStateChange).toHaveBeenCalledWith({
      ...defaultSkillLibraryViewState,
      search: "github",
      scrollTop: 0
    });
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    expect(screen.getByRole("group", { name: "Skill filters" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Skill usage filter" }), {
      target: { value: "referenced" }
    });
    expect(onViewStateChange).toHaveBeenCalledWith({
      ...defaultSkillLibraryViewState,
      usageFilter: "referenced",
      scrollTop: 0
    });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Skill filters" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /^Filters/ })).toHaveFocus());

    expect(screen.getByRole("region", { name: "Skill library" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Import skills" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Local Skills Manager" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Library storage settings" })).not.toBeInTheDocument();
    const sharedRow = screen.getByRole("group", { name: "Library item shared-reviewer" });
    expect(sharedRow).not.toHaveTextContent("1 Profile · 2 installs");
    fireEvent.click(within(sharedRow).getByRole("button", { name: "Filter by tag Code Review" }));
    expect(onViewStateChange).toHaveBeenCalledWith({
      ...defaultSkillLibraryViewState, tagFilter: "Code Review", scrollTop: 0
    });
    expect(sharedRow).not.toHaveTextContent("Review code");
    const sharedIdentity = within(sharedRow).getByLabelText("Skill details for shared-reviewer");
    fireEvent.mouseEnter(sharedIdentity);
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Review code"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("1 Profile · 2 installs");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Daily Coding");
    expect(screen.getByRole("tooltip")).toHaveTextContent("OpenCode, Codex");
    fireEvent.mouseLeave(sharedIdentity);
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    fireEvent.click(within(sharedRow).getByText("Shared Reviewer"));
    const filesDialog = await screen.findByRole("dialog", { name: "Files in Shared Reviewer" });
    expect(onListSkillFiles).toHaveBeenCalledWith("shared-reviewer");
    await waitFor(() =>
      expect(onReadSkillFile).toHaveBeenCalledWith("shared-reviewer", "SKILL.md")
    );
    await waitFor(() =>
      expect(filesDialog.querySelector(".skill-file-preview__content"))
        .toHaveTextContent("Shared Reviewer")
    );
    fireEvent.click(within(filesDialog).getByRole("button", { name: "Close" }));
    expect(sharedIdentity).not.toHaveAttribute("title");
    fireEvent.contextMenu(sharedRow, { clientX: 320, clientY: 240 });
    const rowMenu = screen.getByRole("menu", { name: "Actions for shared-reviewer" });
    fireEvent.click(within(rowMenu).getByRole("menuitem", { name: "Update settings" }));
    const settingsDialog = await screen.findByRole("dialog", {
      name: "Update settings for shared-reviewer"
    });
    expect(settingsDialog.parentElement).toHaveAttribute(
      "data-dismiss-policy",
      "intentional"
    );
    fireEvent.click(settingsDialog.parentElement!);
    expect(
      screen.getByRole("dialog", { name: "Update settings for shared-reviewer" })
    ).toBeInTheDocument();
    fireEvent.click(within(settingsDialog).getByRole("button", { name: "Close" }));
    const githubRow = screen.getByRole("group", { name: "Library item github-reviewer" });
    const updateStatus = within(githubRow).getByText("Update available", {
      selector: ".library-primary-status span"
    });
    const updateReview = updateStatus.closest("button");
    expect(updateReview).toHaveAccessibleName("Review update github-reviewer");
    fireEvent.click(updateReview!);
    expect(onPreviewLibrarySkillUpdate).toHaveBeenCalledWith("github-reviewer");
    expect(githubRow).toHaveTextContent("Update available");
    const updateDetail = githubRow.querySelector(".ui-visually-hidden");
    expect(updateDetail).toHaveTextContent("available");
    expect(within(githubRow).queryByRole("button", { name: "Update github-reviewer" }))
      .not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Library skills" })).queryByText("Action"))
      .not.toBeInTheDocument();
    const githubSource = within(githubRow).getByLabelText("Full source for github-reviewer");
    expect(githubSource).not.toHaveAttribute("title");
    fireEvent.mouseEnter(githubSource);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "https://github.com/acme/agent-skills/tree/main/skills/reviewer"
    );
    fireEvent.mouseLeave(githubSource);
    fireEvent.click(
      within(githubRow).getByRole("button", { name: "Open repository source for github-reviewer" })
    );
    expect(onOpenSource).toHaveBeenCalledWith(
      "https://github.com/acme/agent-skills/tree/main/skills/reviewer"
    );
    const repositoryRow = screen.getByRole("group", { name: "Library item internal-review" });
    expect(within(repositoryRow).getByLabelText("Full source for internal-review")).toHaveTextContent(
      "code.example/platform/agent-skills"
    );
    fireEvent.focus(within(repositoryRow).getByLabelText("Full source for internal-review"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("skills/engineering/review");
    fireEvent.blur(within(repositoryRow).getByLabelText("Full source for internal-review"));
    fireEvent.click(
      within(repositoryRow).getByRole("button", { name: "Copy repository source for internal-review" })
    );
    expect(onCopySource).toHaveBeenCalledWith("git@code.example:platform/agent-skills.git");
    fireEvent.click(within(repositoryRow).getByRole("button", { name: "More actions for internal-review" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Update settings" }));
    expect(screen.getByLabelText("Update source type for internal-review")).toHaveValue("git");
    expect(screen.getByLabelText("Update source ref for internal-review")).toHaveValue("release/v2");
    expect(screen.getByLabelText("Update source directory for internal-review")).toHaveValue(
      "skills/engineering/review"
    );
    fireEvent.change(screen.getByLabelText("Update source ref for internal-review"), {
      target: { value: "main" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(onSaveUpdateSettings).toHaveBeenCalledWith({
      policy: {
        id: "internal-review",
        policy: "tracked"
      },
      source: {
        id: "internal-review",
        sourceType: "git",
        source: "git@code.example:platform/agent-skills.git",
        ref: "main",
        directory: "skills/engineering/review"
      }
    }));
    expect(onSaveUpdateSettings).toHaveBeenLastCalledWith({
      policy: {
        id: "internal-review",
        policy: "tracked"
      },
      source: {
        id: "internal-review",
        sourceType: "git",
        source: "git@code.example:platform/agent-skills.git",
        ref: "main",
        directory: "skills/engineering/review"
      }
    });
    const localSource = within(
      screen.getByRole("group", { name: "Library item shared-reviewer" })
    ).getByLabelText("Full source for shared-reviewer");
    fireEvent.mouseEnter(localSource);
    await waitFor(() =>
      expect(screen.getByRole("tooltip")).toHaveTextContent("/tmp/source/shared-reviewer")
    );
    fireEvent.mouseLeave(localSource);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    const copiedLocalRow = screen.getByRole("group", { name: "Library item copied-local" });
    expect(copiedLocalRow).toHaveTextContent("Local import");
    expect(copiedLocalRow).toHaveTextContent("1 Agent pending");
    expect(copiedLocalRow.querySelector(".library-primary-status")).toHaveTextContent("No update checks");
    expect(copiedLocalRow.querySelector(".library-primary-status")).not.toHaveTextContent("Agent pending");
    expect(within(copiedLocalRow).queryByRole("button", { name: /Check update/ })).toBeNull();
    expect(within(copiedLocalRow).queryByRole("button", { name: "Sync install of copied-local" }))
      .not.toBeInTheDocument();
    fireEvent.click(within(copiedLocalRow).getByRole("button", { name: "More actions for copied-local" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Review Profiles" }));
    expect(onReviewSkillUsage).toHaveBeenCalledWith("copied-local");

    const localOnlyRow = screen.getByRole("group", { name: "Library item represented-external" });
    expect(localOnlyRow).toHaveTextContent("Local");
    expect(localOnlyRow).not.toHaveTextContent("Available");
    fireEvent.click(
      within(copiedLocalRow).getByRole("button", { name: "More actions for copied-local" })
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Update settings" }));
    expect(screen.getByLabelText("Update source for copied-local")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Check updates" }));
    expect(onCheckUpdates).toHaveBeenCalled();
    const updateAllButton = screen.getByRole("button", { name: "Update all skills" });
    expect(within(updateAllButton).getAllByText("Update all")).toHaveLength(2);
    expect(within(updateAllButton).queryByText("Preparing updates...")).not.toBeInTheDocument();
    fireEvent.click(updateAllButton);
    expect(onPreviewAllLibrarySkillUpdates).toHaveBeenCalledWith([
      "github-reviewer",
      "shared-reviewer"
    ]);

    expect(sharedRow).not.toHaveTextContent("1 Profile · 2 installs");
    Object.defineProperty(window, "agentEnv", { configurable: true, value: { ...window.agentEnv,
      previewRemoveLibrarySkill: vi.fn(async (id: string) => ({ previewId: `remove-${id}`, libraryId: id,
        libraryPath: `/tmp/skills-library/${id}`, groups: [],
        profiles: id === "shared-reviewer" ? [{ id: "daily", name: "Daily Coding" }] : [],
        installs: id === "copied-local" ? [{ path: "/tmp/opencode/skills/copied-local", targetIds: ["opencode"] }] : [] }))
    } });
    fireEvent.click(within(sharedRow).getByRole("button", { name: "More actions for shared-reviewer" }));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByLabelText("Update source for shared-reviewer")).not.toBeInTheDocument();
    fireEvent.click(within(sharedRow).getByRole("button", { name: "More actions for shared-reviewer" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByLabelText("Update source for shared-reviewer")).not.toBeInTheDocument();
    fireEvent.click(within(sharedRow).getByRole("button", { name: "More actions for shared-reviewer" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Update settings" }));
    fireEvent.change(screen.getByLabelText("Update source for shared-reviewer"), {
      target: { value: "/tmp/source/shared-reviewer-v2" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(onSaveUpdateSettings).toHaveBeenLastCalledWith({
      policy: {
        id: "shared-reviewer",
        policy: "tracked"
      },
      source: {
        id: "shared-reviewer",
        sourceType: "local",
        source: "/tmp/source/shared-reviewer-v2"
      }
    }));
    expect(onSaveUpdateSettings).toHaveBeenLastCalledWith({
      policy: {
        id: "shared-reviewer",
        policy: "tracked"
      },
      source: {
        id: "shared-reviewer",
        sourceType: "local",
        source: "/tmp/source/shared-reviewer-v2"
      }
    });

    fireEvent.click(within(sharedRow).getByRole("button", { name: "More actions for shared-reviewer" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Update settings" }));
    const updateCheckSwitch = screen.getByRole("switch", {
      name: "Track updates for shared-reviewer"
    });
    expect(updateCheckSwitch).toHaveAttribute("aria-checked", "true");
    fireEvent.click(updateCheckSwitch);
    expect(onSaveUpdateSettings).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(onSaveUpdateSettings).toHaveBeenLastCalledWith({
      policy: {
        id: "shared-reviewer",
        policy: "untracked"
      }
    }));
    expect(onSaveUpdateSettings).toHaveBeenLastCalledWith({
      policy: {
        id: "shared-reviewer",
        policy: "untracked"
      }
    });

    fireEvent.click(screen.getByRole("button", { name: "Review update shared-reviewer" }));
    expect(onPreviewLibrarySkillUpdate).toHaveBeenCalledWith("shared-reviewer");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Review update shared-reviewer" })).toBeEnabled()
    );
    fireEvent.click(within(sharedRow).getByRole("button", { name: "More actions for shared-reviewer" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Update$/ }));
    expect(onPreviewLibrarySkillUpdate).toHaveBeenCalledTimes(3);
    fireEvent.click(within(sharedRow).getByRole("button", { name: "More actions for shared-reviewer" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Disable globally/ }));
    const disableDialog = screen.getByRole("dialog", { name: "Disable library skill" });
    expect(disableDialog).toHaveTextContent("1 Profile");
    expect(disableDialog).toHaveTextContent("Remove managed installs on next Apply");
    fireEvent.click(within(disableDialog).getByRole("button", { name: "Disable globally" }));
    expect(onSetAvailability).toHaveBeenCalledWith({ id: "shared-reviewer", enabled: false });
    expect(within(sharedRow).getByText("Disabling...")).toBeInTheDocument();
    expect(within(disableDialog).getByRole("button", { name: "Disabling..." })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Disable library skill" })).toBeInTheDocument();
    resolveAvailability?.(true);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Disable library skill" })).not.toBeInTheDocument()
    );
    fireEvent.click(within(sharedRow).getByRole("button", { name: "More actions for shared-reviewer" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Remove from library/ }));
    const deleteDialog = screen.getByRole("dialog", { name: "Remove from library" });
    expect(deleteDialog).toHaveAttribute("aria-label", "Remove from library");
    expect(deleteDialog).toHaveTextContent("Shared Reviewer");
    await waitFor(() => expect(deleteDialog).toHaveTextContent("Daily Coding"));
    expect(deleteDialog).toHaveTextContent("/tmp/skills-library/shared-reviewer");
    expect(within(deleteDialog).getByRole("button", { name: "Remove skill" })).toBeEnabled();
    fireEvent.click(within(deleteDialog).getByRole("button", { name: "Cancel" }));
    expect(onRemoveLibrarySkill).not.toHaveBeenCalled();
    fireEvent.click(
      within(copiedLocalRow).getByRole("button", { name: "More actions for copied-local" })
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /Remove from library/ }));
    const installedDeleteDialog = screen.getByRole("dialog", { name: "Remove from library" });
    await waitFor(() => expect(installedDeleteDialog).toHaveTextContent("Managed Agent installs"));
    expect(installedDeleteDialog).toHaveTextContent("/tmp/skills-library/copied-local");
    expect(installedDeleteDialog).toHaveTextContent("/tmp/opencode/skills/copied-local");
    fireEvent.click(
      within(installedDeleteDialog).getByRole("button", { name: "Remove skill and installs" })
    );
    await waitFor(() => expect(onRemoveLibrarySkill).toHaveBeenCalledWith("copied-local", "remove-copied-local"));
    rerender(renderPanel(undefined, undefined, true));
    expect(screen.getByRole("dialog", { name: "Update preview for shared-reviewer" })).toHaveTextContent(
      "SKILL.md"
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply update shared-reviewer" }));
    expect(onUpdateLibrarySkill).toHaveBeenCalledTimes(1);

    rerender(renderPanel("import"));
    const importDialog = screen.getByRole("dialog", { name: "Import skills" });
    expect(importDialog).toHaveClass("ui-modal", "library-import-dialog");
    expect(importDialog.parentElement).toHaveAttribute(
      "data-dismiss-policy",
      "intentional"
    );
    fireEvent.click(importDialog.parentElement!);
    expect(screen.getByRole("dialog", { name: "Import skills" })).toBeInTheDocument();
    expect(within(importDialog).getByRole("button", { name: "Close import" }))
      .toHaveClass("ui-icon-button");
    expect(within(importDialog).getByRole("button", { name: "Close" }))
      .toHaveClass("ui-button");
    fireEvent.click(screen.getByRole("button", { name: "Choose local Skill source" }));
    expect(onSelectLocalSkillSource).toHaveBeenCalled();
    await waitFor(() => expect(onRefreshInventory).toHaveBeenCalledWith(false));
    await waitFor(() =>
      expect(screen.getByLabelText("Local Skill source path")).toHaveValue(
        "/tmp/opencode/skills/target-only-reviewer"
      )
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "independent Library copy"
    );
    const localImportButton = screen.getByRole("button", { name: "Import copy" });
    fireEvent.click(localImportButton);
    await waitFor(() =>
      expect(screen.getByLabelText("Local Skill source path")).toHaveValue(
        "/tmp/opencode/skills/target-only-reviewer"
      )
    );
    fireEvent.click(localImportButton);
    await waitFor(() => expect(screen.getByLabelText("Local Skill source path")).toHaveValue(""));
    expect(onImportUnmanaged).toHaveBeenCalledWith(
      "/tmp/opencode/skills/target-only-reviewer"
    );
    expect(onCloseTool).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("tab", { name: "Repository" }));
    expect(screen.getByRole("dialog", { name: "Import skills" })).toBeInTheDocument();
    expect(screen.getByText("Advanced", { exact: true }).closest("details"))
      .toHaveClass("repository-advanced");
    fireEvent.change(screen.getByLabelText("Repository address"), {
      target: { value: "https://github.com/acme/agent-skills/tree/main/skills/reviewer" }
    });
    fireEvent.click(screen.getByRole("button", { name: /^Scan$/ }));
    await screen.findByRole("checkbox", { name: "Select GitHub Reviewer" });
    const selectAllGitHub = screen.getByRole("checkbox", {
      name: "Select all discovered skills"
    }) as HTMLInputElement;
    expect(screen.getByRole("checkbox", { name: "Select GitHub Reviewer" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Release Check" })).toBeChecked();
    expect(selectAllGitHub).toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("2 selected");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Release Check" }));
    expect(selectAllGitHub).not.toBeChecked();
    expect(selectAllGitHub.indeterminate).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent("1 selected");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Release Check" }));
    expect(selectAllGitHub).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Import 2" }));
    await waitFor(() =>
      expect(onImportGitHubSkills).toHaveBeenCalledWith(
        [
          {
            url: "https://github.com/acme/agent-skills/tree/main/skills/reviewer",
            id: "github-reviewer",
            ref: "main",
            remotePath: "skills/reviewer",
            sourceCollection: {
              formatVersion: 1,
              canonicalLink: "https://github.com/acme/agent-skills/tree/main/skills",
              repository: "https://github.com/acme/agent-skills.git",
              ref: "main",
              directory: "skills",
              sourceSubpath: "reviewer"
            }
          },
          {
            url: "https://github.com/acme/agent-skills/tree/main/skills/release-check",
            id: "release-check",
            ref: "main",
            remotePath: "skills/release-check",
            sourceCollection: {
              formatVersion: 1,
              canonicalLink: "https://github.com/acme/agent-skills/tree/main/skills",
              repository: "https://github.com/acme/agent-skills.git",
              ref: "main",
              directory: "skills",
              sourceSubpath: "release-check"
            }
          }
        ],
        expect.objectContaining({
          onProgress: expect.any(Function),
          shouldStop: expect.any(Function)
        })
      )
    );
    expect(screen.getByRole("button", { name: "Stop import" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "GitHub Reviewer: reviewing" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Release Check: waiting" })).toBeInTheDocument();
    continueFirstReview?.();
    await screen.findByRole("status", { name: "GitHub Reviewer: importing" });
    expect(screen.getByRole("status", { name: "Release Check: waiting" })).toBeInTheDocument();
    continueFirstWrite?.();
    await screen.findByRole("status", { name: "GitHub Reviewer: imported" });
    await screen.findByRole("status", { name: "Release Check: reviewing" });
    continueSecondReview?.();
    await screen.findByRole("status", { name: "Release Check: importing" });
    continueSecondWrite?.();
    expect(screen.getByRole("status", { name: "GitHub Reviewer: imported" })).toBeInTheDocument();
    await screen.findByRole("status", { name: "Release Check: failed" });
    const importFailure = screen.getByLabelText("Import failure for Release Check");
    expect(importFailure).toHaveClass("github-import-state__failure");
    expect(importFailure.querySelector("svg")).not.toBeNull();
    fireEvent.mouseEnter(importFailure);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("GitHub request failed");
    expect(screen.getByText("1 imported · 1 failed")).toBeInTheDocument();
    const firstQueueOptions = onImportGitHubSkills.mock.calls[0]?.[1] as SkillImportQueueOptions;
    act(() => firstQueueOptions.onProgress?.({
      sourceUrl: "https://github.com/acme/agent-skills/tree/main/skills/release-check",
      status: "skipped"
    }));
    expect(screen.getByRole("button", { name: "Import Release Check" })).toBeInTheDocument();
    onImportGitHubSkills.mockImplementationOnce(async (inputs, options) => {
      const input = inputs[0]!;
      options?.onProgress?.({ sourceUrl: input.url, status: "reviewing" });
      options?.onProgress?.({ sourceUrl: input.url, status: "importing" });
      options?.onProgress?.({ sourceUrl: input.url, status: "imported" });
      return {
        imported: [{
          id: input.id!,
          name: "Release Check",
          description: "Check a release from GitHub",
          path: `/tmp/skills-library/${input.id}`,
          sourceType: "github" as const,
          source: input.url,
          updatePolicy: "tracked" as const,
          contentHash: "release-check-hash",
          updatedAt: "2026-07-17T00:00:00.000Z"
        }],
        failed: []
      };
    });
    fireEvent.click(screen.getByRole("button", { name: "Import Release Check" }));
    await screen.findByRole("status", { name: "Release Check: imported" });
    expect(onImportGitHubSkills).toHaveBeenCalledTimes(2);
    expect(screen.getByText("All 2 skills imported")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Import Release Check" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Import skills" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onCloseTool).toHaveBeenCalledTimes(2);

    rerender(renderPanel("discoveries"));
    const discoveries = screen.getByRole("region", { name: "Local Skills Manager" });
    expect(discoveries).toHaveTextContent("All local Skills");
    expect(within(discoveries).queryByRole("combobox", { name: "Management scope" }))
      .not.toBeInTheDocument();
    fireEvent.click(within(discoveries).getByRole("button", { name: "Refresh local skills" }));
    expect(onRefreshInventory).toHaveBeenCalledTimes(2);
    fireEvent.mouseDown(document.body);
    expect(onCloseTool).toHaveBeenCalledTimes(3);
    expect(discoveries).toHaveTextContent("Managed");
    expect(discoveries).toHaveTextContent("Needs your decision");
    expect(discoveries).toHaveTextContent("Ready to manage");
    expect(discoveries).toHaveTextContent("Left unmanaged");
    expect(discoveries).toHaveTextContent("External");
    expect(discoveries).toHaveTextContent("Shared: OpenCode + Codex");
    const partiallyKeptGroup = screen.getByRole("group", {
      name: "Cleanup group external-cli-skill"
    });
    expect(
      within(partiallyKeptGroup).getByLabelText("Full cleanup state external-cli-skill")
    ).toHaveTextContent("Not managed");
    expect(
      within(partiallyKeptGroup).getByLabelText("Full cleanup state external-cli-skill")
    ).not.toHaveTextContent("Kept");
    rerender(renderPanel("discoveries"));
    const sharedMigrationGroup = screen.getByRole("group", {
      name: "Cleanup group compat-reviewer"
    });
    expect(sharedMigrationGroup).toHaveTextContent("Not managed");
    expect(
      within(sharedMigrationGroup).queryByRole("button", {
        name: "Review Agents compat-reviewer"
      })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Manage \d+ eligible Skills/ }));
    const automaticCleanupDialog = screen.getByRole("dialog", {
      name: "Manage eligible local Skills"
    });
    expect(automaticCleanupDialog).toHaveTextContent("Codex");
    expect(automaticCleanupDialog).toHaveTextContent(
      "/tmp/home/.agents/skills/compat-reviewer"
    );
    fireEvent.click(
      within(automaticCleanupDialog).getByRole("button", {
        name: /Manage \d+ skills/
      })
    );
    await waitFor(() => expect(onAutoConsolidateSkillGroups).toHaveBeenCalled());
    expect(onAutoConsolidateSkillGroups.mock.calls[0]?.[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          skillKey: "compat-reviewer",
          libraryId: "compat-reviewer",
          mode: "shared-compatibility"
        })
      ])
    );
    expect(onMoveSharedSkillToAgents).not.toHaveBeenCalled();
    fireEvent.click(within(automaticCleanupDialog).getByRole("button", { name: "Close" }));
    fireEvent.click(
      within(sharedMigrationGroup).getByRole("button", {
        name: "More cleanup actions for compat-reviewer"
      })
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Leave shared copy unmanaged" }));
    expect(onSetSharedSkillRetention).toHaveBeenCalledWith({
      skillKey: "compat-reviewer",
      paths: ["/tmp/home/.agents/skills/compat-reviewer"],
      retained: true
    });
    await waitFor(() => expect(
      within(sharedMigrationGroup).getByRole("button", {
        name: "More cleanup actions for compat-reviewer"
      })
    ).toBeEnabled());
    const changedManagedGroup = screen.getByRole("group", {
      name: "Cleanup group copied-local"
    });
    expect(changedManagedGroup).toHaveTextContent("Library / copied-local · 1 managed installs");
    expect(changedManagedGroup).toHaveTextContent("Needs decision");
    expect(
      within(changedManagedGroup).queryByRole("button", { name: "Review copied-local" })
    ).toBeInTheDocument();
    expect(
      within(changedManagedGroup).queryByRole("button", {
        name: "More cleanup actions for copied-local"
      })
    ).not.toBeInTheDocument();
    fireEvent.click(changedManagedGroup);
    expect(screen.getByRole("dialog", {
      name: "Skill details copied-local"
    })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    let resolveAutoCleanup: (() => void) | undefined;
    onAutoConsolidateSkillGroups.mockClear();
    onAutoConsolidateSkillGroups.mockImplementationOnce(
      (inputs: SkillCleanupRequest[], options) => new Promise((resolve) => {
        options?.onProgress?.({ skillKey: inputs[0].skillKey, status: "managing" });
        resolveAutoCleanup = () => {
          for (const input of inputs) {
            options?.onProgress?.({ skillKey: input.skillKey, status: "managed" });
          }
          resolve({
            completedSkillKeys: inputs.map((input) => input.skillKey),
            failures: {}
          });
        };
      })
    );
    const takeOverAllButton = within(discoveries).getByRole("button", {
      name: /Manage \d+ eligible Skills/
    });
    expect(takeOverAllButton.closest(".cleanup-bucket-heading--ready")).not.toBeNull();
    expect(takeOverAllButton.closest(".cleanup-bucket-actions")).not.toBeNull();
    expect(takeOverAllButton).toHaveClass(
      "ui-button",
      "ui-button--compact",
      "ui-button--primary"
    );
    expect(takeOverAllButton).toHaveTextContent(/Manage \d+/);
    fireEvent.click(takeOverAllButton);
    const bulkCleanupDialog = screen.getByRole("dialog", { name: "Manage eligible local Skills" });
    expect(bulkCleanupDialog).toHaveTextContent("Remove unavailable links");
    expect(bulkCleanupDialog).toHaveTextContent("Save and manage existing copies");
    expect(bulkCleanupDialog).not.toHaveTextContent("Copied Local");
    expect(bulkCleanupDialog).toHaveTextContent("Legacy Reviewer");
    expect(bulkCleanupDialog).toHaveTextContent("Manage shared Skills in place");
    expect(bulkCleanupDialog).toHaveTextContent("compat-reviewer");
    fireEvent.click(
      within(bulkCleanupDialog).getByRole("button", { name: /Manage \d+ skills/ })
    );
    await waitFor(() => expect(onAutoConsolidateSkillGroups).toHaveBeenCalledTimes(1));
    expect(within(bulkCleanupDialog).getByText("Managing...")).toBeInTheDocument();
    expect(within(bulkCleanupDialog).getByRole("button", { name: "Stop after current" }))
      .toBeInTheDocument();
    expect(takeOverAllButton).toHaveTextContent("Managing...");
    expect(screen.getByRole("button", { name: "Close library tool" })).toBeDisabled();
    resolveAutoCleanup?.();
    await waitFor(() => {
      const cleanupRequests = onAutoConsolidateSkillGroups.mock.calls
        .flatMap((call) => call[0] as SkillCleanupRequest[]);
      expect(cleanupRequests).toEqual(expect.arrayContaining([
        expect.objectContaining({ skillKey: "legacy-reviewer" }),
        expect.objectContaining({ skillKey: "target-only-reviewer" })
      ]));
      expect(cleanupRequests).not.toEqual(expect.arrayContaining([
        expect.objectContaining({ skillKey: "copied-local" })
      ]));
    });
    await waitFor(() => expect(within(bulkCleanupDialog).getByRole("button", { name: "Close" }))
      .toBeEnabled());
    expect(bulkCleanupDialog).toHaveTextContent("Managed");
    fireEvent.click(within(bulkCleanupDialog).getByRole("button", { name: "Close" }));
    fireEvent.click(within(discoveries).getByRole("button", { name: "Review shared folder" }));
    expect(onCleanupScopeChange).toHaveBeenCalledWith({ kind: "shared" });

    rerender(renderPanel("discoveries", undefined, false, [], {}, { kind: "shared" }));
    const sharedSkills = await screen.findByRole("region", { name: "Shared Skills" });
    expect(within(sharedSkills).getByRole("button", { name: "Change…" }))
      .toBeInTheDocument();
    expect(within(sharedSkills).queryByRole("button", { name: /Manage \d+ eligible Skills/ }))
      .not.toBeInTheDocument();
    fireEvent.click(within(sharedSkills).getByRole("button", { name: "Change…" }));
    fireEvent.click(screen.getByRole("radio", { name: /Leave as-is/ }));
    expect(onSetSharedSkillAreaMode).not.toHaveBeenCalledWith("keep");
    fireEvent.click(within(sharedSkills).getByRole("button", { name: "Change…" }));
    fireEvent.click(screen.getByRole("radio", { name: /Manage shared Skills/ }));
    const sharedManagementDialog = screen.getByRole("dialog", { name: "Manage shared Skills" });
    expect(sharedManagementDialog).toHaveTextContent(
      "Profiles and Agent-specific directories will not be changed."
    );
    fireEvent.click(within(sharedManagementDialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(sharedSkills).getByRole("button", { name: "Change…" }));
    fireEvent.click(screen.getByRole("button", {
      name: "Move shared Skills to Profile control…"
    }));
    const profilesOnlyDialog = screen.getByRole("dialog", {
      name: "Move shared Skills to Profile control"
    });
    expect(profilesOnlyDialog).toHaveTextContent("then remove the listed shared entries");
    expect(profilesOnlyDialog).toHaveTextContent(
      "Linked source folders and the parent shared folder are never deleted."
    );
    expect(within(profilesOnlyDialog).getByRole("button", {
      name: "Move shared Skills to Profile control"
    })).toHaveClass("ui-button--warning");
    fireEvent.click(within(profilesOnlyDialog).getByRole("button", { name: "Cancel" }));
    rerender(renderPanel("discoveries"));
    const externalGroup = screen.getByRole("group", {
      name: "Cleanup group external-reviewer"
    });
    expect(externalGroup).toHaveTextContent("2 versions");
    await waitFor(() =>
      expect(
        within(externalGroup).getByRole("button", { name: "Add to Library external-reviewer" })
      ).toBeEnabled()
    );
    expect(onRetireSharedSkill).not.toHaveBeenCalled();
    fireEvent.click(
      within(externalGroup).getByRole("button", { name: "Add to Library external-reviewer" })
    );
    const externalDialog = screen.getByRole("dialog", { name: "Review skill cleanup" });
    expect(externalDialog).toHaveTextContent("Version to keep in Library");
    expect(externalDialog).toHaveTextContent("/tmp/opencode/skills/external-reviewer");
    expect(externalDialog).toHaveTextContent("/tmp/codex/skills/external-reviewer");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Review skill cleanup" })).not.toBeInTheDocument();
    const representedExternalGroup = screen.getByRole("group", {
      name: "Cleanup group represented-external"
    });
    expect(representedExternalGroup).toHaveTextContent("Not managed");
    fireEvent.click(representedExternalGroup);
    expect(screen.getByRole("dialog", {
      name: "Skill details represented-external"
    })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      within(representedExternalGroup).queryByRole("button", { name: /ownership/i })
    ).not.toBeInTheDocument();
    const cleanupHistory = screen.getByRole("region", { name: "Cleanup history" });
    expect(cleanupHistory).toHaveTextContent("shared-reviewer");
    expect(cleanupHistory).not.toHaveClass("resource-section");
    expect(discoveries.querySelector(".target-discovery-section")).toContainElement(cleanupHistory);
    expect(
      screen.getByRole("region", { name: "Cleanup history" }).querySelector(".cleanup-history-row")
    ).toHaveClass("resource-row");
    const originalApi = window.agentEnv;
    Object.defineProperty(window, "agentEnv", { configurable: true, value: { ...originalApi, previewManagedBackup: async () => ({
      files: [{ path: "/tmp/test/skills/shared-reviewer", state: "saved" }, { path: "/tmp/new-copy", state: "missing" }] }) } });
    fireEvent.click(screen.getByRole("button", { name: "Restore cleanup shared-reviewer" }));
    expect(onRestoreCleanup).not.toHaveBeenCalled();
    const restore = screen.getByRole("dialog", { name: "Restore backup" });
    expect(await within(restore).findByText("/tmp/new-copy")).toBeVisible();
    fireEvent.click(within(restore).getByRole("button", { name: "Cancel" }));
    expect(onRestoreCleanup).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Restore cleanup shared-reviewer" }));
    await screen.findByText("/tmp/new-copy");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Restore backup" })).getByRole("button", { name: "Restore" }));
    Object.defineProperty(window, "agentEnv", { configurable: true, value: originalApi });
    expect(onRestoreCleanup).toHaveBeenCalledWith("cleanup-1");
    expect(screen.getByRole("group", { name: "Cleanup group target-only-reviewer" })).toHaveTextContent(
      "2 locations"
    );
    const mixedGroup = screen.getByRole("group", { name: "Cleanup group target-only-reviewer" });
    expect(mixedGroup).toHaveTextContent("Not managed");
    expect(within(mixedGroup).queryByText("Ignored", { exact: true })).not.toBeInTheDocument();
    expect(
      within(mixedGroup).queryByRole("button", { name: "Add to Library target-only-reviewer" })
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(mixedGroup).getByRole("button", {
        name: "More cleanup actions for target-only-reviewer"
      })
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Details" }));
    const detailsDialog = screen.getByRole("dialog", {
      name: "Skill details target-only-reviewer"
    });
    expect(detailsDialog).toHaveTextContent("Found on disk");
    expect(detailsDialog).toHaveTextContent("/tmp/opencode/skills/target-only-reviewer");
    expect(within(detailsDialog).getAllByRole("region", { name: /Version / })).toHaveLength(1);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: "Skill details target-only-reviewer" })
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(mixedGroup).getByRole("button", {
        name: "More cleanup actions for target-only-reviewer"
      })
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Review unmanaged paths" }));
    expect(onManageSkillGroupWithAgentEnv).toHaveBeenCalledWith(
      "target-only-reviewer"
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Close library tool" })).toBeEnabled()
    );

    const conflictGroup = screen.getByRole("group", { name: "Cleanup group conflict-reviewer" });
    expect(conflictGroup).toHaveTextContent("2 versions");
    expect(conflictGroup).toHaveTextContent("2 different content versions · 2 locations");
    expect(conflictGroup).toHaveTextContent("Modified");
    fireEvent.click(
      within(conflictGroup).getByRole("button", {
        name: "More cleanup actions for conflict-reviewer"
      })
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Details" }));
    const conflictDetails = screen.getByRole("dialog", {
      name: "Skill details conflict-reviewer"
    });
    expect(within(conflictDetails).getAllByRole("region", { name: /Version / })).toHaveLength(2);
    expect(conflictDetails).toHaveTextContent("Modified");
    fireEvent.click(within(conflictDetails).getByRole("button", { name: "Close" }));
    const unavailableGroup = screen.getByRole("group", { name: "Cleanup group debug-helper" });
    expect(unavailableGroup).toHaveTextContent("Unavailable");
    fireEvent.click(
      within(unavailableGroup).getByRole("button", {
        name: "More cleanup actions for debug-helper"
      })
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Details" }));
    const unavailableDetails = screen.getByRole("dialog", {
      name: "Skill details debug-helper"
    });
    expect(unavailableDetails).toHaveTextContent("Broken links");
    expect(unavailableDetails).toHaveTextContent(
      "Skill link target is unavailable: /tmp/trae/skills/debug-helper"
    );
    fireEvent.click(within(unavailableDetails).getByRole("button", { name: "Copy details" }));
    await waitFor(() => expect(onCopyCleanupDetails).toHaveBeenCalledWith(
      expect.stringContaining("Path: /tmp/trae/skills/debug-helper")
    ));
    expect(onCopyCleanupDetails).toHaveBeenCalledWith(
      expect.stringContaining(
        "Runtime issue [unreadable-skill/warning]: Skill link target is unavailable"
      )
    );
    expect(within(unavailableDetails).getByRole("button", { name: "Copied" }))
      .toBeInTheDocument();
    fireEvent.click(
      within(unavailableDetails).getByRole("button", { name: "Remove unavailable links" })
    );
    await waitFor(() => expect(onAutoConsolidateSkillGroups).toHaveBeenLastCalledWith([
      expect.objectContaining({
        skillKey: "debug-helper",
        locations: [expect.objectContaining({ path: "/tmp/trae/skills/debug-helper" })]
      })
    ]));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Skill details debug-helper" }))
        .not.toBeInTheDocument()
    );
    fireEvent.click(
      within(conflictGroup).getByRole("button", {
        name: "More cleanup actions for conflict-reviewer"
      })
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Leave unmanaged" }));
    expect(onLeaveSkillGroupUnmanaged).toHaveBeenCalledWith(
      "conflict-reviewer"
    );
    const conflictLocations = within(conflictGroup).getByLabelText(
      "Full cleanup locations conflict-reviewer"
    );
    const closeCountBeforeTooltipClick = onCloseTool.mock.calls.length;
    fireEvent.focus(conflictLocations);
    const conflictLocationsTooltip = screen.getByRole("tooltip");
    expect(conflictLocationsTooltip).toHaveTextContent(
      "/tmp/codex/skills/another-very-long-parent-directory/conflict-reviewer"
    );
    fireEvent.mouseEnter(conflictLocationsTooltip);
    fireEvent.mouseDown(conflictLocationsTooltip);
    fireEvent.click(conflictLocationsTooltip);
    expect(onCloseTool).toHaveBeenCalledTimes(closeCountBeforeTooltipClick);
    expect(screen.getByRole("region", { name: "Local Skills Manager" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Local Skills Manager" })).toBeInTheDocument();
    fireEvent.click(
      within(conflictGroup).getByRole("button", { name: "Add to Library conflict-reviewer" })
    );
    let conflictDialog = screen.getByRole("dialog", { name: "Review skill cleanup" });
    expect(conflictDialog).toHaveTextContent("Version to keep in Library");
    expect(conflictDialog).toHaveTextContent("Choose the copy whose contents you want to preserve");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Review skill cleanup" })).not.toBeInTheDocument();
    expect(onCloseTool).toHaveBeenCalledTimes(3);
    fireEvent.click(
      within(conflictGroup).getByRole("button", { name: "Add to Library conflict-reviewer" })
    );
    conflictDialog = screen.getByRole("dialog", { name: "Review skill cleanup" });
    expect(conflictDialog).toHaveTextContent("Modified");
    const codexVersion = within(conflictDialog).getByRole("radio", { name: /Codex/ });
    fireEvent.click(codexVersion);
    const codexLocation = within(conflictDialog).getByRole("checkbox", { name: /Codex/ });
    expect(codexLocation).toBeChecked();
    expect(codexLocation).toBeDisabled();
    const fullSourcePath = within(conflictDialog).getByLabelText(
      "Full source path /tmp/codex/skills/another-very-long-parent-directory/conflict-reviewer"
    );
    Object.defineProperties(fullSourcePath, {
      clientWidth: { configurable: true, value: 120 },
      scrollWidth: { configurable: true, value: 420 }
    });
    fireEvent.focus(fullSourcePath);
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "/tmp/codex/skills/another-very-long-parent-directory/conflict-reviewer"
    );
    fireEvent.click(
      within(conflictDialog).getByRole("button", { name: "Add to Library" })
    );
    expect(within(conflictDialog).getByRole("button", { name: "Applying..." })).toHaveAttribute(
      "aria-busy",
      "true"
    );
    expect(within(conflictDialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(onConsolidateSkillGroup).toHaveBeenCalledWith({
      skillKey: "conflict-reviewer",
      libraryId: "conflict-reviewer",
      canonicalPath: "/tmp/codex/skills/another-very-long-parent-directory/conflict-reviewer",
      libraryAction: "create",
      mode: "target-copies",
      sharedLocations: undefined,
      locations: [
        {
          targetId: "opencode",
          path: "/tmp/opencode/skills/a-very-long-parent-directory/conflict-reviewer",
          contentHash: "opencode-conflict-hash"
        },
        {
          targetId: "codex",
          path: "/tmp/codex/skills/another-very-long-parent-directory/conflict-reviewer",
          contentHash: "codex-conflict-hash"
        }
      ]
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Review skill cleanup" })).not.toBeInTheDocument()
    );

    rerender(
      renderPanel(undefined, [
        {
          id: "shared-reviewer",
          previewId: "preview-shared-reviewer",
          name: "Shared Reviewer",
          sourceType: "local",
          updateAvailable: true,
          changes: [{ path: "SKILL.md", before: "old", after: "new", diff: "diff" }],
          errors: [],
          impact: {
            profileNames: ["Daily Coding"],
            linkedInstallCount: 1,
            linkedTargetIds: ["opencode"],
            copiedInstallCount: 0,
            copiedTargetIds: []
          }
        },
        {
          id: "broken-reviewer",
          previewId: "preview-broken-reviewer",
          name: "Broken Reviewer",
          sourceType: "local",
          updateAvailable: false,
          changes: [],
          errors: ["Source unavailable"],
          impact: {
            profileNames: [],
            linkedInstallCount: 0,
            linkedTargetIds: [],
            copiedInstallCount: 0,
            copiedTargetIds: []
          }
        }
      ], false, [{ id: "missing-reviewer", error: "Source directory is unavailable" }])
    );
    const bulkDialog = screen.getByRole("dialog", { name: "Update all skills" });
    expect(bulkDialog).toHaveTextContent("1 update previews could not be prepared");
    expect(bulkDialog).toHaveTextContent("missing-reviewer");
    expect(bulkDialog).toHaveTextContent("Source directory is unavailable");
    expect(bulkDialog.querySelectorAll(".bulk-update-disclosure")).toHaveLength(2);
    fireEvent.click(within(bulkDialog).getByRole("button", { name: "Retry failed previews" }));
    expect(onPreviewAllLibrarySkillUpdates).toHaveBeenCalledWith([
      "shared-reviewer",
      "broken-reviewer",
      "missing-reviewer"
    ]);
    const partialApply = within(bulkDialog).getByRole("button", { name: "Update selected (1)" });
    expect(partialApply).toBeEnabled();
    fireEvent.click(partialApply);
    expect(onUpdateAllLibrarySkills).toHaveBeenCalledWith(
      [expect.objectContaining({ id: "shared-reviewer", previewId: "preview-shared-reviewer" })],
      false
    );

    rerender(
      renderPanel(
        undefined,
        [
          {
            id: "shared-reviewer",
            previewId: "preview-shared-reviewer",
            name: "Shared Reviewer",
            sourceType: "local",
            updateAvailable: true,
            changes: [{ path: "SKILL.md", before: "old", after: "new", diff: "diff" }],
            errors: [],
            impact: {
              profileNames: ["Daily Coding"],
              linkedInstallCount: 1,
              linkedTargetIds: ["opencode"],
              copiedInstallCount: 0,
              copiedTargetIds: []
            }
          }
        ],
        false,
        [],
        { "shared-reviewer": { status: "updated" } }
      )
    );
    const completedDialog = screen.getByRole("dialog", { name: "Update all skills" });
    expect(
      within(completedDialog).getByRole("status", { name: "Shared Reviewer: Done" })
    ).toBeInTheDocument();
    expect(within(completedDialog).getByRole("button", { name: "Close" })).toBeEnabled();
    expect(within(completedDialog).queryByRole("button", { name: "Update selected (1)" })).toBeNull();
  }, 30_000);

  it("falls back from a private GitHub URL to SSH-backed System Git and preserves its directory scope", async () => {
    const scanResult = {
      repository: "https://github.com/acme/agent-skills.git",
      ref: "main",
      directory: "skills/engineering",
      transport: "system-git" as const,
      accessTransport: "ssh" as const,
      sourceScope: {
        formatVersion: 1 as const,
        canonicalLink: "https://github.com/acme/agent-skills/tree/main/skills/engineering",
        repository: "https://github.com/acme/agent-skills.git",
        ref: "main",
        directory: "skills/engineering"
      },
      truncated: false,
      candidates: [
        {
          id: "review-internal",
          name: "Internal Review",
          description: "Company review workflow",
          directory: "skills/engineering/review",
          source: {
            kind: "git" as const,
            locator: "https://github.com/acme/agent-skills.git",
            ref: "main",
            subpath: "skills/engineering/review"
          },
          contentRevision: "tree-123",
          resolvedCommit: "commit-123",
          status: "ready" as const
        }
      ]
    };
    let rejectFirstScan: ((reason: Error) => void) | undefined;
    const onScanRepositorySkills = vi.fn()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => {
        rejectFirstScan = reject;
      }))
      .mockResolvedValue(scanResult);
    const onCancelRepositoryOperations = vi.fn().mockImplementation(async () => {
      rejectFirstScan?.(new Error("Git command was cancelled"));
    });
    const onScanGitHubSkills = vi.fn().mockRejectedValue(
      new Error("GitHub request failed (404 Not Found): private repository")
    );
    let completeRepositoryImport: (() => void) | undefined;
    const onImportRepositorySkills = vi.fn().mockImplementation((
      inputs: RepositorySkillImportInput[],
      options?: SkillImportQueueOptions
    ) => {
      const sourceUrl = `${inputs[0].repository}\0${inputs[0].ref}\0${inputs[0].directory}`;
      options?.onProgress?.({ sourceUrl, status: "importing" });
      return new Promise((resolve) => {
        completeRepositoryImport = () => {
          options?.onProgress?.({ sourceUrl, status: "imported" });
          resolve({
            imported: [{
              id: "review-internal",
              name: "Internal Review",
              description: "Company review workflow",
              path: "/tmp/library/review-internal",
              sourceType: "git" as const,
              source: inputs[0].repository,
              updatePolicy: "tracked" as const,
              remoteRef: inputs[0].ref,
              contentHash: "tree-123",
              updatedAt: "2026-07-17T00:00:00.000Z"
            }],
            failed: []
          });
        };
      });
    });
    const noop = vi.fn();

    render(
      <LegacySkillLibraryPanel
        sourceGroups={[]}
        libraryMode="skills"
        onLibraryModeChange={vi.fn()}
        onCheckSourceGroup={vi.fn().mockResolvedValue(undefined)}
        onCheckMonitoredSourceGroups={vi.fn().mockResolvedValue(undefined)}
        onPreviewSourceMerge={vi.fn()}
        onMergeSources={vi.fn()}
        onSetSourceName={vi.fn()}
        librarySkills={[]}
        skillUpdates={[]}
        skillInventory={[]}
        cleanupBackups={[]}
        skillUsage={{}}
        activeTool="import"
        onCloseTool={noop}
        onRefreshInventory={vi.fn().mockResolvedValue(undefined)}
        onSelectLocalSkillSource={vi.fn().mockResolvedValue(undefined)}
        onReleaseSkillArchive={vi.fn().mockResolvedValue(undefined)}
        onListSkillFiles={vi.fn().mockResolvedValue([])}
        onReadSkillFile={vi.fn().mockResolvedValue({
          path: "SKILL.md",
          kind: "text",
          sizeBytes: 0,
          content: ""
        })}
        onImportUnmanaged={vi.fn().mockResolvedValue(false)}
        onImportExternal={vi.fn().mockResolvedValue(false)}
        onScanGitHubSkills={onScanGitHubSkills}
        onImportGitHubSkills={vi.fn()}
        onScanRepositorySkills={onScanRepositorySkills}
        onImportRepositorySkills={onImportRepositorySkills}
        onCancelRepositoryOperations={onCancelRepositoryOperations}
        onManageTargetSkill={noop}
        onConsolidateSkillGroup={vi.fn().mockResolvedValue(false)}
        onAutoConsolidateSkillGroups={vi.fn().mockResolvedValue([])}
        onSaveUpdateSettings={vi.fn().mockResolvedValue(true)}
        onSetAvailability={vi.fn().mockResolvedValue(true)}
        onSetIcon={noop}
        onPreviewLibrarySkillUpdate={noop}
        onCloseUpdatePreview={noop}
        onUpdateLibrarySkill={noop}
        onUpdateAllLibrarySkills={noop}
        onPreviewAllLibrarySkillUpdates={noop}
        onCloseBulkUpdatePreview={noop}
        onRemoveLibrarySkill={noop}
        onPreviewSkillMerge={vi.fn()}
        onMergeLibrarySkills={vi.fn().mockResolvedValue(false)}
        onReviewSkillUsage={noop}
        onCheckUpdates={noop}
        onOpenSource={noop}
        onCopySource={noop}
        onCopyCleanupDetails={vi.fn().mockResolvedValue(true)}
        onLeaveSkillGroupUnmanaged={noop}
        onManageSkillGroupWithAgentEnv={noop}
        onSetSharedSkillRetention={vi.fn().mockResolvedValue(false)}
        onRetireSharedSkill={vi.fn().mockResolvedValue(false)}
        onMoveSharedSkillToAgents={vi.fn().mockResolvedValue(false)}
        onRestoreCleanup={noop}
        viewState={defaultSkillLibraryViewState}
        onViewStateChange={noop}
      />
    );

    fireEvent.click(screen.getByRole("tab", { name: "Repository" }));
    fireEvent.change(screen.getByLabelText("Repository address"), {
      target: { value: "https://github.com/acme/agent-skills/tree/main/skills/engineering" }
    });
    const scanButton = screen.getByRole("button", { name: "Scan" });
    fireEvent.click(scanButton);
    const closeButton = screen.getByRole("button", { name: "Close" });
    await waitFor(() => expect(closeButton).toBeEnabled());
    fireEvent.click(closeButton);
    await waitFor(() => expect(onCancelRepositoryOperations).toHaveBeenCalledTimes(1));
    await screen.findByText("Git command was cancelled");
    await waitFor(() => expect(scanButton).toBeEnabled());
    fireEvent.click(scanButton);

    await screen.findByRole("checkbox", { name: "Select Internal Review" });
    expect(onScanGitHubSkills).toHaveBeenCalledWith(
      "https://github.com/acme/agent-skills/tree/main/skills/engineering"
    );
    expect(onScanRepositorySkills).toHaveBeenLastCalledWith({
      repository: "https://github.com/acme/agent-skills/tree/main/skills/engineering",
      ref: undefined,
      directory: undefined,
      transport: "system-git"
    });
    expect(screen.getByLabelText("Repository scan source")).toHaveTextContent("SSH fallback");
    fireEvent.click(screen.getByRole("button", { name: "Import 1" }));
    const importingButton = screen.getByRole("button", { name: "Importing..." });
    expect(importingButton).toHaveAttribute("aria-busy", "true");
    expect(importingButton.querySelector("svg")).toHaveClass("is-spinning");
    expect(
      screen.getByRole("status", { name: "Internal Review: importing" }).querySelector("svg")
    ).toHaveClass("is-spinning");
    await waitFor(() => expect(onImportRepositorySkills).toHaveBeenCalledWith([
      {
        repository: "https://github.com/acme/agent-skills.git",
        ref: "main",
        directory: "skills/engineering/review",
        transport: "system-git",
        id: "review-internal",
        sourceCollection: {
          formatVersion: 1,
          canonicalLink: "https://github.com/acme/agent-skills/tree/main/skills/engineering",
          repository: "https://github.com/acme/agent-skills.git",
          ref: "main",
          directory: "skills/engineering",
          sourceSubpath: "review"
        }
      }
    ], expect.objectContaining({
      onProgress: expect.any(Function),
      shouldStop: expect.any(Function)
    })));
    await act(async () => completeRepositoryImport?.());
    expect(await screen.findByText("All 1 skills imported")).toBeInTheDocument();
  });

  it("reviews same-name Library differences and keeps content and source choices independent", async () => {
    const preview = {
      name: "reviewer",
      entries: [
        {
          id: "reviewer-alpha",
          name: "reviewer",
          description: "Alpha",
          version: "1.0.0",
          contentHash: "alpha-hash",
          sourceType: "local" as const,
          source: "/tmp/alpha",
          modifiedAt: "2026-07-18T08:00:00.000Z",
          skillMarkdown: "# Alpha\n",
          globallyEnabled: true,
          updatePolicy: "untracked" as const,
          profileNames: ["Daily Coding"],
          installCount: 1
        },
        {
          id: "reviewer-beta",
          name: "reviewer",
          description: "Beta",
          version: "2.0.0",
          contentHash: "beta-hash",
          sourceType: "github" as const,
          source: "https://github.com/acme/reviewer",
          modifiedAt: "2026-07-20T09:30:00.000Z",
          skillMarkdown: "# Beta\n",
          globallyEnabled: true,
          updatePolicy: "tracked" as const,
          profileNames: [],
          installCount: 0
        }
      ],
      comparisons: [
        {
          leftId: "reviewer-alpha",
          rightId: "reviewer-beta",
          identical: false,
          changes: [
            {
              path: "SKILL.md",
              before: "# Alpha\n",
              after: "# Beta\n",
              diff: "--- before\n+++ after\n@@\n-# Alpha\n+# Beta\n"
            }
          ]
        }
      ],
      profileCount: 1,
      installCount: 1
    };
    const onPreviewSkillMerge = vi.fn().mockResolvedValue(preview);
    const onMergeLibrarySkills = vi.fn().mockResolvedValue(true);
    const noop = vi.fn();

    render(
      <LegacySkillLibraryPanel
        sourceGroups={[]}
        libraryMode="skills"
        onLibraryModeChange={vi.fn()}
        onCheckSourceGroup={vi.fn().mockResolvedValue(undefined)}
        onCheckMonitoredSourceGroups={vi.fn().mockResolvedValue(undefined)}
        onPreviewSourceMerge={vi.fn()}
        onMergeSources={vi.fn()}
        onSetSourceName={vi.fn()}
        librarySkills={preview.entries.map((entry) => ({
          id: entry.id,
          name: entry.name,
          description: entry.description,
          version: entry.version,
          path: `/tmp/library/${entry.id}`,
          sourceType: entry.sourceType,
          source: entry.source,
          globallyEnabled: entry.globallyEnabled,
          updatePolicy: entry.updatePolicy,
          contentHash: entry.contentHash,
          updatedAt: "2026-07-16T00:00:00.000Z"
        }))}
        skillUpdates={[]}
        skillInventory={[]}
        cleanupBackups={[]}
        skillUsage={{ "reviewer-alpha": ["Daily Coding"] }}
        onRefreshInventory={vi.fn().mockResolvedValue(undefined)}
        onSelectLocalSkillSource={vi.fn().mockResolvedValue(undefined)}
        onReleaseSkillArchive={vi.fn().mockResolvedValue(undefined)}
        onListSkillFiles={vi.fn().mockResolvedValue([])}
        onReadSkillFile={vi.fn().mockResolvedValue({
          path: "SKILL.md",
          kind: "text",
          sizeBytes: 0,
          content: ""
        })}
        onImportUnmanaged={vi.fn().mockResolvedValue(false)}
        onImportExternal={vi.fn().mockResolvedValue(false)}
        onScanGitHubSkills={vi.fn()}
        onImportGitHubSkills={vi.fn()}
        onScanRepositorySkills={vi.fn()}
        onImportRepositorySkills={vi.fn()}
        onCancelRepositoryOperations={vi.fn().mockResolvedValue(undefined)}
        onManageTargetSkill={noop}
        onConsolidateSkillGroup={vi.fn().mockResolvedValue(false)}
        onAutoConsolidateSkillGroups={vi.fn().mockResolvedValue([])}
        onSaveUpdateSettings={vi.fn().mockResolvedValue(true)}
        onSetAvailability={vi.fn().mockResolvedValue(true)}
        onSetIcon={noop}
        onPreviewLibrarySkillUpdate={noop}
        onCloseUpdatePreview={noop}
        onUpdateLibrarySkill={noop}
        onUpdateAllLibrarySkills={noop}
        onPreviewAllLibrarySkillUpdates={noop}
        onCloseBulkUpdatePreview={noop}
        onRemoveLibrarySkill={noop}
        onPreviewSkillMerge={onPreviewSkillMerge}
        onMergeLibrarySkills={onMergeLibrarySkills}
        onReviewSkillUsage={noop}
        onCheckUpdates={noop}
        onOpenSource={noop}
        onCopySource={noop}
        onCopyCleanupDetails={vi.fn().mockResolvedValue(true)}
        onLeaveSkillGroupUnmanaged={noop}
        onManageSkillGroupWithAgentEnv={noop}
        onSetSharedSkillRetention={vi.fn().mockResolvedValue(true)}
        onRetireSharedSkill={vi.fn().mockResolvedValue(true)}
        onMoveSharedSkillToAgents={vi.fn().mockResolvedValue(true)}
        onRestoreCleanup={noop}
        viewState={defaultSkillLibraryViewState}
        onViewStateChange={noop}
      />
    );

    const row = screen.getByRole("group", { name: "Library item reviewer-alpha" });
    fireEvent.click(within(row).getByRole("button", { name: "More actions for reviewer-alpha" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Merge duplicates" }));
    expect(await screen.findByRole("dialog", { name: "Merge same-name Skills" }))
      .toHaveTextContent("Modified");

    const dialog = await screen.findByRole("dialog", { name: "Merge same-name Skills" });
    expect(within(dialog).getByText("SKILL.md")).toBeInTheDocument();
    const keepGroup = within(dialog).getByRole("group", { name: "Keep Skill" });
    const sourceGroup = within(dialog).getByRole("group", { name: "Keep update source" });
    fireEvent.click(within(keepGroup).getByRole("radio", { name: /reviewer-beta/ }));
    fireEvent.click(within(sourceGroup).getByRole("radio", { name: /reviewer-alpha/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Merge Skills" }));

    await waitFor(() => expect(onMergeLibrarySkills).toHaveBeenCalledWith({
      ids: ["reviewer-alpha", "reviewer-beta"],
      keepId: "reviewer-beta",
      sourceId: "reviewer-alpha",
      expectedContentHashes: {
        "reviewer-alpha": "alpha-hash",
        "reviewer-beta": "beta-hash"
      }
    }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Merge same-name Skills" })).not.toBeInTheDocument()
    );
  });
});
