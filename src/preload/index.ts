import { contextBridge, ipcRenderer } from "electron";
import type { AgentEnvApi } from "../shared/types";
import { AGENTENV_RUNTIME_VERSION } from "../shared/runtimeVersion";

const api: AgentEnvApi = {
  runtimeVersion: AGENTENV_RUNTIME_VERSION,
  platform: process.platform,
  readAIPreferences: () => ipcRenderer.invoke("ai:preferences"),
  saveAIPreferences: (input) => ipcRenderer.invoke("ai:configure", input),
  onAIRequestProgress: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, value: import("../shared/aiReliability").AIRequestProgress) => callback(value);
    ipcRenderer.on("ai:progress", listener);
    return () => { ipcRenderer.removeListener("ai:progress", listener); };
  },
  onAIPreferencesChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, value: import("../shared/aiAssistance").AIPreferences) => callback(value);
    ipcRenderer.on("ai:preferences-changed", listener);
    return () => { ipcRenderer.removeListener("ai:preferences-changed", listener); };
  },
  prepareAIAnalysis: (subject, locale, mode) => ipcRenderer.invoke("ai:prepare", subject, locale, mode),
  generateAIAnalysis: (input) => ipcRenderer.invoke("ai:generate", input),
  cancelAIAnalysis: (id) => ipcRenderer.invoke("ai:cancel", id),
  readSkillSummaryConfig: () => ipcRenderer.invoke("skill-summaries:config"),
  testAIService: () => ipcRenderer.invoke("skill-summaries:test"),
  prepareSkillTagSuggestions: (id, locale) => ipcRenderer.invoke("skill-tags:prepare", id, locale),
  generateSkillTagSuggestions: (input) => ipcRenderer.invoke("skill-tags:generate", input),
  cancelSkillTagSuggestions: (id) => ipcRenderer.invoke("skill-tags:cancel", id),
  prepareSkillSummary: (id) => ipcRenderer.invoke("skill-summaries:prepare", id),
  saveSkillSummaryConfig: (input) => ipcRenderer.invoke("skill-summaries:configure", input),
  environmentHistory: id => ipcRenderer.invoke("targets:history", id),
  listSkillVersions: id => ipcRenderer.invoke("skills:versions", id),
  previewSkillVersion: (id, backup) => ipcRenderer.invoke("skills:preview-version", id, backup),
  compareSkillVersions: (id, before, after) => ipcRenderer.invoke("skills:compare-versions", id, before, after),
  listSkillSummaries: (id) => ipcRenderer.invoke("skill-summaries:history", id),
  generateSkillSummary: (input) => ipcRenderer.invoke("skill-summaries:generate", input),
  cancelSkillSummary: (requestId) => ipcRenderer.invoke("skill-summaries:cancel", requestId),
  readStartupStatus: () => ipcRenderer.invoke("startup:status"),
  onStartupStatusChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, status: Parameters<typeof callback>[0]) => callback(status);
    ipcRenderer.on("startup:status-changed", listener);
    return () => ipcRenderer.off("startup:status-changed", listener);
  },
  retryStartup: () => ipcRenderer.invoke("startup:retry"),
  openStartupDataFolder: () => ipcRenderer.invoke("startup:open-data-folder"),
  exportStartupDiagnostics: () => ipcRenderer.invoke("startup:export-diagnostics"),
  readDiagnosticIssue: (reference) =>
    ipcRenderer.invoke("diagnostics:read-issue", reference),
  readLatestDiagnosticIssue: () =>
    ipcRenderer.invoke("diagnostics:read-latest-issue"),
  exportDiagnostics: (reference) =>
    ipcRenderer.invoke("diagnostics:export", reference),
  openDiagnosticsFolder: () =>
    ipcRenderer.invoke("diagnostics:open-folder"),
  readAppUpdateStatus: () => ipcRenderer.invoke("app-updates:status"),
  checkAppUpdate: () => ipcRenderer.invoke("app-updates:check"),
  downloadAppUpdate: () => ipcRenderer.invoke("app-updates:download"),
  installAppUpdate: () => ipcRenderer.invoke("app-updates:install"),
  onAppUpdateStatusChanged: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      status: Parameters<typeof callback>[0]
    ) => callback(status);
    ipcRenderer.on("app-updates:status-changed", listener);
    return () => ipcRenderer.off("app-updates:status-changed", listener);
  },
  readTelemetryPreview: () => ipcRenderer.invoke("telemetry:preview"),
  decideTelemetry: (enabled) => ipcRenderer.invoke("telemetry:decide", enabled),
  reportRendererError: (input) =>
    ipcRenderer.send("diagnostics:renderer-error", input),
  quitApp: () => ipcRenderer.send("startup:quit"),
  onOpenSettingsRequested: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("app:open-settings-requested", listener);
    return () => ipcRenderer.off("app:open-settings-requested", listener);
  },
  onWindowCloseRequested: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("window:close-requested", listener);
    return () => ipcRenderer.off("window:close-requested", listener);
  },
  setWindowCloseGuard: (enabled) => ipcRenderer.send("window:set-close-guard", enabled),
  confirmWindowClose: () => ipcRenderer.send("window:confirm-close"),
  cancelWindowClose: () => ipcRenderer.send("window:cancel-close"),
  readWindowChromeState: () => ipcRenderer.invoke("window:chrome-state"),
  onWindowChromeStateChanged: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      state: Parameters<typeof callback>[0]
    ) => callback(state);
    ipcRenderer.on("window:chrome-state-changed", listener);
    return () => ipcRenderer.off("window:chrome-state-changed", listener);
  },
  openContextMenu: (items) => ipcRenderer.invoke("menu:open-context", items),
  copyText: (text) => ipcRenderer.invoke("clipboard:write-text", text),
  selectSkillFolder: () => ipcRenderer.invoke("dialog:select-skill-folder"),
  selectLocalSkillSource: () => ipcRenderer.invoke("dialog:select-local-skill-source"),
  releaseSkillArchive: (token) => ipcRenderer.invoke("skills:release-archive", token),
  selectTargetConfigRoot: (targetId) => ipcRenderer.invoke("dialog:select-target-config-root", targetId),
  selectComparisonWorkspace: () => ipcRenderer.invoke("dialog:select-comparison-workspace"),
  selectProjectFolder: () => ipcRenderer.invoke("dialog:select-project-folder"),
  selectWorktreeScanRoot: () => ipcRenderer.invoke("dialog:select-worktree-scan-root"),
  cachedWorktreeInventory: () => ipcRenderer.invoke("worktrees:cached-inventory"),
  inventoryWorktrees: (mode) => ipcRenderer.invoke("worktrees:inventory", mode),
  cancelWorktreeScan: () => ipcRenderer.invoke("worktrees:cancel-scan"),
  addWorktreeScanRoot: (path) => ipcRenderer.invoke("worktrees:add-root", path),
  setWorktreeBuiltinRoot: (path, enabled) => ipcRenderer.invoke("worktrees:set-builtin-root", path, enabled),
  removeWorktreeScanRoot: (path) => ipcRenderer.invoke("worktrees:remove-root", path),
  worktreeRepositoryLinks: () => ipcRenderer.invoke("worktrees:repository-links"),
  worktreeChangedPaths: (common, path) => ipcRenderer.invoke("worktrees:changed-paths", common, path),
  worktreeCommitTime: (common, path, head) => ipcRenderer.invoke("worktrees:commit-time", common, path, head),
  prioritizeWorktrees: (visible, selected) => ipcRenderer.invoke("worktrees:prioritize", visible, selected),
  inspectWorktreeArtifacts: (commonDir, path, request, force) => ipcRenderer.invoke("worktrees:artifacts", commonDir, path, request, force),
  cancelArtifactScan: request => ipcRenderer.invoke("worktrees:cancel-artifacts", request),
  onArtifactFound: callback => {
    const listener = (_event: Electron.IpcRendererEvent, request: string, row: import("../shared/worktrees").WorktreeArtifact) => callback(request, row);
    ipcRenderer.on("worktrees:artifact-found", listener);
    return () => { ipcRenderer.removeListener("worktrees:artifact-found", listener); };
  },
  deleteWorktreeArtifact: token => ipcRenderer.invoke("worktrees:delete-artifact", token),
  trashWorktreeArtifact: (token) => ipcRenderer.invoke("worktrees:trash-artifact", token),
  setWorktreeKeep: (commonDir, path, reason) => ipcRenderer.invoke("worktrees:set-keep", commonDir, path, reason),
  setWorktreeRepositoryKeep: (commonDir, reason) => ipcRenderer.invoke("worktrees:set-repository-keep", commonDir, reason),
  setWorktreeIntegrationRef: (commonDir, ref) => ipcRenderer.invoke("worktrees:set-integration-ref", commonDir, ref),
  previewWorktreeCleanup: (commonDir, path, allowDirty, mode) => ipcRenderer.invoke("worktrees:preview", commonDir, path, allowDirty, mode),
  previewWorktreeTrashDeletion: (id) => ipcRenderer.invoke("worktrees:preview-trash-deletion", id),
  previewWorktreeCleanupBatch: (items, requestId) => ipcRenderer.invoke("worktrees:preview-batch", items, requestId),
  onWorktreeInventoryChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, inventory: import("../shared/worktrees").WorktreeInventory) => callback(inventory);
    ipcRenderer.on("worktrees:inventory-changed", listener);
    return () => { ipcRenderer.removeListener("worktrees:inventory-changed", listener); };
  },
  onWorktreeProgress: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, value: import("../shared/worktrees").WorktreeOperationProgress) => callback(value);
    ipcRenderer.on("worktrees:progress", listener);
    return () => { ipcRenderer.removeListener("worktrees:progress", listener); };
  },
  removeWorktree: (preview, requestId) => ipcRenderer.invoke("worktrees:remove", preview, requestId),
  cancelWorktreeRemoval: (requestId) => ipcRenderer.invoke("worktrees:cancel-remove", requestId),
  listWorktreeRecovery: (scope) => ipcRenderer.invoke("worktrees:list-recovery", scope),
  restoreWorktree: (id) => ipcRenderer.invoke("worktrees:restore", id),
  selectConversationWorkspace: () =>
    ipcRenderer.invoke("dialog:select-conversation-workspace"),
  listProjects: () => ipcRenderer.invoke("projects:list"),
  findProjectByPath: (rootPath, deviceId) => ipcRenderer.invoke("projects:find-by-path", rootPath, deviceId),
  addProject: (input) => ipcRenderer.invoke("projects:add", input),
  testRemoteProjectPath: (deviceId, remotePath) =>
    ipcRenderer.invoke("projects:test-remote-path", deviceId, remotePath),
  listRemoteDirectories: (deviceId, directoryPath) =>
    ipcRenderer.invoke("projects:list-remote-directories", deviceId, directoryPath),
  updateProject: (input) => ipcRenderer.invoke("projects:update", input),
  removeProject: (id) => ipcRenderer.invoke("projects:remove", id),
  inspectProject: (id) => ipcRenderer.invoke("projects:inspect", id),
  previewProject: (projectId, agentId) => ipcRenderer.invoke("projects:preview", projectId, agentId),
  openProject: (projectId, agentId) => ipcRenderer.invoke("projects:open", projectId, agentId),
  readProjectResource: (projectId, resourceId) =>
    ipcRenderer.invoke("projects:read-resource", projectId, resourceId),
  prepareProjectInstruction: (projectId, agentId) =>
    ipcRenderer.invoke("projects:prepare-instruction", projectId, agentId),
  saveProjectResource: (input) => ipcRenderer.invoke("projects:save-resource", input),
  createProjectInstruction: (input) => ipcRenderer.invoke("projects:create-instruction", input),
  addProjectSkill: (input) => ipcRenderer.invoke("projects:add-skill", input),
  addProjectSkills: (input) => ipcRenderer.invoke("projects:add-skills", input),
  removeProjectSkill: (input) => ipcRenderer.invoke("projects:remove-skill", input),
  listProjectRecovery: (projectId) => ipcRenderer.invoke("projects:list-recovery", projectId),
  restoreProjectRecovery: (receiptId) => ipcRenderer.invoke("projects:restore", receiptId),
  listSupportedTargets: () => ipcRenderer.invoke("targets:list-supported"),
  probeSupportedTargets: (forceRefresh) =>
    ipcRenderer.invoke("targets:probe-supported", forceRefresh),
  listTargets: (forceRefresh) => ipcRenderer.invoke("targets:list", forceRefresh),
  listTargetStates: () => ipcRenderer.invoke("targets:list-states"),
  listRemoteDevices: () => ipcRenderer.invoke("remote-devices:list"),
  listSshConfigHosts: () => ipcRenderer.invoke("remote-devices:list-ssh-config-hosts"),
  resolveSshConfigHost: (alias) =>
    ipcRenderer.invoke("remote-devices:resolve-ssh-config-host", alias),
  addRemoteDevice: (input) => ipcRenderer.invoke("remote-devices:add", input),
  updateRemoteDevice: (input) => ipcRenderer.invoke("remote-devices:update", input),
  removeRemoteDevice: (id) => ipcRenderer.invoke("remote-devices:remove", id),
  probeRemoteDevice: (id, forceRefresh) =>
    ipcRenderer.invoke("remote-devices:probe", id, forceRefresh),
  listRemoteEndpoints: (forceRefresh) =>
    ipcRenderer.invoke("remote-endpoints:list", forceRefresh),
  listRemoteTargetStates: () => ipcRenderer.invoke("remote-endpoints:list-states"),
  recentSkillCalls: () => ipcRenderer.invoke("conversations:skill-calls"),
  listConversations: (input) => ipcRenderer.invoke("conversations:list", input),
  searchConversations: (input) => ipcRenderer.invoke("conversations:search", input),
  readConversation: (id, input) => ipcRenderer.invoke("conversations:read", id, input),
  refreshConversations: () => ipcRenderer.invoke("conversations:refresh"),
  conversationHistoryStatus: () => ipcRenderer.invoke("conversations:history-status"),
  configureConversationHistory: (config, clearRemoved) => ipcRenderer.invoke("conversations:configure-history", config, clearRemoved),
  openOriginalConversation: (id) =>
    ipcRenderer.invoke("conversations:open-original", id),
  previewConversationContinuation: (input) =>
    ipcRenderer.invoke("conversations:preview-continue", input),
  continueConversation: (previewId) =>
    ipcRenderer.invoke("conversations:continue", previewId),
  previewConversationMove: (input) =>
    ipcRenderer.invoke("conversations:preview-move", input),
  previewDeleteConversation: (id) => ipcRenderer.invoke("conversations:preview-delete", id),
  deleteConversation: (id) => ipcRenderer.invoke("conversations:delete", id),
  restoreDeletedConversation: (id) => ipcRenderer.invoke("conversations:restore-deleted", id),
  moveConversation: (previewId) =>
    ipcRenderer.invoke("conversations:move", previewId),
  listNativeMcpConnections: () =>
    ipcRenderer.invoke("targets:list-native-mcps"),
  listNativeInstructions: () =>
    ipcRenderer.invoke("targets:list-native-instructions"),
  listInstructionBlocks: () => ipcRenderer.invoke("instructions:list"),
  createInstructionBlock: (input) => ipcRenderer.invoke("instructions:create", input),
  updateInstructionBlock: (input) => ipcRenderer.invoke("instructions:update", input),
  removeInstructionBlock: (input) => ipcRenderer.invoke("instructions:remove", input),
  selectInstructionFile: () => ipcRenderer.invoke("dialog:select-instruction-file"),
  listSkillLibrary: () => ipcRenderer.invoke("skills:list-library"),
  listSkillGroups: () => ipcRenderer.invoke("skills:list-groups"),
  createSkillGroup: (input) => ipcRenderer.invoke("skills:create-group", input),
  updateSkillGroup: (input) => ipcRenderer.invoke("skills:update-group", input),
  removeSkillGroup: (id) => ipcRenderer.invoke("skills:remove-group", id),
  listSkillFiles: (id) => ipcRenderer.invoke("skills:list-files", id),
  readSkillFile: (input) => ipcRenderer.invoke("skills:read-file", input),
  scanSkillInventory: () => ipcRenderer.invoke("skills:scan-inventory"),
  listSkillCleanupBackups: () => ipcRenderer.invoke("skills:list-cleanup-backups"),
  setUnmanagedSkillLocations: (input) =>
    ipcRenderer.invoke("skills:set-unmanaged-locations", input),
  setSkillCollectionDecision: (input) =>
    ipcRenderer.invoke("skills:set-collection-decision", input),
  scanUnmanagedSkills: () => ipcRenderer.invoke("skills:scan-unmanaged"),
  scanLocalSkillSource: (rootPath) => ipcRenderer.invoke("skills:scan-local-source", rootPath),
  previewSkillImport: (input, includeReview) => ipcRenderer.invoke("skills:preview-import", input, includeReview),
  previewSkillMerge: (id) => ipcRenderer.invoke("skills:preview-merge", id),
  mergeLibrarySkills: (input) => ipcRenderer.invoke("skills:merge-library", input),
  importSkillToLibrary: (input) => ipcRenderer.invoke("skills:import-library", input),
  importGitHubSkillToLibrary: (input) => ipcRenderer.invoke("skills:import-github", input),
  scanGitHubSkills: (url) => ipcRenderer.invoke("skills:scan-github", url),
  importGitHubSkills: (inputs) => ipcRenderer.invoke("skills:import-github-batch", inputs),
  scanRepositorySkills: (input) => ipcRenderer.invoke("skills:scan-repository", input),
  importRepositorySkillToLibrary: (input) =>
    ipcRenderer.invoke("skills:import-repository", input),
  importRepositorySkills: (inputs) =>
    ipcRenderer.invoke("skills:import-repository-batch", inputs),
  listSkillSourceGroups: () => ipcRenderer.invoke("skills:list-source-groups"),
  checkSkillSourceGroup: (sourceId) =>
    ipcRenderer.invoke("skills:check-source-group", sourceId),
  checkMonitoredSkillSourceGroups: () => ipcRenderer.invoke("skills:check-monitored-source-groups"),
  setSkillSourceName: (input) => ipcRenderer.invoke("skills:set-source-name", input),
  setSkillSourceMonitored: (input) =>
    ipcRenderer.invoke("skills:set-source-monitored", input),
  setSkillSourceCandidateIgnored: (input) =>
    ipcRenderer.invoke("skills:set-source-candidate-ignored", input),
  previewSkillSourceMerge: (input) => ipcRenderer.invoke("skills:preview-source-merge", input),
  mergeSkillSources: (previewId) => ipcRenderer.invoke("skills:merge-sources", previewId),
  cancelRepositoryOperations: () => ipcRenderer.invoke("skills:cancel-repository"),
  previewRemoveLibrarySkill: (id) => ipcRenderer.invoke("skills:preview-remove-library", id),
  removeSkillFromLibrary: (id, previewId) => ipcRenderer.invoke("skills:remove-library", id, previewId),
  manageTargetSkill: (input) => ipcRenderer.invoke("skills:manage-target", input),
  consolidateSkillGroup: (input) => ipcRenderer.invoke("skills:consolidate-group", input),
  setSharedSkillRetention: (input) => ipcRenderer.invoke("skills:set-shared-retention", input),
  readSharedSkillAreaState: () => ipcRenderer.invoke("skills:read-shared-area"),
  setSharedSkillAreaMode: (mode) => ipcRenderer.invoke("skills:set-shared-area-mode", mode),
  retireSharedSkill: (input) => ipcRenderer.invoke("skills:retire-shared", input),
  retireSkillCollection: (input) => ipcRenderer.invoke("skills:retire-collection", input),
  rollbackSkillCleanup: (backupId) => ipcRenderer.invoke("skills:rollback-cleanup", backupId),
  checkSkillLibraryUpdates: (ids) => ipcRenderer.invoke("skills:check-updates", ids),
  setSkillUpdateSettings: (input) => ipcRenderer.invoke("skills:set-update-settings", input),
  setSkillAvailability: (input) => ipcRenderer.invoke("skills:set-availability", input),
  setSkillIcon: (input) => ipcRenderer.invoke("skills:set-icon", input),
  setSkillTags: (input) => ipcRenderer.invoke("skills:set-tags", input),
  previewLibrarySkillUpdate: (id) => ipcRenderer.invoke("skills:preview-update", id),
  previewLibrarySkillUpdates: (ids) => ipcRenderer.invoke("skills:preview-updates", ids),
  readLibrarySkillUpdateImpact: (previewId) => ipcRenderer.invoke("skills:read-update-impact", previewId),
  readLibrarySkillUpdateChange: (input) =>
    ipcRenderer.invoke("skills:read-update-change", input),
  updateLibrarySkill: (input) => ipcRenderer.invoke("skills:update-library", input),
  readSettings: () => ipcRenderer.invoke("settings:read"),
  updateSettings: (input) => ipcRenderer.invoke("settings:update", input),
  readUiState: () => ipcRenderer.invoke("ui-state:read"),
  updateUiState: (input) => ipcRenderer.invoke("ui-state:update", input),
  readWorkspaceSyncStatus: () => ipcRenderer.invoke("workspace-sync:status"),
  connectWorkspaceSync: (input) => ipcRenderer.invoke("workspace-sync:connect", input),
  checkWorkspaceSync: () => ipcRenderer.invoke("workspace-sync:check"),
  reviewWorkspaceSync: () => ipcRenderer.invoke("workspace-sync:review"),
  updateWorkspaceFromSync: (input) => ipcRenderer.invoke("workspace-sync:update", input),
  publishWorkspaceSync: () => ipcRenderer.invoke("workspace-sync:publish"),
  recoverWorkspaceSync: () => ipcRenderer.invoke("workspace-sync:recover"),
  disconnectWorkspaceSync: () => ipcRenderer.invoke("workspace-sync:disconnect"),
  readGitHubAuthStatus: () => ipcRenderer.invoke("github:status"),
  startGitHubDeviceLogin: () => ipcRenderer.invoke("github:start-device-login"),
  pollGitHubDeviceLogin: (id) => ipcRenderer.invoke("github:poll-device-login", id),
  signOutGitHub: () => ipcRenderer.invoke("github:sign-out"),
  openGitHubDevicePage: (url) => ipcRenderer.invoke("github:open-device-page", url),
  openExternalUrl: (url) => ipcRenderer.invoke("external:open-url", url),
  listProfiles: () => ipcRenderer.invoke("profiles:list"),
  readProfile: (id) => ipcRenderer.invoke("profiles:read", id),
  saveProfile: (input) => ipcRenderer.invoke("profiles:save", input),
  listProfileRecovery: (profileId) => ipcRenderer.invoke("profiles:recovery:list", profileId),
  previewProfileRecovery: (id, recoveryId) => ipcRenderer.invoke("profiles:recovery:preview", id, recoveryId),
  restoreProfileRecovery: (profileId, recoveryId, token) =>
    ipcRenderer.invoke("profiles:recovery:restore", profileId, recoveryId, token),
  restoreAppliedProfile: (profileId, targetId, expectedContentHash) =>
    ipcRenderer.invoke(
      "profiles:restore-applied",
      profileId,
      targetId,
      expectedContentHash
    ),
  updateProfileSkills: (input) => ipcRenderer.invoke("profiles:update-skills", input),
  forkProfileSkills: (input) => ipcRenderer.invoke("profiles:fork-skills", input),
  updateProfileMetadata: (input) => ipcRenderer.invoke("profiles:update-metadata", input),
  createProfile: (input) => ipcRenderer.invoke("profiles:create", input),
  previewCreateProfileFromTarget: (targetId, scope) =>
    ipcRenderer.invoke("profiles:preview-create-from-target", targetId, scope),
  createProfileFromTarget: (input) =>
    ipcRenderer.invoke("profiles:create-from-target", input),
  duplicateProfile: (id) => ipcRenderer.invoke("profiles:duplicate", id),
  deleteProfile: (id) => ipcRenderer.invoke("profiles:delete", id),
  previewApply: (profileId, targetId) =>
    ipcRenderer.invoke("activation:preview", profileId, targetId),
  applyProfile: (profileId, previewId) =>
    ipcRenderer.invoke("activation:apply", profileId, previewId),
  previewProfileComparison: (input) => ipcRenderer.invoke("profile-comparisons:preview", input),
  startProfileComparison: (input) => ipcRenderer.invoke("profile-comparisons:start", input),
  readProfileComparison: (input) => ipcRenderer.invoke("profile-comparisons:read", input),
  cancelProfileComparison: (runId) => ipcRenderer.invoke("profile-comparisons:cancel", runId),
  listBackups: () => ipcRenderer.invoke("backups:list"),
  listManagedBackups: () => ipcRenderer.invoke("backups:list-managed"),
  previewManagedBackup: (input) => ipcRenderer.invoke("backups:preview-managed", input),
  deleteManagedBackup: (input) => ipcRenderer.invoke("backups:delete-managed", input),
  cleanupManagedBackups: (scope) => ipcRenderer.invoke("backups:cleanup-managed", scope),
  previewRollback: (backupId) => ipcRenderer.invoke("rollback:preview", backupId),
  rollback: (backupId) => ipcRenderer.invoke("rollback:apply", backupId),
  previewStopManaging: (targetId, mode) =>
    ipcRenderer.invoke("targets:preview-stop-managing", targetId, mode),
  stopManaging: (previewId) => ipcRenderer.invoke("targets:stop-managing", previewId),
  createDataBackup: () => ipcRenderer.invoke("data:create-backup"),
  readDataRoot: () => ipcRenderer.invoke("data:root"),
  openDataFolder: () => ipcRenderer.invoke("data:open-folder"),
  selectDataRestore: () => ipcRenderer.invoke("data:select-restore"),
  restoreDataBackup: (path) => ipcRenderer.invoke("data:restore", path),
  adoptTargetChanges: (profileId, targetId) =>
    ipcRenderer.invoke("targets:adopt-changes", profileId, targetId)
};

contextBridge.exposeInMainWorld("agentEnv", api);
