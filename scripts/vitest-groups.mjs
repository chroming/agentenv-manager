export const electronE2eTestFiles = [
  "tests/e2e/aiAssistance.e2e.test.ts",
  "tests/e2e/aiServiceSettings.e2e.test.ts",
  "tests/e2e/catalogViews.e2e.test.ts",
  "tests/e2e/skillTagSuggestions.e2e.test.ts",
  "tests/e2e/skillSummaries.e2e.test.ts",
  "tests/e2e/skillReadReliability.e2e.test.ts",
  "tests/e2e/electronAppUpdates.e2e.test.ts",
  "tests/e2e/conversations.e2e.test.ts",
  "tests/e2e/conversationDeletion.e2e.test.ts",
  "tests/e2e/conversationHistorySearch.e2e.test.ts",
  "tests/e2e/desktopShell.e2e.test.ts",
  "tests/e2e/desktopRefreshLayout.e2e.test.ts",
  "tests/e2e/electronUiProfileSwitching.e2e.test.ts",
  "tests/e2e/instructions.e2e.test.ts",
  "tests/e2e/profileEvaluation.e2e.test.ts",
  "tests/e2e/projects.e2e.test.ts",
  "tests/e2e/remoteProfileEndpoint.e2e.test.ts",
  "tests/e2e/repositorySkillSource.e2e.test.ts",
  "tests/e2e/startupRecovery.e2e.test.ts",
  "tests/e2e/scopedResourceOperations.e2e.test.ts",
  "tests/e2e/workspaceSync.e2e.test.ts",
  "tests/e2e/worktrees.e2e.test.ts",
  "tests/e2e/worktreeRecoveryBackups.e2e.test.ts"
];

export const heavyElectronE2eTestFile =
  "tests/e2e/electronUiProfileSwitching.e2e.test.ts";

export const exclusiveElectronE2eTestNames = [
  "Electron UI profile switching e2e keeps Profile Skill edits, auto-save, and Preview responsive with many Skills",
  "Electron UI profile switching e2e keeps Library scale correct and responsive at supported viewports"
];

export const electronE2eExcludeGlob =
  "**/tests/e2e/{aiAssistance,aiServiceSettings,catalogViews,conversations,conversationDeletion,conversationHistorySearch,desktopShell,desktopRefreshLayout,electronAppUpdates,electronUiProfileSwitching,instructions,profileEvaluation,projects,remoteProfileEndpoint,repositorySkillSource,scopedResourceOperations,skillReadReliability,skillSummaries,skillTagSuggestions,startupRecovery,workspaceSync,worktrees,worktreeRecoveryBackups}.e2e.test.ts";
