import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  safeStorage,
  screen,
  shell
} from "electron";
import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  stat
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createActivationService } from "./activationService";
import {
  legacyElectronAppDataRoot,
  migrateLegacyAppDataRoot,
  resolveAppDataRoot
} from "./appDataRoot";
import { createBackupStore } from "./backupStore";
import { createBackupMaintenanceService } from "./backupMaintenanceService";
import {
  createFileGitHubTokenStore,
  createGitHubAuthService,
  isSecureTokenStorageAvailable
} from "./githubAuthService";
import { registerIpcHandlers } from "./ipc";
import { createPaths } from "./paths";
import { createProfileStore } from "./profileStore";
import { createProjectStore } from "./projects/projectStore";
import { createProjectEnvironmentService } from "./projects/projectEnvironmentService";
import { createProjectLaunchService } from "./projects/projectLaunchService";
import { createProjectMutationService } from "./projects/projectMutationService";
import { createProjectRecoveryStore } from "./projects/projectRecoveryStore";
import { createProjectGitService } from "./projects/projectGitService";
import { createWorktreeService } from "./worktrees/worktreeService";
import { createSettingsStore } from "./settingsStore";
import { createSkillLibraryStore } from "./skillLibraryStore";
import { createInstructionLibraryStore } from "./instructionLibraryStore";
import { createSkillGroupStore } from "./skillGroupStore";
import { createSkillMutationRecoveryGate } from "./skillMutationRecoveryGate";
import { createTargetDiscoveryService } from "./targetDiscovery";
import { createTargetCaptureService } from "./targetCaptureService";
import {
  createConversationService,
  type ConversationService
} from "./conversations/conversationService";
import { createConversationLauncher } from "./conversations/conversationLauncher";
import { createTargetRegistry } from "./targets/registry";
import { createFilesystemSkillDriver } from "./targets/shared/skillRuntime";
import { createTargetScope } from "./targets/targetScope";
import { findExecutable } from "./executableDiscovery";
import { createGitCliSkillSource } from "./skillSources/gitCliSource";
import { createGitCommandRunner, type GitCommandRunner } from "./skillSources/gitCommandRunner";
import { createGitRepositoryCache } from "./skillSources/gitRepositoryCache";
import type { GitCliSkillSource } from "./skillSources/contract";
import {
  preloadScriptName,
  windowBackgroundColor,
  windowChromeOptionsFor
} from "./windowConfig";
import {
  isMissingFileError,
  recoverAtomicReplacement,
  recoverPendingReplacementsInDirectory
} from "./fileUtils";
import { createMutationCoordinator } from "./mutationCoordinator";
import { createEvaluationProcessRunner } from "./evaluations/evaluationProcessRunner";
import { createEvaluationResultStore } from "./evaluations/evaluationResultStore";
import { createEvaluationService } from "./evaluations/evaluationService";
import { ensureAppDataFormat } from "./appDataFormat";
import { migrateAppDataToV2 } from "./appDataMigration";
import { migrateSkillContentHashes } from "./skillContentHashMigration";
import { createPortableWorkspaceCodec } from "./workspaceSync/portableWorkspaceCodec";
import { createWorkspaceSyncStateStore } from "./workspaceSync/syncStateStore";
import { createWorkspaceSyncTransaction } from "./workspaceSync/workspaceSyncTransaction";
import { createGitSyncTransport, type GitSyncTransport } from "./workspaceSync/gitSyncTransport";
import { createWorkspaceSyncService } from "./workspaceSync/workspaceSyncService";
import type { StartupStatus } from "../shared/types";
import type { AppUpdateStatus } from "../shared/appUpdates";
import { classifyStartupFailure, createStartupDiagnostics } from "./startupDiagnostics";
import { readAdvisory } from "./advisoryRead";
import {
  createRuntimeDiagnostics,
  type RuntimeDiagnosticReportContext,
  type RuntimeDiagnostics
} from "./runtimeDiagnostics";
import { targetPathInputFor } from "./targets/pathInput";
import {
  createApplicationMenuTemplate,
  requestSettingsForWindow,
  resolveApplicationMenuLocale,
  type ApplicationMenuLocale,
  updateApplicationMenuForAppUpdate
} from "./applicationMenu";
import {
  constrainWindowState,
  readWindowState,
  writeWindowStateWhenReady,
  type PersistedWindowState
} from "./windowStateStore";
import { createReleaseClient } from "./appUpdates/releaseClient";
import {
  applicationDirectoryForExecutable,
  applicationPathForExecutable,
  createHomebrewAdapter
} from "./appUpdates/homebrewAdapter";
import {
  confirmDirectUpdateStartup,
  createDirectUpdateAdapter
} from "./appUpdates/directUpdateAdapter";
import {
  createAppUpdateService,
  type AppUpdateService
} from "./appUpdates/updateService";
import {
  consumeHomebrewUpdateStartup,
  inspectHomebrewUpdateStartup,
  waitForHomebrewUpdateStartup
} from "./appUpdates/homebrewUpdateHelper";
import { createTelemetryService } from "./telemetry/telemetryService";
import { createUiStateStore } from "./uiStateStore";
import { createRemoteActivationService } from "./remoteDevices/remoteActivationService";
import { createRemoteDeviceStore } from "./remoteDevices/remoteDeviceStore";
import { createSystemSshTransport } from "./remoteDevices/systemSshTransport";

const createGitHubFixtureFetch = (fixtureRoot: string) => {
  const fixtureTrees = new Map<string, string>();
  const fileResponse = (content: string, init?: ResponseInit) =>
    new Response(content, {
      status: init?.status ?? 200,
      statusText: init?.statusText ?? "OK",
      headers: init?.headers
    });

  const shaFor = async (path: string) =>
    createHash("sha1").update(await readFile(path)).digest("hex");

  return async (url: string, _init?: RequestInit) => {
    const parsed = new URL(url);
    if (parsed.protocol === "agentenv-fixture:") {
      const fixturePath = decodeURIComponent(parsed.pathname.slice(1));
      return fileResponse(await readFile(fixturePath, "utf8"));
    }

    if (parsed.hostname === "raw.githubusercontent.com") {
      const [owner, repo, encodedRef, ...pathParts] = parsed.pathname.split("/").filter(Boolean);
      if (!owner || !repo || !encodedRef) {
        return fileResponse("Not found", { status: 404, statusText: "Not Found" });
      }
      const filePath = join(
        fixtureRoot,
        owner,
        repo,
        decodeURIComponent(encodedRef),
        ...pathParts.map(decodeURIComponent)
      );
      try {
        return fileResponse(await readFile(filePath, "utf8"));
      } catch {
        return fileResponse("Not found", { status: 404, statusText: "Not Found" });
      }
    }

    if (parsed.hostname !== "api.github.com") {
      return fetch(url);
    }

    const parts = parsed.pathname.split("/").filter(Boolean);
    const [repos, owner, repo, resource, ...pathParts] = parts;
    if (repos !== "repos" || !owner || !repo) {
      return fileResponse("Not found", { status: 404, statusText: "Not Found" });
    }

    if (!resource) {
      return fileResponse(JSON.stringify({ default_branch: "main" }), {
        headers: { "content-type": "application/json" }
      });
    }

    if (resource === "commits") {
      const queryRef = parsed.searchParams.get("sha");
      if (queryRef && pathParts.length === 0) {
        const contentRoot = join(fixtureRoot, owner, repo, queryRef);
        try {
          await stat(contentRoot);
        } catch {
          return fileResponse("Not found", { status: 404, statusText: "Not Found" });
        }
        return fileResponse(JSON.stringify([
          { commit: { committer: { date: "2026-07-18T08:30:00Z" } } }
        ]), {
          headers: { "content-type": "application/json" }
        });
      }
      const ref = decodeURIComponent(pathParts.join("/"));
      if (ref !== "main") {
        return fileResponse("Not found", { status: 404, statusText: "Not Found" });
      }
      const contentRoot = join(fixtureRoot, owner, repo, ref);
      try {
        await stat(contentRoot);
      } catch {
        return fileResponse("Not found", { status: 404, statusText: "Not Found" });
      }
      const treeSha = createHash("sha1").update(`${owner}/${repo}/${ref}`).digest("hex");
      fixtureTrees.set(treeSha, contentRoot);
      return fileResponse(JSON.stringify({ commit: { tree: { sha: treeSha } } }), {
        headers: { "content-type": "application/json" }
      });
    }

    if (resource === "git" && pathParts[0] === "trees" && pathParts[1]) {
      const contentRoot = fixtureTrees.get(pathParts[1]);
      if (!contentRoot) {
        return fileResponse("Not found", { status: 404, statusText: "Not Found" });
      }
      const tree: Array<{ path: string; type: "blob" | "tree"; sha: string }> = [];
      const walk = async (directory: string, prefix = "") => {
        const entries = await readdir(directory, { withFileTypes: true });
        for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
          const child = join(directory, entry.name);
          const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            tree.push({
              path: relativePath,
              type: "tree",
              sha: createHash("sha1").update(`${relativePath}/`).digest("hex")
            });
            await walk(child, relativePath);
          } else if (entry.isFile()) {
            tree.push({ path: relativePath, type: "blob", sha: await shaFor(child) });
          }
        }
      };
      await walk(contentRoot);
      return fileResponse(JSON.stringify({ truncated: false, tree }), {
        headers: { "content-type": "application/json" }
      });
    }

    if (resource !== "contents") {
      return fileResponse("Not found", { status: 404, statusText: "Not Found" });
    }

    const ref = parsed.searchParams.get("ref") ?? "main";
    const contentRoot = join(fixtureRoot, owner, repo, ref);
    const contentPath = join(contentRoot, ...pathParts.map(decodeURIComponent));
    let entries;
    try {
      entries = await readdir(contentPath, { withFileTypes: true });
    } catch {
      return fileResponse("Not found", { status: 404, statusText: "Not Found" });
    }
    const body = await Promise.all(
      entries.map(async (entry) => {
        const child = join(contentPath, entry.name);
        const relativePath = pathParts.concat(entry.name).join("/");
        return {
          type: entry.isDirectory() ? "dir" : "file",
          name: entry.name,
          path: relativePath,
          sha: entry.isDirectory()
            ? createHash("sha1").update(`${relativePath}/`).digest("hex")
            : await shaFor(child),
          download_url: entry.isDirectory()
            ? null
            : `agentenv-fixture:///${encodeURIComponent(child)}`
        };
      })
    );
    return fileResponse(JSON.stringify(body), {
      headers: { "content-type": "application/json" }
    });
  };
};

const approvedWindowCloses = new WeakSet<BrowserWindow>();
const guardedWindowCloses = new WeakSet<BrowserWindow>();
let appQuitRequested = false;
let servicesInitialized = false;
let disposeServices: (() => void) | undefined;
let startupStatus: StartupStatus = { state: "initializing" };
let startupAttempt: Promise<void> | undefined;
let startupDataRoot: string | undefined;
let startupDiagnostics: ReturnType<typeof createStartupDiagnostics> | undefined;
let runtimeDiagnostics: RuntimeDiagnostics | undefined;
let runtimeDiagnosticContextProvider:
  | (() => Promise<RuntimeDiagnosticReportContext>)
  | undefined;
let lastWindowState: PersistedWindowState | undefined;
let windowStateSaveTimer: ReturnType<typeof setTimeout> | undefined;
let activeAppUpdateService: AppUpdateService | undefined;
let installActiveAppUpdate: (() => Promise<AppUpdateStatus | undefined>) | undefined;
let appUpdateStartupFailure: string | undefined;
let updateQuitInProgress = false;
let activeApplicationMenuLocale: ApplicationMenuLocale = "en";

const resolveOperatingSystemCacheRoot = () => {
  const homeDir = process.env.AGENTENV_HOME ?? app.getPath("home");
  return process.platform === "darwin"
    ? join(homeDir, "Library", "Caches")
    : process.platform === "win32"
      ? process.env.LOCALAPPDATA ?? app.getPath("sessionData")
      : process.env.XDG_CACHE_HOME ?? join(homeDir, ".cache");
};

const resolveAppUpdateCacheDirectory = () => join(
  process.env.AGENTENV_CACHE_ROOT ?? join(resolveOperatingSystemCacheRoot(), "agentenv-manager"),
  "app-updates"
);

const currentRuntimeVersion = () =>
  process.env.AGENTENV_AUTOMATION === "1" && process.env.AGENTENV_AUTOMATION_APP_VERSION
    ? process.env.AGENTENV_AUTOMATION_APP_VERSION
    : __AGENTENV_APP_VERSION__;

const showAppUpdateMessage = async (options: Electron.MessageBoxOptions) => {
  const window = BrowserWindow.getFocusedWindow();
  if (window) {
    await dialog.showMessageBox(window, options);
  } else {
    await dialog.showMessageBox(options);
  }
};

const showAppUpdateFailure = async (message: string) => {
  await showAppUpdateMessage({
    type: "error",
    title: "AgentEnv Manager Update",
    message: "The update could not be completed",
    detail: message,
    buttons: ["OK"],
    defaultId: 0
  });
};

const runAppUpdateFromMenu = async () => {
  await initializeServices();
  const service = activeAppUpdateService;
  if (!service) return;
  let status = await service.readStatus();
  if (["checking", "downloading", "installing"].includes(status.phase)) return;
  if (status.phase === "available") {
    if (!status.automaticInstallSupported && status.release) {
      await shell.openExternal(status.release.releaseUrl);
      return;
    }
    status = await service.download();
    if (status.phase === "failed") await showAppUpdateFailure(status.message ?? "Update failed");
    return;
  }
  if (status.phase === "ready") {
    const result = await installActiveAppUpdate?.();
    if (result?.phase === "failed") {
      await showAppUpdateFailure(result.message ?? "Update failed");
    }
    return;
  }
  status = await service.check({ manual: true });
  if (status.phase === "up-to-date") {
    await showAppUpdateMessage({
      type: "info",
      title: "AgentEnv Manager Update",
      message: "AgentEnv Manager is up to date",
      detail: `Current version: ${status.currentVersion}`,
      buttons: ["OK"],
      defaultId: 0
    });
  } else if (status.phase === "failed") {
    await showAppUpdateFailure(status.message ?? "Update check failed");
  }
};

const rebuildApplicationMenu = (locale: ApplicationMenuLocale) => {
  activeApplicationMenuLocale = locale;
  Menu.setApplicationMenu(Menu.buildFromTemplate(createApplicationMenuTemplate({
    isDevelopment: Boolean(process.env.ELECTRON_RENDERER_URL),
    locale,
    platform: process.platform,
    openSettings: () => requestSettingsForWindow(
      BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    ),
    requestAppUpdate: () => {
      void runAppUpdateFromMenu().catch((error) =>
        showAppUpdateFailure(error instanceof Error ? error.message : String(error))
      );
    },
    exportDiagnostics: () => {
      void exportRuntimeDiagnostics().catch((error) =>
        runtimeDiagnostics?.record("diagnostics:export", "failed", {
          outcome: "failed",
          error
        })
      );
    }
  })));
};

process.on("uncaughtExceptionMonitor", (error) => {
  void runtimeDiagnostics?.record("main:uncaught-exception", "failed", {
    outcome: "failed",
    error
  });
});
process.on("unhandledRejection", (reason) => {
  void runtimeDiagnostics?.record("main:unhandled-rejection", "failed", {
    outcome: "failed",
    error: reason
  });
});

const broadcastStartupStatus = () => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.webContents.isDestroyed()) {
      window.webContents.send("startup:status-changed", startupStatus);
    }
  }
};

async function collectDiagnosticReportContext(): Promise<RuntimeDiagnosticReportContext> {
  const startupLogPath = startupDiagnostics?.logPath;
  const [context, startupLog] = await Promise.all([
    runtimeDiagnosticContextProvider && readAdvisory(runtimeDiagnosticContextProvider, 500),
    startupLogPath ? readAdvisory(() => readFile(startupLogPath, "utf8"), 500) : undefined
  ]);
  return {
    ...(context?.available ? context.value : context ? { workspace: { diagnosticContextError: "Additional environment details were unavailable" } } : {}),
    startup: startupLog?.available
      ? { recentLog: startupLog.value.split("\n").filter(Boolean).slice(-100) }
      : undefined
  };
}

async function exportRuntimeDiagnostics(reference?: string) {
  if (!runtimeDiagnostics) return undefined;
  const result = await dialog.showSaveDialog({
    title: "Export AgentEnv diagnostics",
    defaultPath: `AgentEnv-Diagnostics-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
    filters: [{ name: "JSON", extensions: ["json"] }]
  });
  if (result.canceled || !result.filePath) return undefined;
  await runtimeDiagnostics.exportReport(result.filePath, {
    reference,
    context: await collectDiagnosticReportContext()
  });
  await runtimeDiagnostics.record("diagnostics:export", "completed", {
    outcome: "completed",
    context: { selectedIssue: reference ?? "latest" }
  });
  return result.filePath;
}

ipcMain.handle("startup:status", () => startupStatus);
ipcMain.handle("startup:open-data-folder", async () => {
  if (!startupDataRoot) return;
  const error = await shell.openPath(startupDataRoot);
  if (error) throw new Error(error);
});
ipcMain.handle("startup:export-diagnostics", async () => {
  await startupDiagnostics?.record("diagnostics-exported");
  return exportRuntimeDiagnostics();
});
ipcMain.handle("diagnostics:read-issue", (_event, reference: unknown) =>
  typeof reference === "string"
    ? runtimeDiagnostics?.readIssue(reference)
    : undefined
);
ipcMain.handle("diagnostics:read-latest-issue", () =>
  runtimeDiagnostics?.readLatestIssue()
);
ipcMain.handle("diagnostics:export", (_event, reference: unknown) =>
  exportRuntimeDiagnostics(typeof reference === "string" ? reference : undefined)
);
ipcMain.handle("diagnostics:open-folder", async () => {
  if (!runtimeDiagnostics) return;
  const error = await shell.openPath(runtimeDiagnostics.directory);
  if (error) throw new Error(error);
});
ipcMain.on("diagnostics:renderer-error", (_event, input: unknown) => {
  if (!input || typeof input !== "object") return;
  const value = input as Record<string, unknown>;
  void runtimeDiagnostics?.record("renderer:unhandled", "failed", {
    outcome: "failed",
    context: {
      kind: value.kind === "unhandled-rejection" || value.kind === "react-render-error"
        ? value.kind
        : "error"
    },
    error: {
      name: typeof value.name === "string" ? value.name : "Error",
      message: typeof value.message === "string" ? value.message : "Unknown renderer error",
      stack: typeof value.stack === "string" ? value.stack : undefined
    }
  });
});
ipcMain.on("startup:quit", () => app.quit());

ipcMain.on("window:set-close-guard", (event, enabled: unknown) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    return;
  }
  if (enabled === true) {
    guardedWindowCloses.add(win);
  } else {
    guardedWindowCloses.delete(win);
  }
});

ipcMain.on("window:confirm-close", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    return;
  }
  approvedWindowCloses.add(win);
  if (appQuitRequested) {
    app.quit();
  } else {
    win.close();
  }
});

ipcMain.on("window:cancel-close", () => {
  appQuitRequested = false;
});

ipcMain.handle("window:chrome-state", (event) => ({
  fullScreen: BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false
}));

const windowStatePath = () =>
  startupDataRoot ? join(startupDataRoot, "window-state.json") : undefined;

const captureWindowState = (win: BrowserWindow): PersistedWindowState => ({
  ...win.getNormalBounds(),
  maximized: win.isMaximized()
});

const saveWindowState = (win: BrowserWindow) => {
  const path = windowStatePath();
  if (!path || win.isDestroyed()) return;
  lastWindowState = captureWindowState(win);
  try {
    writeWindowStateWhenReady(path, lastWindowState, servicesInitialized);
  } catch (error) {
    console.warn(
      `[AgentEnv] Window state could not be saved: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};

const scheduleWindowStateSave = (win: BrowserWindow) => {
  if (windowStateSaveTimer) clearTimeout(windowStateSaveTimer);
  windowStateSaveTimer = setTimeout(() => {
    windowStateSaveTimer = undefined;
    saveWindowState(win);
  }, 250);
};

const createWindow = () => {
  const restoredState = lastWindowState
    ? constrainWindowState(
        lastWindowState,
        screen.getDisplayMatching(lastWindowState).workArea
      )
    : undefined;
  const win = new BrowserWindow({
    width: restoredState?.width ?? 1180,
    height: restoredState?.height ?? 760,
    ...(restoredState
      ? { x: restoredState.x, y: restoredState.y }
      : {}),
    minWidth: 920,
    minHeight: 620,
    ...windowChromeOptionsFor(process.platform),
    backgroundColor: windowBackgroundColor,
    title: "AgentEnv Manager",
    webPreferences: {
      preload: join(__dirname, "../preload", preloadScriptName),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.on("close", (event) => {
    saveWindowState(win);
    if (
      approvedWindowCloses.has(win) ||
      (process.env.AGENTENV_AUTOMATION === "1" &&
        process.env.AGENTENV_TEST_CLOSE_GUARD !== "1") ||
      !guardedWindowCloses.has(win) ||
      win.webContents.isDestroyed() ||
      win.webContents.isCrashed()
    ) {
      return;
    }
    event.preventDefault();
    win.webContents.send("window:close-requested");
  });
  win.on("move", () => scheduleWindowStateSave(win));
  win.on("resize", () => scheduleWindowStateSave(win));
  win.on("maximize", () => scheduleWindowStateSave(win));
  win.on("unmaximize", () => scheduleWindowStateSave(win));
  const publishWindowChromeState = () => {
    if (!win.webContents.isDestroyed()) {
      win.webContents.send("window:chrome-state-changed", {
        fullScreen: win.isFullScreen()
      });
    }
  };
  win.on("enter-full-screen", publishWindowChromeState);
  win.on("leave-full-screen", publishWindowChromeState);

  win.webContents.on("did-start-loading", () => {
    guardedWindowCloses.delete(win);
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    guardedWindowCloses.delete(win);
    const context = {
      reason: details.reason,
      exitCode: details.exitCode
    };
    void startupDiagnostics?.record("renderer-process-gone", context);
    void runtimeDiagnostics?.record("renderer:process-gone", "failed", {
      outcome: "failed",
      context,
      error: new Error(
        `Renderer process exited (${details.reason}, exit code ${details.exitCode})`
      )
    });
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => {
    event.preventDefault();
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"));
  }
  if (restoredState?.maximized) win.maximize();
  return win;
};

const resolveStartupDataRoot = () => {
  const homeDir = process.env.AGENTENV_HOME ?? app.getPath("home");
  return resolveAppDataRoot({
    env: process.env,
    homeDir,
    platform: process.platform,
    userDataDir: app.getPath("userData")
  });
};

const replacementRootCandidates = async (path: string) => {
  const roots = new Set([path]);
  const linkedRoot = await lstat(path)
    .then(async (stats) =>
      stats.isSymbolicLink()
        ? resolve(dirname(path), await readlink(path))
        : undefined
    )
    .catch((error) => {
      if (isMissingFileError(error)) return undefined;
      throw error;
    });
  if (linkedRoot) roots.add(linkedRoot);
  const physicalRoot = await realpath(path).catch((error) => {
    if (isMissingFileError(error)) return linkedRoot;
    throw error;
  });
  if (physicalRoot) roots.add(physicalRoot);
  return [...roots];
};

const createServices = async (
  reportPhase: (phase: Extract<StartupStatus, { state: "initializing" }>["phase"]) => void
) => {
  const homeDir = process.env.AGENTENV_HOME ?? app.getPath("home");
  const operatingSystemCacheRoot = resolveOperatingSystemCacheRoot();
  const appDataRoot = startupDataRoot ?? resolveStartupDataRoot();
  const mutationCoordinator = createMutationCoordinator(appDataRoot);
  reportPhase("preparing-data");
  await mutationCoordinator.runExclusive("Initialize AgentEnv data", async () => {
    for (const root of await replacementRootCandidates(appDataRoot)) {
      await recoverAtomicReplacement(root);
      await recoverPendingReplacementsInDirectory(dirname(root));
    }
    if (!process.env.AGENTENV_DATA_ROOT) {
      await migrateLegacyAppDataRoot({
        legacyRoot: legacyElectronAppDataRoot(app.getPath("userData")),
        nextRoot: appDataRoot
      });
    }
    await mkdir(appDataRoot, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
      await chmod(appDataRoot, 0o700);
    }
  });
  const paths = createPaths({
    appDataRoot,
    repositoryCacheDir: join(
      process.env.AGENTENV_CACHE_ROOT ?? join(operatingSystemCacheRoot, "agentenv-manager"),
      "repositories"
    ),
    skillSourceObservationsDir: join(
      process.env.AGENTENV_CACHE_ROOT ?? join(operatingSystemCacheRoot, "agentenv-manager"),
      "skill-source-observations"
    ),
    evaluationCacheDir: join(
      process.env.AGENTENV_CACHE_ROOT ?? join(app.getPath("temp"), "agentenv-manager"),
      "evaluations"
    ),
    homeDir,
    fakeHomeRoot: process.env.AGENTENV_FAKE_HOME ?? join(appDataRoot, "fake-home")
  });
  const targetRegistry = createTargetRegistry();
  reportPhase("migrating-data");
  await mutationCoordinator.runExclusive("Migrate AgentEnv data", async () => {
    await migrateAppDataToV2(paths, targetRegistry);
    await ensureAppDataFormat(paths);
  });
  const settingsStore = createSettingsStore(paths, {
    supportedTargetIds: targetRegistry.list().map((target) => target.id),
    platform: process.platform
  });
  const settings = await mutationCoordinator.runExclusive("Initialize Settings", () =>
    settingsStore.readSettings()
  );
  const appLocale = app.getLocale().toLowerCase();
  const updateAutomationEnabled =
    process.env.AGENTENV_AUTOMATION === "1" &&
    process.env.AGENTENV_AUTOMATION_UPDATE_PACKAGED === "1";
  const updateFixturePath = updateAutomationEnabled
    ? process.env.AGENTENV_AUTOMATION_UPDATE_FIXTURE
    : undefined;
  const updateAssetPath = updateAutomationEnabled
    ? process.env.AGENTENV_AUTOMATION_UPDATE_ASSET
    : undefined;
  const currentAppVersion = updateAutomationEnabled &&
    process.env.AGENTENV_AUTOMATION_APP_VERSION
    ? process.env.AGENTENV_AUTOMATION_APP_VERSION
    : __AGENTENV_APP_VERSION__;
  const updateFetch: typeof globalThis.fetch | undefined = updateFixturePath
    ? async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (updateAssetPath && url.endsWith(".zip")) {
          return new Response(await readFile(updateAssetPath), {
            status: 200,
            headers: { "content-type": "application/zip" }
          });
        }
        return new Response(await readFile(updateFixturePath, "utf8"), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
    : undefined;
  const githubAuthService = createGitHubAuthService({
    tokenStore: createFileGitHubTokenStore(paths, {
      decryptString: (value) => safeStorage.decryptString(value),
      encryptString: (value) => safeStorage.encryptString(value),
      isEncryptionAvailable: () =>
        isSecureTokenStorageAvailable({
          encryptionAvailable: safeStorage.isEncryptionAvailable(),
          platform: process.platform,
          ...(process.platform === "linux"
            ? { backend: safeStorage.getSelectedStorageBackend() }
            : {})
        })
    })
  });
  const telemetryService = createTelemetryService({
    statePath: join(paths.appDataRoot, "telemetry-state.json"),
    host: __AGENTENV_POSTHOG_HOST__,
    projectToken: app.isPackaged
      ? __AGENTENV_POSTHOG_PROJECT_TOKEN__
      : process.env.AGENTENV_AUTOMATION === "1"
        ? process.env.AGENTENV_AUTOMATION_POSTHOG_PROJECT_TOKEN ?? ""
        : "",
    settingsStore,
    context: {
      appVersion: __AGENTENV_APP_VERSION__,
      platform: process.platform as "darwin" | "win32" | "linux",
      osVersion: process.getSystemVersion(),
      arch: process.arch,
      locale: appLocale.startsWith("zh")
        ? /(?:tw|hk|mo|hant)/.test(appLocale) ? "zh_TW" : "zh_CN"
        : "en",
      installChannel: app.isPackaged ? "direct" : "development"
    }
  });
  const currentApplicationPath = app.isPackaged
    ? applicationPathForExecutable(app.getPath("exe"))
    : process.env.AGENTENV_AUTOMATION_APP_PATH;
  const currentApplicationDirectory = currentApplicationPath
    ? dirname(currentApplicationPath)
    : process.env.AGENTENV_AUTOMATION_APP_DIR ?? (
        app.isPackaged ? applicationDirectoryForExecutable(app.getPath("exe")) : undefined
      );
  const appUpdateCacheDirectory = resolveAppUpdateCacheDirectory();
  const appUpdateService = createAppUpdateService({
    currentVersion: currentAppVersion,
    packaged: app.isPackaged || updateAutomationEnabled,
    platform: process.platform,
    arch: process.arch,
    releaseClient: createReleaseClient({
      authTokenProvider: () => githubAuthService.readAccessToken(),
      ...(updateFetch ? { fetch: updateFetch } : {})
    }),
    homebrew: createHomebrewAdapter({
      platform: process.platform,
      cacheDirectory: appUpdateCacheDirectory,
      ...(currentApplicationDirectory
        ? { applicationDirectory: currentApplicationDirectory }
        : {}),
      ...(updateAutomationEnabled && process.env.AGENTENV_AUTOMATION_BREW_PATH
        ? { executableCandidates: [process.env.AGENTENV_AUTOMATION_BREW_PATH] }
        : {})
    }),
    direct: createDirectUpdateAdapter({
      platform: process.platform,
      cacheDirectory: appUpdateCacheDirectory,
      ...(currentApplicationPath ? { applicationPath: currentApplicationPath } : {}),
      ...(updateFetch ? { fetch: updateFetch } : {})
    }),
    settingsStore,
    ...(appUpdateStartupFailure ? { startupFailure: appUpdateStartupFailure } : {}),
    onStatusChanged: (status) => {
      telemetryService.setInstallChannel(status.installChannel);
      updateApplicationMenuForAppUpdate(
        Menu.getApplicationMenu(),
        status,
        activeApplicationMenuLocale
      );
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.webContents.isDestroyed()) {
          window.webContents.send("app-updates:status-changed", status);
        }
      }
    },
    onInstalled: (restart, channel) => {
      if (!restart) return;
      updateQuitInProgress = true;
      setTimeout(() => {
        if (channel === "homebrew") app.relaunch();
        app.quit();
      }, 150).unref();
    }
  });
  reportPhase("upgrading-skills");
  await mutationCoordinator.runExclusive("Upgrade Skill content hashes", () =>
    migrateSkillContentHashes(paths, {
      onWarning: (message) => startupDiagnostics?.record("skill-content-hash-upgrade-warning", message)
    })
  );
  let gitRunner: GitCommandRunner | undefined;
  let repositorySourcePromise: Promise<GitCliSkillSource> | undefined;
  let repositoryServicesDisposed = false;
  const loadRepositorySource = () => {
    if (repositoryServicesDisposed) {
      return Promise.reject(new Error("Repository service is shutting down"));
    }
    repositorySourcePromise ??= findExecutable("git", {
      environment: process.env,
      homeDir: paths.homeDir,
      platform: process.platform
    }).then(
      (executablePath) => {
        if (repositoryServicesDisposed) {
          throw new Error("Repository service is shutting down");
        }
        if (!executablePath) {
          throw new Error(
            "System Git is unavailable. Install Git, then retry."
          );
        }
        gitRunner = createGitCommandRunner({
          argsPrefix: ["-c", "core.autocrlf=false", "-c", "core.filemode=false"],
          executablePath,
          platform: process.platform
        });
        const cache = createGitRepositoryCache({
          cacheRoot: paths.repositoryCacheDir,
          runner: gitRunner
        });
        return createGitCliSkillSource({ cache, runner: gitRunner });
      }
    );
    return repositorySourcePromise;
  };
  const repositorySource: GitCliSkillSource = {
    resolve: async (input, signal, options) =>
      (await loadRepositorySource()).resolve(input, signal, options),
    scan: async (input, signal, options) =>
      (await loadRepositorySource()).scan(input, signal, options),
    materialize: async (input, destination, signal, options) =>
      (await loadRepositorySource()).materialize(input, destination, signal, options)
  };
  const replacementRoots = new Set([
    paths.profilesDir,
    paths.skillsLibraryDir,
    paths.instructionsLibraryDir
  ]);
  for (const adapter of targetRegistry.listAdapters()) {
    const targetPaths = adapter.createTargetPaths(
      targetPathInputFor(paths, settings, adapter.descriptor.id)
    );
    if (targetPaths.skillsDir) replacementRoots.add(targetPaths.skillsDir);
    if (targetPaths.agentsDir) replacementRoots.add(targetPaths.agentsDir);
    for (const scanDir of targetPaths.skillScanDirs ?? []) replacementRoots.add(scanDir);
    for (const location of targetPaths.skillLocations ?? []) replacementRoots.add(location.path);
  }
  reportPhase("recovering-writes");
  await mutationCoordinator.runExclusive("Recover interrupted writes", async () => {
    for (const root of replacementRoots) {
      await recoverAtomicReplacement(root);
      await recoverPendingReplacementsInDirectory(root);
    }
  });
  const targetScope = createTargetScope(targetRegistry, settingsStore);
  const instructionLibraryStore = createInstructionLibraryStore(paths);
  const profileStore = createProfileStore({
    appDataRoot: paths.appDataRoot,
    fakeHomeRoot: paths.fakeHomeRoot
  }, targetRegistry, instructionLibraryStore);
  reportPhase("upgrading-profile-instructions");
  const instructionMigration = await mutationCoordinator.runExclusive("Move Profile Instructions into Library", () =>
    profileStore.migrateInlineInstructions()
  );
  for (const skipped of instructionMigration.skipped) {
    console.warn(
      `[AgentEnv] Profile ${skipped.profileId} Instructions were left unchanged: ${skipped.error}`
    );
  }
  const remoteDeviceStore = createRemoteDeviceStore(paths);
  const sshTransport = createSystemSshTransport({ homeDir: paths.homeDir });

  const projectStore = createProjectStore({
    appDataRoot: paths.appDataRoot,
    projectsPath: paths.projectsPath,
    deviceStore: remoteDeviceStore,
    sshTransport
  });
  const uiStateStore = createUiStateStore(paths);
  let projectGitRunner: GitCommandRunner | undefined;
  const projectGitService = createProjectGitService({
    resolveRunner: async () => {
      if (projectGitRunner) return projectGitRunner;
      const executablePath = await findExecutable("git", {
        environment: process.env,
        homeDir: paths.homeDir,
        platform: process.platform
      });
      if (!executablePath) return undefined;
      projectGitRunner = createGitCommandRunner({
        executablePath,
        defaultTimeoutMs: 2_000,
        maxOutputBytes: 128 * 1024
      });
      return projectGitRunner;
    }
  });
  const worktreeService = createWorktreeService({
    recordScan: (phase, context) => {
      void runtimeDiagnostics?.record("worktrees:inventory", phase, { context }).catch(() => undefined);
    },
    appDataRoot: paths.appDataRoot,
    homeDir: paths.homeDir,
    projectStore,
    resolveRunner: async () => {
      if (projectGitRunner) return projectGitRunner;
      const executablePath = await findExecutable("git", {
        environment: process.env,
        homeDir: paths.homeDir,
        platform: process.platform
      });
      if (!executablePath) return undefined;
      projectGitRunner = createGitCommandRunner({ executablePath });
      return projectGitRunner;
    }
  });
  app.once("will-quit", () => { void worktreeService.dispose().catch(() => undefined); });
  const projectEnvironmentService = createProjectEnvironmentService({
    projectStore,
    targetRegistry,
    gitService: projectGitService,
    deviceStore: remoteDeviceStore,
    sshTransport,
    cacheDir: paths.appDataRoot
  });
  const projectRecoveryStore = createProjectRecoveryStore(paths.appDataRoot);
  const backupStore = createBackupStore(paths, { platform: process.platform });
  const workspaceSyncTransaction = createWorkspaceSyncTransaction({ paths, backupStore });
  reportPhase("recovering-sync");
  await mutationCoordinator.runExclusive("Recover Workspace Sync", async () => {
    try {
      await workspaceSyncTransaction.recover();
    } catch (error) {
      console.error("Workspace Sync recovery needs user attention", error);
    }
  });
  const skillLibraryStore = createSkillLibraryStore(
    paths,
    settingsStore,
    {
      profileStore,
      authTokenProvider: githubAuthService.readAccessToken,
      targetPathsProvider: async () => {
        const currentSettings = await settingsStore.readSettings();
        return targetRegistry.listAdapters().map((adapter) =>
          adapter.createTargetPaths(
            targetPathInputFor(paths, currentSettings, adapter.descriptor.id)
          )
        );
      },
      runtimeSnapshotProvider: (targetPaths) => {
        const adapter = targetRegistry.listAdapters().find(
          (candidate) => candidate.descriptor.id === targetPaths.targetId
        );
        return adapter
          ? adapter.skills.inspectRuntime(targetPaths)
          : createFilesystemSkillDriver({ targetId: targetPaths.targetId })
              .inspectRuntime(targetPaths);
      },
      repositorySource,
      performanceRecorder: async (sample) => {
        await runtimeDiagnostics?.record(
          "skills:performance",
          sample.operation,
          {
            outcome: sample.outcome,
            durationMs: sample.durationMs,
            context: {
              subject: sample.subject,
              phases: sample.phases
            }
          }
        );
      },
      ...(process.env.AGENTENV_GITHUB_FIXTURE_ROOT
        ? { fetch: createGitHubFixtureFetch(process.env.AGENTENV_GITHUB_FIXTURE_ROOT) }
        : {})
    }
  );
  const skillMutationRecoveryGate = createSkillMutationRecoveryGate({
    appDataRoot: paths.appDataRoot,
    backupStore,
    skillLibraryStore
  });
  const skillGroupStore = createSkillGroupStore(
    paths.skillGroupsPath,
    () => skillLibraryStore.listSkills()
  );
  await mutationCoordinator.runExclusive("Recover interrupted Skill mutations", () =>
    skillMutationRecoveryGate.recover()
  );
  const backupMaintenanceService = createBackupMaintenanceService(
    paths,
    backupStore,
    skillLibraryStore,
    settingsStore
  );
  const activationService = createActivationService({
    paths,
    profileStore,
    targetRegistry,
    targetScope,
    settingsStore,
    skillLibraryStore
  });
  const remoteActivationService = createRemoteActivationService({
    paths,
    profileStore,
    skillLibraryStore,
    targetRegistry,
    deviceStore: remoteDeviceStore,
    transport: sshTransport
  });
  const targetDiscoveryService = createTargetDiscoveryService({
    paths,
    targetRegistry,
    targetScope,
    settingsStore,
    ...(process.env.AGENTENV_AUTOMATION_TARGET_PATH
      ? { pathEnv: process.env.AGENTENV_AUTOMATION_TARGET_PATH }
      : {})
  });
  const projectMutationService = createProjectMutationService({
    environmentService: projectEnvironmentService,
    recoveryStore: projectRecoveryStore,
    skillLibraryStore,
    projectStore,
    deviceStore: remoteDeviceStore,
    sshTransport,
    enabledAgentIds: async () =>
      (await targetDiscoveryService.listTargets()).map((target) => target.id)
  });
  const projectLaunchService = createProjectLaunchService({
    projectStore,
    targetRegistry,
    targetDiscoveryService,
    deviceStore: remoteDeviceStore,
    launcher: createConversationLauncher({
      artifactDir: paths.conversationHandoffDir,
      terminalPreference: async () =>
        (await settingsStore.readSettings()).conversationTerminal
    })
  });
  const targetCaptureService = createTargetCaptureService({
    paths,
    targetRegistry,
    profileStore,
    skillLibraryStore,
    targetDiscoveryService,
    targetScope,
    settingsStore,
    diagnostics: runtimeDiagnostics
  });
  let evaluationGitRunner: GitCommandRunner | undefined;
  let evaluationGitRunnerPromise: Promise<GitCommandRunner> | undefined;
  let evaluationServicesDisposed = false;
  const loadEvaluationGitRunner = () => {
    if (evaluationServicesDisposed) {
      return Promise.reject(new Error("Evaluation service is shutting down"));
    }
    evaluationGitRunnerPromise ??= findExecutable("git", {
      environment: process.env,
      homeDir: paths.homeDir,
      platform: process.platform
    })
      .then((executablePath) => {
        if (!executablePath) {
          throw new Error("System Git is unavailable. Install Git, then retry.");
        }
        evaluationGitRunner = createGitCommandRunner({
          argsPrefix: ["-c", "core.autocrlf=false", "-c", "core.filemode=true"],
          executablePath,
          platform: process.platform,
          env: {
            GIT_ATTR_NOSYSTEM: "1",
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null"
          },
          defaultTimeoutMs: 5 * 60 * 1_000,
          maxOutputBytes: 8 * 1024 * 1024
        });
        return evaluationGitRunner;
      })
      .catch((error) => {
        evaluationGitRunnerPromise = undefined;
        throw error;
      });
    return evaluationGitRunnerPromise;
  };
  const evaluationService = createEvaluationService({
    cacheRoot: paths.evaluationCacheDir,
    homeDir: paths.homeDir,
    platform: process.platform,
    environment: process.env,
    profileStore,
    skillLibraryStore,
    targetRegistry,
    targetDiscoveryService,
    processRunner: createEvaluationProcessRunner({ platform: process.platform }),
    resultStore: createEvaluationResultStore({
      path: paths.evaluationResultPath,
      platform: process.platform
    }),
    loadGitRunner: loadEvaluationGitRunner
  });
  let loadedConversationService: Promise<ConversationService> | undefined;
  let conversationServiceDisposed = false;
  const loadConversationService = () => {
    if (conversationServiceDisposed) {
      return Promise.reject(new Error("Conversation service is shutting down"));
    }
    loadedConversationService ??= createConversationService({
      paths,
      targetRegistry,
      targetDiscoveryService,
      settingsStore,
      clipboard,
      devices: remoteDeviceStore,
      transport: sshTransport
    });
    return loadedConversationService;
  };
  const conversationService: ConversationService = {
    recentSkillCalls: () => loadConversationService().then(service => service.recentSkillCalls()),
    previewDelete: (id) => loadConversationService().then((service) => service.previewDelete(id)),
    delete: (id) => loadConversationService().then((service) => service.delete(id)),
    restoreDeleted: (id) => loadConversationService().then((service) => service.restoreDeleted(id)),
    historyStatus: () => loadConversationService().then((service) => service.historyStatus()),
    configureHistory: (config, clearRemoved) => loadConversationService().then((service) => service.configureHistory(config, clearRemoved)),
    list: (input) => loadConversationService().then((service) => service.list(input)),
    search: (input) =>
      loadConversationService().then((service) => service.search(input)),
    read: (id, input) =>
      loadConversationService().then((service) => service.read(id, input)),
    refresh: () => loadConversationService().then((service) => service.refresh()),
    openOriginal: (id) =>
      loadConversationService().then((service) => service.openOriginal(id)),
    previewContinuation: (input) =>
      loadConversationService().then((service) => service.previewContinuation(input)),
    continue: (previewId) =>
      loadConversationService().then((service) => service.continue(previewId)),
    previewMove: (input) =>
      loadConversationService().then((service) => service.previewMove(input)),
    move: (previewId) =>
      loadConversationService().then((service) => service.move(previewId)),
    dispose: () => {
      conversationServiceDisposed = true;
      void loadedConversationService
        ?.then((service) => service.dispose())
        .catch(() => undefined);
    }
  };
  let syncTransport: GitSyncTransport | undefined;
  let syncTransportDisposed = false;
  const loadSyncTransport = async () => {
    if (syncTransportDisposed) throw new Error("Workspace Sync is shutting down");
    if (syncTransport) return syncTransport;
    const executablePath = await findExecutable("git", {
      environment: process.env,
      homeDir: paths.homeDir,
      platform: process.platform
    });
    if (!executablePath) {
      throw new Error("System Git is unavailable. Install Git, then retry.");
    }
    syncTransport = createGitSyncTransport(
      createGitCommandRunner({
        argsPrefix: ["-c", "core.autocrlf=false", "-c", "core.filemode=false"],
        executablePath,
        platform: process.platform
      }),
      { platform: process.platform }
    );
    return syncTransport;
  };
  const workspaceSyncService = createWorkspaceSyncService({
    paths,
    codec: createPortableWorkspaceCodec({
      paths,
      profileStore,
      skillLibraryStore,
      instructionLibraryStore,
      skillGroupStore
    }),
    stateStore: createWorkspaceSyncStateStore(paths),
    transaction: workspaceSyncTransaction,
    afterApply: () => profileStore.migrateInlineInstructions().then(() => undefined),
    loadTransport: loadSyncTransport,
    targetPathsProvider: async () => {
      const currentSettings = await settingsStore.readSettings();
      return (await targetScope.listEnabledAdapters()).map((adapter) =>
        adapter.createTargetPaths(
          targetPathInputFor(paths, currentSettings, adapter.descriptor.id)
        )
      );
    },
    findManagedInstallPaths: skillLibraryStore.findManagedInstallPaths
  });

  return {
    paths,
    profileStore,
    projectStore,
    worktreeService,
    uiStateStore,
    remoteDeviceStore,
    sshTransport,
    projectEnvironmentService,
    projectLaunchService,
    projectMutationService,
    projectRecoveryStore,
    backupStore,
    backupMaintenanceService,
    githubAuthService,
    settingsStore,
    skillLibraryStore,
    skillGroupStore,
    instructionLibraryStore,
    skillMutationRecoveryGate,
    activationService,
    remoteActivationService,
    targetCaptureService,
    evaluationService,
    targetRegistry,
    targetDiscoveryService,
    conversationService,
    mutationCoordinator,
    workspaceSyncService,
    appUpdateService,
    telemetryService,
    cancelRepositoryOperations: () => gitRunner?.cancelActive(),
    dispose: () => {
      repositoryServicesDisposed = true;
      evaluationServicesDisposed = true;
      syncTransportDisposed = true;
      evaluationService.dispose();
      evaluationGitRunner?.dispose();
      workspaceSyncService.dispose();
      conversationService.dispose();
      gitRunner?.dispose();
      projectGitRunner?.dispose();
    }
  };
};

const initializeServices = () => {
  if (servicesInitialized) return Promise.resolve();
  if (startupAttempt) return startupAttempt;
  startupStatus = { state: "initializing" };
  broadcastStartupStatus();
  startupAttempt = (async () => {
    const startedAt = Date.now();
    let phaseStartedAt = startedAt;
    let activePhase: string | undefined;
    await startupDiagnostics?.record("startup-begin", { dataRoot: startupDataRoot });
    const startupOperationId = await runtimeDiagnostics?.record("app:startup", "started", {
      context: { dataRoot: startupDataRoot }
    });
    try {
      const services = await createServices((phase) => {
        if (activePhase) void runtimeDiagnostics?.record("app:startup", `${activePhase}-completed`, {
          reference: startupOperationId, outcome: "completed", durationMs: Date.now() - phaseStartedAt
        });
        activePhase = phase;
        phaseStartedAt = Date.now();
        startupStatus = { state: "initializing", phase };
        broadcastStartupStatus();
        void runtimeDiagnostics?.record("app:startup", phase ?? "initializing", {
          reference: startupOperationId,
          context: { dataRoot: startupDataRoot }
        });
      });
      if (activePhase) void runtimeDiagnostics?.record("app:startup", `${activePhase}-completed`, {
        reference: startupOperationId, outcome: "completed", durationMs: Date.now() - phaseStartedAt
      });
      activeAppUpdateService = services.appUpdateService;
      installActiveAppUpdate = async () => {
        return services.mutationCoordinator.runExclusive("Install AgentEnv update", () =>
          services.appUpdateService.install({ restart: true })
        );
      };
      const settings = await services.settingsStore.readSettings();
      rebuildApplicationMenu(resolveApplicationMenuLocale(settings.locale, app.getLocale()));
      // Installation-channel discovery can invoke Homebrew. It is not a
      // prerequisite for opening the workspace or recovering user data.
      void services.appUpdateService.readStatus().then((status) => {
        if (activeAppUpdateService !== services.appUpdateService) return;
        updateApplicationMenuForAppUpdate(Menu.getApplicationMenu(), status, activeApplicationMenuLocale);
      }).catch((error) => { void startupDiagnostics?.record("update-channel-check-failed", error); });
      let removeWorkspaceSyncFocusListener: () => void = () => undefined;
      let removeAppUpdateFocusListener: () => void = () => undefined;
      runtimeDiagnosticContextProvider = async () => {
        const [settingsResult, targetsResult, workspaceResult] = await Promise.allSettled([
          services.settingsStore.readSettings(),
          services.targetDiscoveryService.listTargets(),
          services.workspaceSyncService.readStatus()
        ]);
        const settings = settingsResult.status === "fulfilled"
          ? settingsResult.value
          : undefined;
        return {
          settings: settings
            ? {
                locale: settings.locale,
                conversationTerminal: settings.conversationTerminal,
                skillSyncMethod: settings.skillSyncMethod,
                skillStorageLocation: settings.skillStorageLocation,
                skillAutoCheckEnabled: settings.skillAutoCheckEnabled,
                skillAutoCheckIntervalMinutes: settings.skillAutoCheckIntervalMinutes,
                backupRetentionDays: settings.backupRetentionDays,
                enabledTargetIds: settings.enabledTargetIds,
                agentDiscoveryVersion: settings.agentDiscoveryVersion,
                agentDiscoveryReviewedIds: settings.agentDiscoveryReviewedIds,
                suppressedAgentSuggestionIds: settings.suppressedAgentSuggestionIds,
                targetConfigRoots: settings.targetConfigRoots,
                targetCommandOverrides: settings.targetCommandOverrides
              }
            : {
                error: settingsResult.status === "rejected"
                  ? String(settingsResult.reason)
                  : "unavailable"
              },
          targets: targetsResult.status === "fulfilled"
            ? targetsResult.value.map((target) => ({
                id: target.id,
                name: target.name,
                health: {
                  status: target.health.status,
                  installationFound: target.health.installationFound,
                  installationEvidence: target.health.installationEvidence,
                  executableCandidates: target.health.executableCandidates,
                  executableCandidate: target.health.executableCandidate,
                  executableOverride: target.health.executableOverride,
                  executableStatus: target.health.executableStatus,
                  executablePath: target.health.executablePath,
                  executableSource: target.health.executableSource,
                  executableVersion: target.health.executableVersion,
                  executableFound: target.health.executableFound,
                  executableError: target.health.executableError,
                  canWrite: target.health.canWrite,
                  checks: target.health.checks
                },
                paths: {
                  configDir: target.paths.configDir,
                  configPath: target.paths.configPath,
                  instructionsPath: target.paths.instructionsPath,
                  skillsDir: target.paths.skillsDir,
                  skillLocations: target.paths.skillLocations
                }
              }))
            : [{ error: String(targetsResult.reason) }],
          workspace: workspaceResult.status === "fulfilled"
            ? workspaceResult.value as unknown as Record<string, unknown>
            : { error: String(workspaceResult.reason) }
        };
      };
      registerIpcHandlers({
        ...services,
        diagnostics: runtimeDiagnostics!,
        onSettingsUpdated: async (nextSettings) => {
          rebuildApplicationMenu(resolveApplicationMenuLocale(
            nextSettings.locale,
            app.getLocale()
          ));
          updateApplicationMenuForAppUpdate(
            Menu.getApplicationMenu(),
            await services.appUpdateService.readStatus(),
            activeApplicationMenuLocale
          );
        }
      });
      if (process.env.AGENTENV_AUTOMATION !== "1") {
        let lastWorkspaceCheckAt = 0;
        const runWorkspaceCheck = () => {
          const now = Date.now();
          if (now - lastWorkspaceCheckAt < 5 * 60 * 1000) return;
          lastWorkspaceCheckAt = now;
          void services.workspaceSyncService
            .check()
            .catch((error) => console.error("Workspace Sync check failed", error));
        };
        app.on("browser-window-focus", runWorkspaceCheck);
        removeWorkspaceSyncFocusListener = () => app.off("browser-window-focus", runWorkspaceCheck);
        runWorkspaceCheck();
        let lastAppUpdateCheckAt = appUpdateStartupFailure ? Date.now() : 0;
        const runAppUpdateCheck = () => {
          const now = Date.now();
          if (now - lastAppUpdateCheckAt < 6 * 60 * 60 * 1000) return;
          lastAppUpdateCheckAt = now;
          void services.appUpdateService
            .check()
            .catch((error) => console.error("Automatic update check failed", error));
        };
        app.on("browser-window-focus", runAppUpdateCheck);
        removeAppUpdateFocusListener = () => app.off("browser-window-focus", runAppUpdateCheck);
        runAppUpdateCheck();
        void services.appUpdateService.readStatus()
          .then((status) => {
            services.telemetryService.setInstallChannel(status.installChannel);
            return services.telemetryService.recordDailyStartup();
          })
          .catch(() => undefined);
        const runBackupCleanup = async () => {
          await services.mutationCoordinator.runExclusive("Clean up backups", async () => {
            const settings = await services.settingsStore.readSettings();
            if (settings.backupRetentionDays !== null || settings.deletedConversationRetentionDays !== null) {
              await services.backupMaintenanceService.cleanup();
            }
          });
        };
        void runBackupCleanup().catch((error) => console.error("Automatic backup cleanup failed", error));
        const timer = setInterval(() => {
          void runBackupCleanup().catch((error) => console.error("Automatic backup cleanup failed", error));
        }, 24 * 60 * 60 * 1000);
        timer.unref();
      }
      disposeServices = () => {
        removeWorkspaceSyncFocusListener();
        removeAppUpdateFocusListener();
        services.dispose();
        activeAppUpdateService = undefined;
        installActiveAppUpdate = undefined;
        runtimeDiagnosticContextProvider = undefined;
      };
      servicesInitialized = true;
      startupStatus = { state: "ready" };
      await startupDiagnostics?.record("startup-ready");
      await runtimeDiagnostics?.record("app:startup", "completed", {
        reference: startupOperationId,
        outcome: "completed",
        durationMs: Date.now() - startedAt,
        context: { dataRoot: startupDataRoot }
      });
      broadcastStartupStatus();
    } catch (error) {
      startupStatus = classifyStartupFailure(error, startupDataRoot);
      await startupDiagnostics?.record("startup-failed", error);
      await runtimeDiagnostics?.record("app:startup", "failed", {
        reference: startupOperationId,
        outcome: "failed",
        context: { dataRoot: startupDataRoot },
        error
      });
      broadcastStartupStatus();
    } finally {
      startupAttempt = undefined;
    }
  })();
  return startupAttempt;
};

ipcMain.handle("startup:retry", () => initializeServices());

const ownsSingleInstance =
  process.env.AGENTENV_AUTOMATION === "1" || app.requestSingleInstanceLock();

if (!ownsSingleInstance) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
}

const finishScheduledHomebrewUpdate = async () => {
  const cacheDirectory = resolveAppUpdateCacheDirectory();
  let result = await inspectHomebrewUpdateStartup(cacheDirectory);
  if (result.state === "none") return false;
  if (result.state === "running") {
    startupStatus = { state: "initializing", phase: "finishing-update" };
    broadcastStartupStatus();
    result = await waitForHomebrewUpdateStartup(cacheDirectory);
  }
  if (result.state === "completed") {
    await consumeHomebrewUpdateStartup(cacheDirectory);
    await runtimeDiagnostics?.record("app-update:automatic-install", "completed", {
      outcome: "completed",
      context: { expectedVersion: result.expectedVersion }
    });
    if (currentRuntimeVersion() !== result.expectedVersion) {
      updateQuitInProgress = true;
      app.relaunch();
      app.quit();
      return true;
    }
    return false;
  }
  if (result.state === "failed") {
    appUpdateStartupFailure = result.message;
    await runtimeDiagnostics?.record("app-update:automatic-install", "failed", {
      outcome: "failed",
      context: { expectedVersion: result.expectedVersion },
      error: new Error(result.message)
    });
    await consumeHomebrewUpdateStartup(cacheDirectory);
  }
  return false;
};

if (ownsSingleInstance) void app.whenReady().then(async () => {
  startupDataRoot = resolveStartupDataRoot();
  const diagnosticsDirectory = process.env.AGENTENV_LOG_ROOT?.trim() ||
    join(app.getPath("logs"), "diagnostics");
  const savedWindowState = readWindowState(join(startupDataRoot, "window-state.json"));
  if (savedWindowState) {
    lastWindowState = constrainWindowState(
      savedWindowState,
      screen.getDisplayMatching(savedWindowState).workArea
    );
  }
  startupDiagnostics = createStartupDiagnostics({
    directory: diagnosticsDirectory,
    homeDir: app.getPath("home")
  });
  runtimeDiagnostics = createRuntimeDiagnostics({
    directory: diagnosticsDirectory,
    homeDir: app.getPath("home"),
    appVersion: __AGENTENV_APP_VERSION__,
    buildCommit:
      process.env.AGENTENV_BUILD_COMMIT ??
      process.env.GITHUB_SHA ??
      process.env.CI_COMMIT_SHA,
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    osVersion: process.getSystemVersion(),
    locale: app.getLocale()
  });
  await confirmDirectUpdateStartup(process.argv, resolveAppUpdateCacheDirectory())
    .then((confirmed) => confirmed
      ? runtimeDiagnostics?.record("app-update:startup-confirmed", "completed", {
          outcome: "completed"
        })
      : undefined)
    .catch((error) => runtimeDiagnostics?.record("app-update:startup-confirmation", "failed", {
      outcome: "failed",
      error
    }));
  rebuildApplicationMenu(resolveApplicationMenuLocale("system", app.getLocale()));
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
  if (await finishScheduledHomebrewUpdate()) return;
  void initializeServices();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

app.on("before-quit", (event) => {
  if (!updateQuitInProgress && activeAppUpdateService?.canScheduleInstallOnQuit()) {
    event.preventDefault();
    updateQuitInProgress = true;
    void activeAppUpdateService.scheduleInstallOnQuit()
      .catch((error) => {
        console.error("Schedule install-on-quit update failed", error);
        return false;
      })
      .finally(() => {
        void runtimeDiagnostics?.record("app:shutdown", "completed", {
          outcome: "completed",
          context: { reason: "scheduled-update" }
        });
        disposeServices?.();
        disposeServices = undefined;
        activeAppUpdateService = undefined;
        installActiveAppUpdate = undefined;
        app.exit(0);
      });
    return;
  }
  appQuitRequested = true;
  void runtimeDiagnostics?.record("app:shutdown", "requested", {
    context: { reason: "user" }
  });
  disposeServices?.();
  disposeServices = undefined;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
