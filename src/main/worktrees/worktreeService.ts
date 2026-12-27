import { createHash, randomUUID } from "node:crypto";
import { clearTimeout, setTimeout } from "node:timers";
import { lstat, mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import { removePhysicalPath as rm } from "../physicalFileRemoval";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { z } from "zod";
import type {
  WorktreeCleanupPreview,
  WorktreeCleanupRequest, WorktreeCleanupPreparation, WorktreeOperationPhase, WorktreeFileProgress,
  WorktreeEntry,
  WorktreeInventory,
  WorktreeRecoveryRecord, WorktreeRemovalDiagnostics,
  WorktreeRecoveryInventory
} from "../../shared/worktrees";
import type { WorktreeDisposalMode } from "../../shared/worktrees";
import { createWorktreeDisposal } from "./worktreeDisposal";
import { copyPathVerified, hashRequiredPathEntry } from "../filesystemIntegrity";
import { isMissingFileError, writeAtomic } from "../fileUtils";
import type { ProjectStore } from "../projects/projectStore";
import type { GitCommandRunner } from "../skillSources/gitCommandRunner";
import { copyWorktreeVerified, fingerprintWorktreeTree, hashWorktreeTree, measureWorktreeTree } from "./worktreeSnapshot";
import { DISCOVERY_OUTPUTS, findRepositoryAncestor, repositoryDiscoveryDirectories, repositoryDiscoveryIssue, worktreeDiscoveryCandidates, WORKTREE_SCAN_SKIP_DIRECTORIES } from "./worktreeDiscovery";
import { readWorktreeAnalysis } from "./worktreeAnalysis";
import { createWorktreeInventoryCache } from "./worktreeInventoryCache";
import { createArtifactReview } from "./worktreeArtifacts";
import { createWorktreeMeasurements } from "./worktreeMeasurements";
import {
  ACTIVE_WORKTREE_LOCKS, PAUSED_WORKTREE_MARKERS, assertNoWorktreeWriter, readIntegration, readMainGitState, readRepositoryRefs, readWorktreeGitState,
  reviewFingerprint, mergedBranches, withIntegrationEvidence, readWorktreeGit as readGit
} from "./worktreeGitState";
import type { WorktreeIntegration } from "../../shared/worktrees";
import { assertLinkedGitDirectory, assertRestoreRegistration, backupOperationMetadata, copyRecoveryPathExclusive, operationMetadataHash, operationRecoveryObjects, pinRestoreRegistration, readLinkedRegistrationIdentity, recoveryGitStateHash, worktreeAdminIdentities } from "./worktreeOperationRecovery";

const SettingsSchema = z.object({
  formatVersion: z.literal(1),
  scanRoots: z.array(z.string()),
  disabledBuiltinRoots: z.array(z.string()).default([]),
  kept: z.record(z.string(), z.string()),
  keptRepositories: z.record(z.string(), z.string()).default({}),
  integrationRefs: z.record(z.string(), z.string()).default({})
}).strict();
const RecoverySchema = z.object({
  id: z.string().uuid(),
  path: z.string(),
  repositoryPath: z.string(),
  head: z.string().regex(/^[0-9a-f]{40,64}$/),
  branch: z.string().optional(),
  createdAt: z.string(),
  status: z.enum(["prepared", "removed", "restoring", "restored", "unchanged"]),
  protectedRef: z.string().optional(),
  backupHash: z.string().length(64).optional(),
  indexHash: z.string().length(64).optional(),
  operationHash: z.string().length(64).optional(),
  protectedRefs: z.array(z.object({ ref: z.string(), object: z.string().regex(/^[0-9a-f]{40,64}$/) }).strict()).optional(),
  unavailableOperationObjects: z.array(z.object({ field: z.string(), object: z.string().regex(/^[0-9a-f]{40,64}$/) }).strict()).optional(),
  restoreAttemptGitHash: z.string().length(64).optional(),
  restoreRegistration: z.object({
    gitDir: z.string(), commonDir: z.string(), adminDevice: z.string(), adminInode: z.string(),
    worktreeDevice: z.string(), worktreeInode: z.string(), linkDevice: z.string(), linkInode: z.string(),
    gitFileHash: z.string().length(64), backlinkHash: z.string().length(64), commonLinkHash: z.string().length(64)
  }).strict().optional(),
  legacyCheckoutMigration: z.boolean().optional(),
  gitStatusHash: z.string().length(64).optional(),
  sourceGitFingerprint: z.string().length(64).optional(),
  sourceHash: z.string().length(64).optional(),
  restoreAttemptHash: z.string().length(64).optional(),
  sourceSizeBytes: z.number().int().nonnegative().optional(),
  reclaimedSizeBytes: z.number().int().nonnegative().optional(),
  verificationWarnings: z.array(z.string()).optional()
}).strict();

const MAX_DIRECTORIES = 5_000;
const INSPECTION_CONCURRENCY = 4;
const SKIP_DIRECTORIES = WORKTREE_SCAN_SKIP_DIRECTORIES;
const INTEGRATION_REVIEW_REASONS = new Set([
  "Integration target is unavailable; confirm the task is finished",
  "Branch work is not confirmed in the integration target; confirm the task is finished",
  "Integration target is this Worktree's own branch; confirm the task is finished"
]);

const pathExists = async (path: string) => lstat(path).then(() => true, (error) => {
  if (isMissingFileError(error)) return false;
  throw error;
});

const readDirectory = async (path: string) => {
  const children = await readdir(path, { withFileTypes: true });
  return {
    git: children.some(child => child.name === ".git"),
    modules: children.some(child => child.name === ".gitmodules"),
    folders: children.filter(child => child.isDirectory() && !SKIP_DIRECTORIES.has(child.name)).map(child => join(path, child.name))
  };
};

const hasNestedRepository = async (root: string, signal?: AbortSignal, read = readDirectory): Promise<boolean> => {
  const queue = [root];
  let inspected = 0;
  while (queue.length) {
    signal?.throwIfAborted();
    const paths = queue.splice(-8);
    inspected += paths.length;
    if (inspected > MAX_DIRECTORIES) throw new Error("Nested repository check reached its directory limit");
    const directories = await Promise.all(paths.map(path => read(path)));
    for (const [index, directory] of directories.entries()) {
      if (paths[index] !== root && directory.git) return true;
      queue.push(...directory.folders);
    }
  }
  return false;
};

const linkedAdmin = async (path: string, common: string) => {
  const file = join(path, ".git");
  const info = await lstat(file);
  if (!info.isFile() || info.size > 32768) throw new Error("Invalid linked worktree registration");
  const text = await readFile(file, "utf8");
  if (!text.startsWith("gitdir: ")) throw new Error("Invalid linked worktree registration");
  const admin = resolve(path, text.slice(8).trim());
  await assertLinkedGitDirectory(common, path, admin);
  return admin;
};

type GitWorktree = Pick<WorktreeEntry, "path" | "head" | "branch" | "detached" | "locked" | "prunable">;

export const parseWorktreeList = (output: string): GitWorktree[] => output
  .split("\0\0")
  .filter(Boolean)
  .map((block) => {
    const fields = block.split("\0");
    const pathField = fields.find((field) => field.startsWith("worktree "));
    if (!pathField) throw new Error("Git returned a worktree without a path");
    const value = (prefix: string) => fields.find((field) => field.startsWith(prefix))?.slice(prefix.length);
    return {
      path: pathField.slice("worktree ".length),
      head: value("HEAD "),
      branch: value("branch ")?.replace(/^refs\/heads\//, ""),
      detached: fields.includes("detached"),
      locked: fields.includes("locked") ? "Locked" : value("locked "),
      prunable: fields.includes("prunable") ? "Missing" : value("prunable ")
    };
  });

export function groupRepositoryLinks(
  current: Pick<WorktreeEntry, "path" | "repositoryPath">[],
  removed: Pick<WorktreeEntry, "path" | "repositoryPath">[]
) {
  const roots = new Map<string, Set<string>>();
  const owners = new Map<string, Set<string>>();
  for (const { repositoryPath, path } of [...current, ...removed]) {
    if (!isAbsolute(repositoryPath) || !isAbsolute(path)) continue;
    for (const folder of [repositoryPath, path]) {
      if (!owners.has(folder)) owners.set(folder, new Set());
      owners.get(folder)!.add(repositoryPath);
    }
  }
  for (const [folder, repositories] of owners) {
    // A reused path cannot reliably identify which checkout an old chat belonged to.
    if (repositories.size !== 1) continue;
    const root = [...repositories][0];
    if (!roots.has(root)) roots.set(root, new Set());
    roots.get(root)!.add(folder);
  }
  return Array.from(roots, ([root, paths]) => ({ root, paths: [...paths] }))
    .filter((group) => group.paths.length > 1 && group.paths.includes(group.root));
}

const keepKey = (commonDir: string, path: string) =>
  createHash("sha256").update(commonDir).update("\0").update(path).digest("hex");

const isWithin = (root: string, path: string) => {
  const difference = relative(root, path);
  return !difference || (difference !== ".." && !difference.startsWith(`..${sep}`) && !isAbsolute(difference));
};

export class WorktreeScanCancelledError extends Error {
  constructor() {
    super("Worktree scan cancelled");
    this.name = "WorktreeScanCancelledError";
  }
}

export interface WorktreeService {
  dispose(): Promise<void>;
  repositoryLinks(): Promise<Array<{ root: string; paths: string[] }>>;
  changedPaths(common: string, path: string): Promise<string[] | undefined>;
  commitTime(common: string, path: string, head: string): Promise<string | undefined>;
  prioritizeMeasurements: ReturnType<typeof createWorktreeMeasurements>["prioritize"];
  inspectArtifacts: ReturnType<typeof createArtifactReview>["preview"];
  trashArtifact: ReturnType<typeof createArtifactReview>["trash"];
  onInventoryChanged(listener: (inventory: WorktreeInventory) => void): () => void;
  cachedInventory(): Promise<{ inventory?: WorktreeInventory; fresh: boolean; scanning: boolean }>;
  inventory(mode?: "background"): Promise<WorktreeInventory>;
  addScanRoot(path: string): Promise<void>;
  removeScanRoot(path: string): Promise<void>;
  setBuiltinRoot(path: string, enabled: boolean): Promise<void>;
  setKeep(commonDir: string, path: string, reason?: string): Promise<void>;
  setRepositoryKeep(commonDir: string, reason?: string): Promise<void>;
  setIntegrationRef(commonDir: string, ref?: string): Promise<void>;
  preview(commonDir: string, path: string, allowDirty?: boolean, mode?: WorktreeDisposalMode): Promise<WorktreeCleanupPreview>;
  previewTrashDeletion(id: string): Promise<WorktreeCleanupPreview>;
  previewBatch(items: WorktreeCleanupRequest[], progress?: (completed: number, path: string, result?: WorktreeCleanupPreparation) => void): Promise<WorktreeCleanupPreparation[]>;
  remove(preview: WorktreeCleanupPreview, progress?: (phase: WorktreeOperationPhase, fileProgress?: WorktreeFileProgress) => void, signal?: AbortSignal, onDiagnostic?: (value: WorktreeRemovalDiagnostics) => void): Promise<WorktreeRecoveryRecord>;
  listRecovery(scope?: "trash" | "all"): Promise<WorktreeRecoveryInventory>;
  restore(id: string): Promise<WorktreeRecoveryRecord>;
  cancelScan(): void;
  readAnalysis(commonDir: string, path: string): Promise<Awaited<ReturnType<typeof readWorktreeAnalysis>>>;
}

export const createWorktreeService = ({
  appDataRoot,
  homeDir = homedir(),
  projectStore,
  recordScan,
  resolveRunner
}: {
  appDataRoot: string;
  recordScan?: (phase: string, stats: Record<string, number | string>) => void;
  homeDir?: string;
  projectStore: ProjectStore;
  resolveRunner(): Promise<GitCommandRunner | undefined>;
}): WorktreeService => {
  const settingsPath = join(appDataRoot, "worktree-locations.json");
  const recoveryRoot = join(appDataRoot, "worktree-recovery");
  let scanController: AbortController | undefined;
  let scanPromise: Promise<WorktreeInventory> | undefined;
  let scanMode: "background" | undefined;
  let discoverySealed = false;
  let disposed = false;
  const inventoryCache = createWorktreeInventoryCache(join(appDataRoot, "worktree-inventory-cache.json"));
  let lastDiscoveryAt = 0;
  const measurements = new Map<string, { at: number; value: Awaited<ReturnType<typeof measureWorktreeTree>> }>();
  const inventoryListeners = new Set<(inventory: WorktreeInventory) => void>();
  const notifyInventory = (inventory: WorktreeInventory) => {
    for (const listener of inventoryListeners) { try { listener(inventory); } catch { /* An observer cannot fail a local operation. */ } }
  };
  let measuringSince = 0;
  const measurementQueue = createWorktreeMeasurements(measurements, async (inventory, current) => {
    if (!current()) return;
    await inventoryCache.enrich(inventory);
    if (current()) {
      if (!inventory.measuring) recordScan?.("sizes-ready", { remainingMs: Math.round(performance.now() - measuringSince) });
      notifyInventory(inventory);
    }
  });
  const issuedPreviews = new Map<string, {
    commonDir: string; path: string; fingerprint: string; forceRequired: boolean; issuedAt: number;
    reviewHash: string;
    backupRequired: boolean;
    manualAuthorized: boolean;
  }>();
  const discovered = new Set<string>();
  const disposalEntries = new Map<string, WorktreeEntry>();
  let retainedInventory: WorktreeInventory | undefined;
  const discoveredKey = (commonDir: string, path: string) => `${commonDir}\0${path}`;
  const builtinCandidates = worktreeDiscoveryCandidates(homeDir);

  const readSettings = async () => {
    try {
      return SettingsSchema.parse(JSON.parse(await readFile(settingsPath, "utf8")));
    } catch (error) {
      if (isMissingFileError(error)) return SettingsSchema.parse({ formatVersion: 1, scanRoots: [], kept: {} });
      throw error;
    }
  };
  const saveSettings = async (data: z.infer<typeof SettingsSchema>) =>
    writeAtomic(settingsPath, `${JSON.stringify(SettingsSchema.parse(data), null, 2)}\n`);
  const recoveryPath = (id: string) => join(recoveryRoot, `${id}.json`);
  const backupPath = (id: string) => join(recoveryRoot, id, "files");
  const readRecovery = async (id: string) => RecoverySchema.parse(
    JSON.parse(await readFile(recoveryPath(z.string().uuid().parse(id)), "utf8"))
  );
  const saveRecovery = async (record: WorktreeRecoveryRecord) => {
    await mkdir(recoveryRoot, { recursive: true, mode: 0o700 });
    await writeAtomic(recoveryPath(record.id), `${JSON.stringify(RecoverySchema.parse(record), null, 2)}\n`);
  };
  const git = async () => {
    const runner = await resolveRunner();
    if (!runner) throw new Error("System Git is unavailable");
    return runner;
  };
  const readRegistration = async (runner: GitCommandRunner, commonDir: string, signal?: AbortSignal) => {
    const raw = await readGit(runner, ["worktree", "list", "--porcelain", "-z"], {
      cwd: commonDir, timeoutMs: 8_000, maxOutputBytes: 2_000_000, signal
    });
    const entries = parseWorktreeList(raw.stdout);
    const first = entries[0];
    // Git can report an absorbed submodule's admin directory as its main tree.
    if (first && resolve(first.path) === resolve(commonDir) &&
        !raw.stdout.split("\0\0")[0].split("\0").includes("bare")) {
      const main = await readGit(runner, ["rev-parse", "--show-toplevel"], {
        cwd: commonDir, env: { GIT_OPTIONAL_LOCKS: "0" }, timeoutMs: 8_000, maxOutputBytes: 32_000, signal
      });
      first.path = await realpath(main.stdout.trim());
    }
    return entries;
  };
  const inspect = async (
    runner: GitCommandRunner,
    commonDir: string,
    registration: GitWorktree,
    mainPath: string,
    keptReason?: string,
    signal?: AbortSignal,
    base?: WorktreeIntegration,
    repositoryKeptReason?: string,
    lightweight = false,
    identityOnly = false,
    scan?: { previous?: WorktreeEntry; merged?: Set<string>; read: typeof readDirectory }
  ): Promise<WorktreeEntry> => {
    if (keptReason?.startsWith("until:") && Number(keptReason.slice(6)) <= Date.now()) keptReason = undefined;
    keptReason ??= repositoryKeptReason;
    const path = resolve(registration.path);
    const reasons: string[] = [];
    const reasonDetails: NonNullable<WorktreeEntry["reasonDetails"]> = [];
    const addReason = (raw: string, message = raw, values?: Record<string, string | number>, detail?: string) => {
      reasons.push(raw);
      reasonDetails.push({ message, values, detail });
    };
    const changes: string[] = [];
    const ignored: string[] = [];
    let submodules = false;
    let unsafeLocalState = false;
    let headNeedsProtection = false;
    let localContentUncertain = false;
    const pausedOperations: string[] = [];
    let integration = base;
    let exists = false;
    let pathAvailability: "unknown" | undefined;
    try {
      exists = (await lstat(path)).isDirectory();
    } catch (error) {
      if (!isMissingFileError(error)) {
        pathAvailability = "unknown";
        addReason(`Could not inspect path: ${String(error)}`, "Could not inspect path", undefined, String(error));
      }
    }
    const main = path === resolve(mainPath);
    if (main) addReason("Main working tree");
    if (registration.locked) addReason(`Git lock: ${registration.locked}`, "Git lock", undefined, registration.locked);
    if (registration.prunable) addReason(`Git registration: ${registration.prunable}`, "Git registration needs review", undefined, registration.prunable);
    if (!exists) addReason("Directory is unavailable");
    const inspectionPending = identityOnly && exists && !main;
    if (inspectionPending) addReason("Checking...");
    if (exists && !main && !identityOnly) {
      try {
        const status = await readGit(runner,
          ["status", "--porcelain=v1", "-z", "--ignored=matching", lightweight || scan ? "--untracked-files=normal" : "--untracked-files=all"],
          { cwd: path, env: { GIT_OPTIONAL_LOCKS: "0" }, timeoutMs: 12_000, maxOutputBytes: 4_000_000, signal }
        );
        for (const record of status.stdout.split("\0").filter(Boolean)) {
          if (record.startsWith("!! ")) ignored.push(record.slice(3));
          else changes.push(record);
        }
        if (changes.length) addReason(`${changes.length} changed or untracked paths`, "{{count}} changed or untracked paths", { count: changes.length });
        if (changes.some((record) => /^(?:DD|AU|UD|UA|DU|AA|UU) /.test(record))) {
          addReason("Unresolved Git conflicts");
        }
        if (ignored.length) addReason(`${ignored.length} ignored paths`, "{{count}} ignored paths", { count: ignored.length });
        // Gitlinks protect initialized and missing submodules without launching git-submodule.
        // -v prefixes each --stage record with its index flag, so both
        // submodule and hidden-change checks can share a single index walk.
        const index = await readGit(runner, ["ls-files", "-v", "--stage", "--abbrev=8", "-z"], {
          cwd: path, timeoutMs: 8_000, maxOutputBytes: 16_000_000, signal
        });
        const records = index.stdout.split("\0");
        submodules = records.some(record => /^. 160000 /.test(record));
        if (submodules) addReason("Contains submodules");
        localContentUncertain = records.some(record => /^[a-zS] /.test(record));
        if (localContentUncertain) addReason("Index flags can hide local changes; recovery backup required");
        const gitDir = scan ? await linkedAdmin(path, commonDir) : resolve(path, (await readGit(runner, ["rev-parse", "--git-dir"], {
          cwd: path, timeoutMs: 8_000, maxOutputBytes: 32_000, signal
        })).stdout.trim());
        if ((await Promise.all(ACTIVE_WORKTREE_LOCKS.map((marker) => pathExists(join(gitDir, marker))))).some(Boolean)) {
          addReason("Git operation in progress: active writer lock");
          unsafeLocalState = true;
        }
        for (const marker of PAUSED_WORKTREE_MARKERS) if (await pathExists(join(gitDir, marker))) pausedOperations.push(marker);
        if (pausedOperations.length) addReason("Paused Git operation; manual recovery backup required");
        const reportedNested = lightweight && (await Promise.all([...changes.map((record) => record.slice(3)), ...ignored]
          .filter((name) => name.endsWith("/"))
          .map((name) => pathExists(join(path, name, ".git"))))).some(Boolean);
        if (reportedNested || !lightweight && await hasNestedRepository(path, signal, scan?.read)) {
          addReason("Contains a nested repository");
          unsafeLocalState = true;
        }
        if (registration.detached) {
          const unique = await readGit(runner, ["for-each-ref", "--format=%(refname)", "--contains", registration.head ?? "HEAD"], {
            cwd: path, timeoutMs: 8_000, maxOutputBytes: 1_000_000, signal
          });
          if (!unique.stdout.trim()) {
            addReason("Detached commit has no branch or tag reference");
            headNeedsProtection = true;
          }
        }
        // Only background display can reuse an ancestry check. Live previews never
        // supply a previous row, and all local state above is always read afresh.
        const previous = scan?.previous;
        const cached = previous?.integration;
        integration = base?.head && registration.head && registration.head === previous?.head &&
          cached?.head === base.head && cached.ref === base.ref && cached.merged !== undefined
          ? { ...base, merged: cached.merged }
          : base?.head && registration.head && registration.branch && scan?.merged
          ? { ...base, merged: scan.merged.has(registration.head + "\0refs/heads/" + registration.branch) }
          : await withIntegrationEvidence(runner, path, base ?? await readIntegration(runner, commonDir), registration.head, signal);
        if (!integration.head) addReason("Integration target is unavailable; confirm the task is finished");
        else if (integration.ref === `refs/heads/${registration.branch}`) addReason("Integration target is this Worktree's own branch; confirm the task is finished");
        else if (!integration.merged) addReason("Branch work is not confirmed in the integration target; confirm the task is finished");
      } catch (error) {
        signal?.throwIfAborted();
        addReason(`Git check failed: ${repositoryDiscoveryIssue(path, error)}`, "Git check failed", undefined, repositoryDiscoveryIssue(path, error));
      }
    }
    const state = keptReason || registration.locked ? "kept"
      : main || !exists || registration.prunable || reasons.some((reason) => reason.startsWith("Git check failed") || reason.startsWith("Could not inspect")) ? "unavailable"
      : reasons.length ? "review" : "candidate";
    const manualReviewAvailable = !identityOnly && !main && exists && !registration.locked && !registration.prunable &&
      !submodules && !unsafeLocalState && Boolean(registration.head) &&
      !reasons.some((reason) => reason.startsWith("Git check failed") || reason.startsWith("Could not inspect"));
    const cleanupReviewAvailable = manualReviewAvailable && !headNeedsProtection && !localContentUncertain &&
      !changes.length && !ignored.length && !submodules && Boolean(registration.head) &&
      reasons.every((reason) => INTEGRATION_REVIEW_REASONS.has(reason));
    return {
      path, repositoryPath: resolve(mainPath), commonDir, head: registration.head,
      branch: registration.branch, main, detached: registration.detached,
      locked: registration.locked, prunable: registration.prunable, exists, pathAvailability,
      state, reasons, reasonDetails, changes, ignored, submodules,
      ...(inspectionPending ? { inspectionPending: true } : {}),
      keptReason, repositoryKeptReason, cleanupReviewAvailable,
      manualReviewAvailable, headNeedsProtection, integration, pausedOperations, localContentUncertain
    };
  };

  const readRepository = async (commonDir: string) => {
    if (!isAbsolute(commonDir)) throw new Error("Worktree path must be absolute");
    const runner = await git();
    const entries = await readRegistration(runner, commonDir);
    const settings = await readSettings();
    const integration = await readIntegration(runner, commonDir, settings.integrationRefs[commonDir]);
    return { runner, entries, settings, integration };
  };
  const findEntry = async (commonDir: string, path: string, context?: Awaited<ReturnType<typeof readRepository>>, lightweight = false) => {
    if (!isAbsolute(commonDir) || !isAbsolute(path)) throw new Error("Worktree path must be absolute");
    const { runner, entries, settings, integration } = context ?? await readRepository(commonDir);
    const target = entries.find((entry) => resolve(entry.path) === resolve(path));
    if (!target) throw new Error("This worktree is no longer registered. Refresh the inventory.");
    return inspect(runner, commonDir, target, entries[0].path,
      settings.kept[keepKey(commonDir, resolve(path))], undefined, integration, settings.keptRepositories[commonDir], lightweight);
  };

  const isKnownCandidate = async (commonDir: string, path?: string) => {
    if (path ? discovered.has(discoveredKey(commonDir, path)) : [...discovered].some((key) => key.startsWith(`${commonDir}\0`))) return true;
    const { inventory } = await inventoryCache.read();
    // A cached row supplies identity only. Every action independently rereads live Git state.
    return Boolean(inventory?.entries.some((entry) => entry.commonDir === commonDir && (path === undefined || entry.path === path)));
  };

  const containsSavedWorkspace = async (path: string, roots: string[]) => (await Promise.all(roots.map(async (root) => {
    const canonical = await realpath(root).catch((error) => { if (isMissingFileError(error)) return resolve(root); throw error; });
    return isWithin(path, canonical);
  }))).some(Boolean);

  const workspaceImpactRoots = async (): Promise<string[] | undefined> => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        projectStore.listLocalRootPaths().then((roots) => Promise.all(roots.map((root) => realpath(root).catch((error) => {
          if (isMissingFileError(error)) return resolve(root);
          throw error;
        })))).catch(() => undefined),
        new Promise<undefined>((done) => { timeout = setTimeout(() => done(undefined), 500); })
      ]);
    } finally { clearTimeout(timeout); }
  };
  const workspaceImpact = (path: string, roots: string[] | undefined) => ({
    savedWorkspace: Boolean(roots?.some((root) => isWithin(path, root))),
    workspaceImpactUnknown: roots === undefined
  });

  const disposal = createWorktreeDisposal({ appDataRoot,
    lookup: async (commonDir, path) => {
      const cachedInventory = (await inventoryCache.read()).inventory;
      // Remember siblings for subsequent previews after a mutation invalidates
      // the display cache. A newly discovered identity takes precedence.
      if (cachedInventory && cachedInventory !== retainedInventory) {
        for (const entry of cachedInventory.entries) {
          const key = discoveredKey(entry.commonDir, entry.path);
          if (!disposalEntries.has(key) || retainedInventory?.scannedAt === cachedInventory.scannedAt && cachedInventory !== retainedInventory && !scanPromise) {
            disposalEntries.set(key, entry);
          }
        }
        retainedInventory = cachedInventory;
      }
      const cached = disposalEntries.get(discoveredKey(commonDir, path));
      if (!cached || cached.main || isWithin(path, commonDir) || isWithin(path, cached.repositoryPath) ||
        isWithin(path, appDataRoot) || isWithin(path, process.cwd())) throw new Error("This directory is not a removable linked Worktree");
      return { ...cached, path: resolve(path), commonDir: await realpath(commonDir).catch(() => resolve(commonDir)),
        main: false, exists: true, state: "review",
        manualReviewAvailable: true, cleanupReviewAvailable: false, headNeedsProtection: false };
    },
    resolveHead: async (path) => (await readGit(await git(), ["rev-parse", "--verify", "HEAD"], { cwd: path, timeoutMs: 2_000, maxOutputBytes: 32_000 })).stdout,
    branchAvailable: async (commonDir, branch, head) => {
      const runner = await git();
      const entries = await readRegistration(runner, commonDir);
      if (entries.some((entry) => entry.branch === branch)) return false;
      const current = await readGit(runner, ["rev-parse", "--verify", `refs/heads/${branch}`], { cwd: commonDir, timeoutMs: 8_000, maxOutputBytes: 32_000 });
      return current.stdout.trim() === head;
    }
  });

  const preview = async (commonDir: string, path: string, allowDirty = false, context?: Awaited<ReturnType<typeof readRepository>>, savedRoots?: string[]): Promise<WorktreeCleanupPreview> => {
    if (!await isKnownCandidate(commonDir, path)) throw new Error("Refresh Worktrees before cleanup");
    const cached = (await inventoryCache.read()).inventory?.entries.find((item) => item.commonDir === commonDir && item.path === path);
    if (cached?.reasons.includes("Contains a nested repository")) {
      throw new Error("Review this worktree before cleanup: Contains a nested repository. Refresh after resolving it.");
    }
    const entry = await findEntry(commonDir, path, context, true);
    if (isWithin(entry.path, recoveryRoot) || isWithin(entry.path, process.cwd())) throw new Error("This worktree contains AgentEnv recovery data or the running application");
    const forceRequired = Boolean(entry.changes.length || entry.ignored.length || entry.pausedOperations?.length);
    const backupRequired = forceRequired || Boolean(entry.localContentUncertain);
    const needsManual = forceRequired || entry.headNeedsProtection;
    if ((!entry.cleanupReviewAvailable && !(allowDirty && entry.manualReviewAvailable)) || (needsManual && !allowDirty) || entry.keptReason || !entry.head) {
      throw new Error(`Review this worktree before cleanup: ${entry.reasons.join("; ") || entry.state}`);
    }
    const measurement = measurements.get(entry.path)?.value;
    entry.sizeBytes = measurement?.sizeBytes;
    entry.modifiedAt = measurement?.modifiedAt;
    entry.measurementPending = !measurement;
    const gitState = await readWorktreeGitState(context?.runner ?? await git(), entry.path);
    await assertLinkedGitDirectory(entry.commonDir, entry.path, gitState.gitDir);
    if (gitState.head !== entry.head) throw new Error("Worktree changed after review. Refresh and review it again.");
    const roots = savedRoots ?? await projectStore.listLocalRootPaths();
    const savedWorkspace = await containsSavedWorkspace(entry.path, roots);
    const previewId = randomUUID();
    const fingerprint = reviewFingerprint(entry, gitState.fingerprint);
    issuedPreviews.set(previewId, { commonDir, path, fingerprint,
      forceRequired, backupRequired, manualAuthorized: allowDirty, issuedAt: Date.now(), reviewHash: fingerprint });
    return { previewId, entry, fingerprint, fingerprintScope: "git-and-selected-paths", checkedAt: new Date().toISOString(),
      backupRequired, forceRequired,
      savedWorkspace, gitFingerprint: gitState.fingerprint };
  };

  const artifacts = createArtifactReview(async (common, root) => {
    if (!await isKnownCandidate(common, root)) throw new Error("Refresh Worktrees before inspecting generated files.");
    const runner = await git();
    const entries = await readRegistration(runner, common);
    const entry = entries.find(row => resolve(row.path) === root);
    if (!entry || entry === entries[0] || entry.locked || !isAbsolute(root)) {
      throw new Error("Only unlocked linked Worktrees can be inspected.");
    }
    const protectedPaths = [common, appDataRoot, recoveryRoot, process.cwd(),
      ...entries.map(row => resolve(row.path)), ...await projectStore.listLocalRootPaths()];
    const canonical = await Promise.all(protectedPaths.map(path => realpath(path)
      .catch(error => { if (isMissingFileError(error)) return resolve(path); throw error; })));
    // Keep evidence from this live registration even when a mutation invalidates the UI inventory.
    discovered.add(discoveredKey(common, root));
    return { runner, summary: (path: string) => measurementQueue.summary(root, path), protectedPaths: [...protectedPaths, ...canonical].filter(path =>
      path !== root && isWithin(root, path)) };
  });
  const service: WorktreeService = {
    async repositoryLinks() {
      const entries = (await inventoryCache.read()).inventory?.entries ?? [];
      return groupRepositoryLinks(entries, await disposal.removedLinks());
    },
    async changedPaths(common, path) {
      if (!await isKnownCandidate(common, path)) return;
      const runner = await git();
      const entries = await readRegistration(runner, common);
      if (!entries.slice(1).some(row => resolve(row.path) === path)) return;
      await linkedAdmin(path, common);
      const { stdout } = await readGit(runner, ["status", "--porcelain=v1", "-z", "--untracked-files=all"],
        { cwd: path, timeoutMs: 12_000, maxOutputBytes: 4_000_000 });
      return stdout.split("\0").filter(Boolean);
    },
    async commitTime(common, path, head) {
      if (!await isKnownCandidate(common, path) || !/^[0-9a-f]{40,64}$/.test(head)) return;
      const runner = await git();
      const entries = await readRegistration(runner, common);
      if (!entries.some((item) => item.path === path && item.head === head)) return;
      const result = await readGit(runner, ["show", "-s", "--no-show-signature", "--format=%cI", head, "--"],
        { cwd: common, timeoutMs: 3000, maxOutputBytes: 1024, env: { GIT_NO_LAZY_FETCH: "1" } });
      const when = Date.parse(result.stdout.trim());
      return Number.isFinite(when) ? new Date(when).toISOString() : undefined;
    },
    prioritizeMeasurements: measurementQueue.prioritize,
    inspectArtifacts(common, root, signal, emit, force) {
      if (force) measurementQueue.forget(root);
      return artifacts.preview(common, root, signal, emit, force);
    },
    trashArtifact: artifacts.trash,
    dispose: async () => {
      disposed = true;
      measurementQueue.cancel();
      scanController?.abort(new WorktreeScanCancelledError());
      await scanPromise?.catch(() => undefined);
      await measurementQueue.drain();
    },
    onInventoryChanged: (listener) => { inventoryListeners.add(listener); return () => { inventoryListeners.delete(listener); }; },
    cachedInventory: async () => ({ ...await inventoryCache.read(), scanning: Boolean(scanPromise) }),
    setIntegrationRef: async (commonDir, ref) => {
      if (!await isKnownCandidate(commonDir)) throw new Error("Refresh Worktrees before choosing an integration target");
      const integration = await readIntegration(await git(), commonDir);
      if (ref && !integration.choices.includes(ref)) throw new Error("Integration target is unavailable. Refresh Worktrees.");
      const current = await readSettings();
      const integrationRefs = { ...current.integrationRefs };
      if (ref) integrationRefs[commonDir] = ref;
      else delete integrationRefs[commonDir];
      await saveSettings({ ...current, integrationRefs });
    },
    readAnalysis: async (commonDir, path) => {
      if (!discovered.has(discoveredKey(commonDir, path))) {
        const { inventory } = await inventoryCache.read();
        // Cached rows identify a read-only request, never authorize cleanup or supply AI evidence.
        if (!inventory?.entries.some((entry) => entry.commonDir === commonDir && entry.path === path)) {
          throw new Error("Refresh Worktrees before analyzing this directory.");
        }
      }
      const entry = await findEntry(commonDir, path);
      if (entry.main || !entry.exists || !entry.head) throw new Error("This linked Worktree is unavailable for analysis. Refresh the inventory.");
      return readWorktreeAnalysis(entry, await git());
    },
    addScanRoot: async (path) => {
      if (!isAbsolute(path)) throw new Error("Scan location must be absolute");
      const canonical = await realpath(path);
      if (!(await stat(canonical)).isDirectory()) throw new Error("Scan location must be a directory");
      const current = await readSettings();
      if (!current.scanRoots.includes(canonical)) {
        await saveSettings({ ...current, scanRoots: [...current.scanRoots, canonical] });
      }
    },
    removeScanRoot: async (path) => {
      const current = await readSettings();
      const target = await realpath(path).catch(() => resolve(path));
      const canonical = await Promise.all(current.scanRoots.map((root) => realpath(root).catch(() => resolve(root))));
      await saveSettings({ ...current, scanRoots: current.scanRoots.filter((root, index) => root !== path && canonical[index] !== target) });
    },
    setBuiltinRoot: async (root, enabled) => {
      const settings = await readSettings();
      const disabled = new Set(settings.disabledBuiltinRoots);
      if (enabled) disabled.delete(root);
      else {
        const candidates = await Promise.all(builtinCandidates.map(path => realpath(path).catch(() => undefined)));
        if (!isAbsolute(root) || !candidates.includes(root)) throw new Error("Unknown automatic scan location");
        disabled.add(root);
      }
      await saveSettings({ ...settings, disabledBuiltinRoots: [...disabled] });
    },
    setKeep: async (commonDir, path, reason) => {
      if (!await isKnownCandidate(commonDir, path)) throw new Error("Refresh Worktrees before changing a keep decision");
      const entry = await findEntry(commonDir, path);
      if (entry.main) throw new Error("The main working tree cannot be marked for cleanup");
      const current = await readSettings();
      const kept = { ...current.kept };
      const key = keepKey(entry.commonDir, entry.path);
      if (reason?.trim()) kept[key] = reason.trim().slice(0, 200);
      else delete kept[key];
      await saveSettings({ ...current, kept });
    },
    setRepositoryKeep: async (commonDir, reason) => {
      if (!await isKnownCandidate(commonDir)) throw new Error("Refresh Worktrees before changing a keep decision");
      await readRegistration(await git(), commonDir);
      const current = await readSettings();
      const keptRepositories = { ...current.keptRepositories };
      if (reason?.trim()) keptRepositories[commonDir] = reason.trim().slice(0, 200);
      else delete keptRepositories[commonDir];
      await saveSettings({ ...current, keptRepositories });
    },
    inventory: async (mode) => {
      const start = performance.now();
      const elapsed = () => Math.round(performance.now() - start);
      let firstRowMs = -1, firstSizeMs = -1, gitCalls = 0, slowestGitMs = 0;
      let slowestGit = "", slowestRepository = "";
      scanController?.abort(new WorktreeScanCancelledError());
      const controller = new AbortController();
      scanController = controller;
      const active = new Set<Promise<void>>();
      const discovery = new Set<Promise<void>>();
      let publishTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        const settings = await readSettings();
        mode = scanMode;
        controller.signal.throwIfAborted();
        const projects = await projectStore.listLocalRootPaths();
        controller.signal.throwIfAborted();
        const issues: string[] = [];
        const trashedPaths = (await disposal.list()).paths;
        const builtinRoots: string[] = [];
        const canonicalHome = await realpath(homeDir).catch(() => resolve(homeDir));
        for (const candidate of builtinCandidates) {
          controller.signal.throwIfAborted();
          try {
            if ((await stat(candidate)).isDirectory()) {
              const canonical = await realpath(candidate);
              if (isWithin(canonical, canonicalHome)) {
                issues.push(`${candidate}: This automatic location resolves to Home or its parent. Add a narrower location.`);
              } else builtinRoots.push(canonical);
            }
          } catch (error) {
            if (!isMissingFileError(error)) issues.push(`${candidate}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        const workspaceAliases: Record<string, string> = {};
        const workspaceRoots = new Set(projects);
        const canonicalRoots = async (roots: string[]) => [...new Set(await Promise.all(
          roots.map((root) => realpath(root).then((path) => {
            if (workspaceRoots.has(root) && path !== root) workspaceAliases[root] = path;
            return path;
          }).catch((error) => {
            if (!isMissingFileError(error)) issues.push(`${root}: ${error instanceof Error ? error.message : String(error)}`);
            return resolve(root);
          }))
        ))];
        const configuredRoots = await canonicalRoots(settings.scanRoots);
        const disabled = new Set(settings.disabledBuiltinRoots);
        const enabledBuiltin = builtinRoots.filter(root => !disabled.has(root));
        const savedRoots = await canonicalRoots(projects);
        const scanRoots = [...new Set([...configuredRoots, ...enabledBuiltin, ...savedRoots])];
        const locationInfo = { disabledBuiltinRoots: [...disabled], workspaceRoots: savedRoots };
        const previous = (await inventoryCache.read()).inventory;
        const canonicalDataRoot = await realpath(appDataRoot).catch((error) => {
          if (isMissingFileError(error)) return resolve(appDataRoot);
          throw error;
        });
        controller.signal.throwIfAborted();
        // Persist discovery hints, not authority. Revalidate each anchor inside
        // the configured scope; any change falls back to full discovery.
        const rootStamps = await Promise.all(scanRoots.map(async root => {
          const info = await lstat(root, { bigint: true }).catch(() => undefined);
          return JSON.stringify([root, String(info?.dev), String(info?.ino), String(info?.mtimeNs), String(info?.ctimeNs)]);
        }));
        const index = previous?.discovery;
        const now = Date.now();
        const withTrees = new Set(previous?.entries.filter(row => !row.main).map(row => row.commonDir));
        const known = new Set<string>();
        const locations = await Promise.all(scanRoots.map(async (root, i) => {
          const saved = index?.locations.find(item => item.root === root);
          const anchors = new Map<string, string>();
          let reuse = Boolean(scanMode === "background" && saved?.complete && saved.stamp === rootStamps[i] &&
            now >= saved.at && now - saved.at < 30 * 60_000);
          for (const [common, anchor] of saved?.anchors ?? []) {
            if (!mode && !withTrees.has(common)) continue;
            controller.signal.throwIfAborted();
            try {
              if (!isAbsolute(common) || !isWithin(root, anchor) || isWithin(canonicalDataRoot, anchor) ||
                  await realpath(anchor) !== anchor) { reuse = false; continue; }
              if (join(anchor, ".git") === common) {
                if (!(await lstat(common)).isDirectory()) { reuse = false; continue; }
              } else await linkedAdmin(anchor, common);
              known.add(common);
              if (mode === "background") anchors.set(common, anchor);
            } catch { reuse = false; }
          }
          return { root, stamp: rootStamps[i], at: reuse ? saved!.at : now, anchors,
            reuse, complete: true, visited: new Set<string>() };
        }));
        const entries: WorktreeEntry[] = [];
        const started = new Date().toISOString();
        const found = new Set<string>();
        const repositories = new Set<string>();
        let count = 0;
        const systemGit = await git();
        controller.signal.throwIfAborted();
        // Discovery and inspection share the same process budget, even when
        // running concurrently. User-initiated operations are not queued here.
        const waiting: Array<() => void> = [];
        let permits = INSPECTION_CONCURRENCY;
        const runner: GitCommandRunner = {
          cancelActive: () => systemGit.cancelActive(),
          dispose: () => systemGit.dispose(),
          async run(args, options) {
            if (permits) permits--;
            else await new Promise<void>(resume => waiting.push(resume));
            const began = performance.now();
            try {
              controller.signal.throwIfAborted();
              gitCalls++;
              return await systemGit.run(args, options);
            } finally {
              const ms = Math.round(performance.now() - began);
              if (ms > slowestGitMs) {
                slowestGitMs = ms;
                slowestGit = args.find(arg => ["rev-parse", "status", "worktree", "ls-files", "merge-base", "for-each-ref", "branch", "config"].includes(arg)) ?? "other";
                slowestRepository = createHash("sha256").update(options?.cwd ?? "").digest("hex").slice(0, 10);
              }
              const resume = waiting.shift();
              if (resume) resume();
              else permits++;
            }
          }
        };
        // Discovery produces verified identities independently of slower Git checks.
        // Only the final inventory can replace the cache or remove old rows.
        const prior = new Map(mode === "background" && previous && lastDiscoveryAt === index?.at ? previous.entries.filter(row => known.has(row.commonDir)).map(row => [discoveredKey(row.commonDir, row.path), row]) : []);
        // Share only within this scan. Fresh previews never reuse directory reads.
        const directories = new Map<string, ReturnType<typeof readDirectory>>();
        const readOnce = (path: string) => {
          const priorRead = directories.get(path);
          if (priorRead) return priorRead;
          if (directories.size >= MAX_DIRECTORIES) directories.delete(directories.keys().next().value!);
          const read = readDirectory(path);
          directories.set(path, read);
          return read;
        };
        const updates = new Map<string, WorktreeEntry>();
        const publish = () => {
          clearTimeout(publishTimer);
          publishTimer = undefined;
          if (controller.signal.aborted || !updates.size) return;
          notifyInventory({ scanDelta: true, scannedAt: started, entries: [...updates.values()],
            ...locationInfo, scanRoots, configuredRoots, builtinRoots, workspaceAliases: { ...workspaceAliases }, issues: [], incomplete: true });
          updates.clear();
        };
        // Small bursts fit in one frame. Cap IPC frequency for large repositories.
        let first = true;
        // Give the first visible change one immediate flush, even if another
        // repository already reported an unchanged registration.
        const lastRows = new Map(previous?.entries.map(row => [discoveredKey(row.commonDir, row.path), row]));
        let prioritizeChange = lastRows.size > 0;
        let batchDelay = 12;
        const schedulePublish = () => {
          if (publishTimer) return;
          publishTimer = setTimeout(() => {
            batchDelay = updates.size >= 16 ? Math.min(batchDelay * 2, 64) : 12;
            publish();
          }, batchDelay);
        };
        const offer = measurementQueue.begin(mode === "background", (entry, metrics) => {
          if (controller.signal.aborted) return;
          const key = discoveredKey(entry.commonDir, entry.path);
          const current = disposalEntries.get(key);
          if (!current || current.head !== entry.head) return;
          if (firstSizeMs < 0) firstSizeMs = elapsed();
          const measured = { ...current, ...metrics, measurementPending: false };
          disposalEntries.set(key, measured);
          updates.set(key, measured);
          schedulePublish();
        });
        const report = (entry: WorktreeEntry) => {
          controller.signal.throwIfAborted();
          if (entry.main || !entry.exists && !entry.pathAvailability) return;
          const key = discoveredKey(entry.commonDir, entry.path);
          discovered.add(key);
          const priorRow = disposalEntries.get(key);
          if (priorRow?.measurementPending === false && priorRow.head === entry.head && !entry.inspectionPending) {
            entry = { ...entry, sizeBytes: priorRow.sizeBytes, allocatedBytes: priorRow.allocatedBytes,
              modifiedAt: priorRow.modifiedAt, sourceAt: priorRow.sourceAt, measurementPending: false };
          }
          disposalEntries.set(key, entry);
          offer(entry);
          entry.workspaceSaved = projects.some(folder => isWithin(entry.path, folder));
          updates.set(key, entry);
          const old = lastRows.get(key);
          const changed = prioritizeChange && (!old || old.branch !== entry.branch ||
            old.head !== entry.head || (!entry.inspectionPending && old.state !== entry.state));
          if (changed) prioritizeChange = false;
          if (first || changed) {
            if (first) firstRowMs = elapsed();
            first = false;
            publish();
          } else schedulePublish();
        };
        const pending: Array<() => Promise<void>> = [];
        let next = 0;
        const pump = () => {
          while (!controller.signal.aborted && active.size < INSPECTION_CONCURRENCY && next < pending.length) {
            const task = pending[next++]().catch(error => {
              if (!controller.signal.aborted) controller.abort(error);
            }).finally(() => { active.delete(task); pump(); });
            active.add(task);
          }
        };
        const registeredRoots = new Map<string, string>();
        const enqueueRepository = async (commonDir: string, registered: GitWorktree[]) => {
          repositories.add(commonDir);
          for (const row of registered.slice(1)) registeredRoots.set(resolve(row.path), commonDir);
          const indices: number[] = [];
          const kept = settings.keptRepositories[commonDir];
          for (const registration of registered) {
            controller.signal.throwIfAborted();
            const path = resolve(registration.path);
            if (trashedPaths.has(path)) continue;
            const entry = await inspect(runner, commonDir, registration, registered[0].path,
              settings.kept[keepKey(commonDir, path)], controller.signal, undefined, kept, false, true);
            const index = entries.push(entry) - 1;
            found.add(discoveredKey(commonDir, path));
            report(entry);
            if (entry.inspectionPending) indices.push(index);
          }
          if (!indices.length) return;
          pending.push(async () => {
            let base: WorktreeIntegration;
            try {
              base = await readIntegration(runner, commonDir, settings.integrationRefs[commonDir], controller.signal);
            } catch (error) {
              controller.signal.throwIfAborted();
              issues.push(repositoryDiscoveryIssue(commonDir, error));
              base = { explicit: Boolean(settings.integrationRefs[commonDir]), choices: [] };
            }
            let merged: Set<string> | undefined;
            if (base.head && indices.some(index => {
              const row = entries[index];
              const last = prior.get(discoveredKey(commonDir, row.path));
              return row.branch && (!last || last.head !== row.head || last.integration?.head !== base.head ||
                last.integration?.ref !== base.ref || last.integration?.merged === undefined);
            })) {
              try { merged = await mergedBranches(runner, commonDir, base.head, controller.signal); }
              catch { controller.signal.throwIfAborted(); } // Fall back to per-head merge-base.
            }
            for (const index of indices) {
              pending.push(async () => {
                const row = entries[index];
                const entry = await inspect(runner, commonDir, row, row.repositoryPath,
                  row.keptReason, controller.signal, base, kept, false, false, { previous: prior.get(discoveredKey(commonDir, row.path)), merged, read: readOnce });
                entries[index] = entry;
                report(entry);
              });
            }
          });
          pump();
        };
        const queues = locations.map(location => location.reuse ? [] as string[] : [location.root]);
        const failedRepositories = new Set<string>();
        // Independent discovery lanes prevent one slow Git registration from
        // holding up unrelated repositories. Multiple checkouts share one read.
        const registering = new Map<string, Promise<void>>();
        const register = (commonDir: string) => {
          const existing = registering.get(commonDir);
          if (existing) return existing;
          const request = readRegistration(runner, commonDir, controller.signal)
            .then(rows => enqueueRepository(commonDir, rows))
            .catch(error => {
              controller.signal.throwIfAborted();
              failedRepositories.add(commonDir);
              issues.push(repositoryDiscoveryIssue(commonDir, error));
            });
          registering.set(commonDir, request);
          return request;
        };
        const scheduleDiscovery = async (work: () => Promise<void>) => {
          if (discovery.size >= INSPECTION_CONCURRENCY) await Promise.race(discovery);
          controller.signal.throwIfAborted();
          const task = work().catch(error => controller.abort(error)).finally(() => discovery.delete(task));
          discovery.add(task);
        };
        // Live registrations first, even when other roots need rediscovery.
        // Seed linked checkouts first. Do not enqueue every old main repository
        // ahead of the filesystem walk: discovery can run alongside inspection.
        for (const common of known) {
          if (withTrees.has(common)) await scheduleDiscovery(() => register(common));
        }
        const seedRoots = async (promote: boolean) => {
          for (const [index, root] of scanRoots.entries()) {
            const location = locations[index];
            if (location.reuse !== promote) continue;
            if (promote) {
              location.reuse = false;
              location.at = now;
              queues[index].push(root);
            }
            controller.signal.throwIfAborted();
            try {
              const rootPath = await findRepositoryAncestor(root, controller.signal);
              if (rootPath && resolve(rootPath) !== resolve(root)) {
                const canonical = await realpath(rootPath);
                if (isWithin(canonical, canonicalHome) && !scanRoots.includes(canonical)) {
                  locations[index].complete = false;
                  issues.push(`${root}: The repository root is Home or its parent. Add the repository explicitly to include it.`);
                } else queues[index].push(canonical);
              }
            } catch (error) {
              controller.signal.throwIfAborted();
              locations[index].complete = false;
              issues.push(repositoryDiscoveryIssue(root, error));
            }
          }
        };
        await seedRoots(false);
        for (const common of known) {
          if (mode === "background" && !withTrees.has(common)) await scheduleDiscovery(() => register(common));
        }
        let cursor = 0;
        // Read ahead across roots, but serialize admission to the bounded Git lanes.
        const readCandidate = async (index: number, current: string) => {
          const location = locations[index];
          const { visited } = location;
          if (visited.size > MAX_DIRECTORIES) return;
          try {
            const canonical = await realpath(current);
            controller.signal.throwIfAborted();
            if (isWithin(canonicalDataRoot, canonical) || visited.has(canonical)) return;
            if (disabled.has(canonical) && !scanRoots.includes(canonical)) return;
            count++;
            if (visited.size >= MAX_DIRECTORIES) {
              if (visited.size === MAX_DIRECTORIES) {
                location.complete = false;
                queues[index].length = 0;
                issues.push(`${scanRoots[index]}: Repository discovery reached the directory limit at ${current}. Add a narrower scan location. Registered Worktrees from discovered repositories are already included.`);
                visited.add(canonical);
              }
              return;
            }
            visited.add(canonical);
            return { canonical, current, location, queue: queues[index], directory: await readOnce(canonical) };
          } catch (error) {
            controller.signal.throwIfAborted();
            location.complete = false;
            issues.push(`${current}: ${error instanceof Error ? error.message : String(error)}`);
          }
        };
        let canExpand = locations.some(location => location.reuse);
        while (true) {
          controller.signal.throwIfAborted();
          if (canExpand && !scanMode) {
            canExpand = false;
            await seedRoots(true);
          }
          if (!queues.some(queue => queue.length) && !discovery.size) {
            if (mode === "background" && active.size) { await Promise.race(active); continue; }
            break;
          }
          if (!queues.some(queue => queue.length)) { await Promise.race(discovery); continue; }
          const batch = [];
          while (batch.length < 8 && queues.some(queue => queue.length)) {
            const index = cursor++ % queues.length;
            const current = queues[index].shift();
            if (current) batch.push(readCandidate(index, current));
          }
          for (const result of await Promise.all(batch)) {
            controller.signal.throwIfAborted();
            if (!result) continue;
            const { canonical, current, location, queue, directory } = result;
            const { anchors } = location;
            const descend = () => { for (const child of directory.folders) if (!DISCOVERY_OUTPUTS.has(basename(child))) queue.push(child); };
            if (!directory.git) { descend(); continue; }
            await scheduleDiscovery(async () => {
              try {
                // A verified backlink lets a sibling reuse the repository
                // registration. A moved or replaced checkout needs a fresh lookup.
                let commonDir = registeredRoots.get(canonical);
                if (commonDir) {
                  try { await linkedAdmin(canonical, commonDir); }
                  catch { commonDir = undefined; }
                }
                if (!commonDir) {
                  const result = await readGit(runner, ["rev-parse", "--git-common-dir"], {
                    cwd: canonical, timeoutMs: 8_000, maxOutputBytes: 32_000, signal: controller.signal
                  });
                  commonDir = await realpath(resolve(canonical, result.stdout.trim()));
                }
                if (!anchors.has(commonDir) || commonDir === join(canonical, ".git")) anchors.set(commonDir, canonical);
                await register(commonDir);
                if (!directory.folders.length && !directory.modules) return;
                const nested = await repositoryDiscoveryDirectories(runner, canonical, controller.signal);
                if (nested.issues.length) location.complete = false;
                issues.push(...nested.issues);
                queue.push(...nested.paths);
              } catch (error) {
                controller.signal.throwIfAborted();
                location.complete = false;
                issues.push(repositoryDiscoveryIssue(current, error));
                descend();
              }
            });
          }
        }
        controller.signal.throwIfAborted();
        discoverySealed = mode === "background";
        await Promise.all(discovery);
        const discoveryMs = elapsed();
        while (active.size) await Promise.all([...active]);
        controller.signal.throwIfAborted();
        discovered.clear();
        for (const key of found) discovered.add(key);
        // Missing Git registration is not proof that the working directory is gone.
        // Retained folders require a new explicit directory-identity confirmation.
        const inspectedPaths = new Set(entries.map((entry) => entry.path));
        if (previous && JSON.stringify([...scanRoots].sort()) === JSON.stringify([...previous.scanRoots].sort())) {
          for (const entry of previous.entries) {
            if (!entry.main && !trashedPaths.has(entry.path) && !inspectedPaths.has(entry.path)) {
              const info = await lstat(entry.path).catch((error) => { if (isMissingFileError(error)) return undefined; return null; });
              if (info === undefined || info && !info.isDirectory()) continue;
              const message = repositories.has(entry.commonDir) ? "Git registration is unavailable; the folder can still be cleaned up." : "Could not refresh this repository; showing the last known state.";
              entries.push({ ...entry, exists: Boolean(info), pathAvailability: info ? undefined : "unknown", state: "unavailable", cleanupReviewAvailable: false,
                manualReviewAvailable: false,
                reasonDetails: [...(entry.reasonDetails ?? entry.reasons.map((message) => ({ message }))), { message }],
                reasons: [...new Set([...entry.reasons, message])] });
              inspectedPaths.add(entry.path);
            }
          }
        }
        for (const entry of entries) entry.workspaceSaved = projects.some((folder) => isWithin(entry.path, folder));
        const presentEntries = entries.filter((entry) => entry.exists || entry.pathAvailability === "unknown");
        const visiblePaths = new Set(presentEntries.map((entry) => entry.path));
        for (const path of measurements.keys()) if (!visiblePaths.has(path)) measurements.delete(path);
        lastDiscoveryAt = Date.now();
        const result = measurementQueue.prepare({
          ...locationInfo,
          discovery: { at: lastDiscoveryAt, locations: locations.map(({ root, stamp, at, complete, anchors }) => ({
            root, stamp, at, anchors: [...anchors],
            complete: complete && ![...anchors.keys()].some(common => failedRepositories.has(common))
          })) },
          scanRoots, configuredRoots, builtinRoots: [...new Set(builtinRoots)], entries: presentEntries, issues,
          ...(Object.keys(workspaceAliases).length ? { workspaceAliases } : {}),
          incomplete: issues.length > 0,
          scannedAt: new Date().toISOString()
        }, scanMode === "background");
        recordScan?.("inventory-ready", {
          mode: scanMode ?? "manual", directoryCount: count, repositoryCount: repositories.size,
          locations: locations.length, reusedLocations: locations.filter(location => location.reuse).length,
          gitCalls, firstRowMs, firstSizeMs, discoveryMs, inventoryMs: elapsed(), slowestGitMs,
          slowestGit, slowestRepository, pendingSizes: result.entries.filter(entry => entry.measurementPending).length,
          issues: issues.length
        });
        return result;
      } catch (error) {
        controller.signal.throwIfAborted();
        throw error;
      } finally {
        clearTimeout(publishTimer);
        if (active.size || discovery.size) {
          controller.abort();
          await Promise.allSettled([...discovery, ...active]);
        }
        if (scanController === controller) scanController = undefined;
      }
    },
    cancelScan: () => scanController?.abort(new WorktreeScanCancelledError()),
    preview: async (commonDir, path, allowDirty, mode) => {
      if (!mode) return preview(commonDir, path, allowDirty);
      if (!await isKnownCandidate(commonDir, path)) throw new Error("Refresh Worktrees before cleanup");
      const impact = workspaceImpactRoots();
      return { ...await disposal.preview(commonDir, path, mode), ...workspaceImpact(path, await impact) };
    },
    previewTrashDeletion: disposal.previewTrash,
    previewBatch: async (items, progress) => {
      if (items.length > 1000) throw new Error("Too many Worktrees selected");
      const contexts = new Map<string, ReturnType<typeof readRepository>>();
      const impact = items.some((item) => item.mode) ? workspaceImpactRoots() : undefined;
      let savedRoots: Promise<string[]> | undefined;
      const results: WorktreeCleanupPreparation[] = new Array(items.length);
      let cursor = 0, completed = 0;
      await Promise.all(Array.from({ length: Math.min(2, items.length) }, async () => {
        while (cursor < items.length) {
          const index = cursor++, item = items[index];
          try {
            if (!await isKnownCandidate(item.commonDir, item.path)) throw new Error("Refresh Worktrees before cleanup");
            if (item.mode) {
              results[index] = { path: item.path, preview: { ...await disposal.preview(item.commonDir, item.path, item.mode), ...workspaceImpact(item.path, await impact) } };
            } else {
              let context = contexts.get(item.commonDir);
              if (!context) { context = readRepository(item.commonDir); contexts.set(item.commonDir, context); }
              savedRoots ??= projectStore.listLocalRootPaths();
              results[index] = { path: item.path, preview: await preview(item.commonDir, item.path, item.allowDirty, await context, await savedRoots) };
            }
          } catch (cause) { results[index] = { path: item.path, error: cause instanceof Error ? cause.message : String(cause) }; }
          ++completed;
          try { Promise.resolve(progress?.(completed, item.path, structuredClone(results[index]))).catch(() => undefined); }
          catch { /* Feedback is best effort. */ }
        }
      }));
      return results;
    },
    remove: async (preview, progress, signal, onDiagnostic) => {
      const report = (phase: WorktreeOperationPhase, fileProgress?: WorktreeFileProgress) => {
        try { Promise.resolve(progress?.(phase, fileProgress)).catch(() => undefined); }
        catch { /* Feedback is best effort. */ }
      };
      if (preview.mode) return disposal.remove(preview, report, signal, onDiagnostic);
      report("preparing");
      const issued = issuedPreviews.get(preview.previewId);
      issuedPreviews.delete(preview.previewId);
      if (!issued || issued.commonDir !== preview.entry.commonDir || issued.path !== preview.entry.path ||
          issued.fingerprint !== preview.fingerprint || issued.forceRequired !== preview.forceRequired ||
          preview.fingerprintScope !== "git-and-selected-paths" ||
          !preview.gitFingerprint || reviewFingerprint(preview.entry, preview.gitFingerprint) !== issued.reviewHash ||
          preview.backupRequired !== issued.backupRequired ||
          Date.now() - issued.issuedAt > 10 * 60_000) {
        throw new Error("Cleanup review expired. Review this worktree again.");
      }
      const fresh = await findEntry(preview.entry.commonDir, preview.entry.path);
      const gitState = await readWorktreeGitState(await git(), fresh.path);
      await assertLinkedGitDirectory(fresh.commonDir, fresh.path, gitState.gitDir);
      if (reviewFingerprint(fresh, gitState.fingerprint) !== issued.reviewHash) {
        throw new Error("Worktree changed after review. Refresh and review it again.");
      }
      if ((!fresh.cleanupReviewAvailable && !(issued.manualAuthorized && fresh.manualReviewAvailable)) ||
          !fresh.manualReviewAvailable || fresh.keptReason ||
          Boolean(fresh.changes.length || fresh.ignored.length || fresh.pausedOperations?.length) !== preview.forceRequired ||
          Boolean(fresh.localContentUncertain) !== Boolean(preview.entry.localContentUncertain) ||
          fresh.headNeedsProtection !== preview.entry.headNeedsProtection ||
          fresh.head !== preview.entry.head ||
          fresh.branch !== preview.entry.branch || fresh.repositoryPath !== preview.entry.repositoryPath) {
        throw new Error("Worktree changed after review. Refresh and review it again.");
      }
      const fingerprint = await fingerprintWorktreeTree(fresh.path, { progress: progress ? (value) => report("preparing", value) : undefined });
      // The preview authorized Git state and bounded path signatures, not whole
      // content equality. This exact snapshot includes the newest folder bytes.
      const record: WorktreeRecoveryRecord = {
        id: randomUUID(), path: fresh.path, repositoryPath: fresh.repositoryPath,
        head: fresh.head!, branch: fresh.branch, createdAt: new Date().toISOString(),
        status: "prepared", sourceHash: fingerprint.hash, sourceSizeBytes: fingerprint.sizeBytes,
        sourceGitFingerprint: gitState.fingerprint
      };
      const backup = backupPath(record.id);
      const runner = await git();
      if (issued.backupRequired) {
        report("backing-up");
        await mkdir(dirname(backup), { recursive: true, mode: 0o700 });
        const backupHash = await copyWorktreeVerified(fresh.path, backup, fingerprint.hash,
          progress ? (value) => report("backing-up", value) : undefined);
        if (backupHash !== fingerprint.hash) throw new Error("Worktree changed while backup was created");
        record.backupHash = backupHash;
        const gitDirOutput = await runner.run(["rev-parse", "--git-dir"], {
          cwd: fresh.path, timeoutMs: 8_000, maxOutputBytes: 32_000
        });
        const indexPath = resolve(fresh.path, gitDirOutput.stdout.trim(), "index");
        if (await pathExists(indexPath)) {
          record.indexHash = await copyPathVerified(indexPath, join(recoveryRoot, record.id, "index"), {
            recursive: false
          });
        }
        if ((record.indexHash ?? null) !== gitState.index) throw new Error("Worktree changed while its staged-state backup was created");
        record.operationHash = await backupOperationMetadata(gitState.gitDir, join(recoveryRoot, record.id, "operation"));
        record.gitStatusHash = createHash("sha256").update(gitState.status).digest("hex");
      }
      const mainBefore = await readMainGitState(runner, fresh.repositoryPath);
      const refsBefore = await readRepositoryRefs(runner, fresh.repositoryPath);
      record.protectedRef = `refs/agentenv/worktree-recovery/${record.id}`;
      await runner.run(["update-ref", record.protectedRef, record.head], {
        cwd: fresh.repositoryPath, timeoutMs: 8_000, maxOutputBytes: 100_000
      });
      record.protectedRefs = [];
      const recoveryObjects = issued.backupRequired
        ? await operationRecoveryObjects(runner, fresh.path, join(recoveryRoot, record.id, "operation"), record.head,
          (reference) => (record.unavailableOperationObjects ??= []).push(reference)) : [];
      for (const [index, object] of recoveryObjects.entries()) {
        const ref = `refs/agentenv/worktree-recovery/${record.id}-objects/${index}`;
        await runner.run(["update-ref", ref, object], { cwd: fresh.repositoryPath, timeoutMs: 8_000, maxOutputBytes: 100_000 });
        const verified = await runner.run(["rev-parse", "--verify", ref], { cwd: fresh.repositoryPath, timeoutMs: 8_000, maxOutputBytes: 32_000 });
        if (verified.stdout.trim() !== object) throw new Error("Git recovery reference could not be verified; nothing was removed");
        record.protectedRefs.push({ ref, object });
      }
      if ((await runner.run(["rev-parse", "--verify", record.protectedRef], {
        cwd: fresh.repositoryPath, timeoutMs: 8_000, maxOutputBytes: 32_000
      })).stdout.trim() !== record.head) throw new Error("Git recovery reference could not be verified; nothing was removed");
      await saveRecovery(record);
      report("removing");
      if (await hashWorktreeTree(fresh.path, { step: "verifying-source",
        progress: progress ? (value) => report("removing", value) : undefined }) !== fingerprint.hash) {
        throw new Error("Worktree changed after backup. Refresh and review it again.");
      }
      const finalEntry = await findEntry(fresh.commonDir, fresh.path);
      const finalGitState = await readWorktreeGitState(runner, fresh.path);
      if (!finalEntry.manualReviewAvailable || finalEntry.keptReason ||
          (record.operationHash && record.operationHash !== await operationMetadataHash(finalGitState.gitDir)) ||
          reviewFingerprint({ ...finalEntry, headNeedsProtection: fresh.headNeedsProtection }, finalGitState.fingerprint) !== issued.reviewHash) {
        throw new Error("Worktree changed after backup. Refresh and review it again.");
      }
      try {
        await assertNoWorktreeWriter(finalGitState.gitDir);
        await runner.run(["-c", "core.fsmonitor=false", "worktree", "remove", ...(preview.forceRequired ? ["--force"] : []), "--", fresh.path], {
          cwd: fresh.repositoryPath, timeoutMs: 60_000, maxOutputBytes: 1_000_000
        });
      } catch (error) {
        const [registered, stillExists, sameContent] = await Promise.all([
          readRegistration(runner, fresh.commonDir)
            .then((items) => items.some((item) => resolve(item.path) === fresh.path), () => false),
          lstat(fresh.path).then(() => true, () => false),
          hashWorktreeTree(fresh.path).then((hash) => hash === fingerprint.hash, () => false)
        ]);
        const sameGit = registered && stillExists && await readWorktreeGitState(runner, fresh.path)
          .then(async (state) => state.fingerprint === finalGitState.fingerprint &&
            (!record.operationHash || await operationMetadataHash(state.gitDir) === record.operationHash), () => false);
        if (registered && stillExists && sameContent && sameGit) {
          await saveRecovery({ ...record, status: "unchanged" });
          await rm(join(recoveryRoot, record.id), { recursive: true, force: true });
          if (record.protectedRef) {
            await runner.run(["update-ref", "-d", record.protectedRef, record.head], {
              cwd: fresh.repositoryPath, timeoutMs: 8_000, maxOutputBytes: 100_000
            });
          }
          for (const { ref, object } of record.protectedRefs ?? []) {
            await runner.run(["update-ref", "-d", ref, object], { cwd: fresh.repositoryPath, timeoutMs: 8_000, maxOutputBytes: 100_000 });
          }
          throw new Error(`Git could not remove this worktree; the original directory is unchanged. ${error instanceof Error ? error.message : String(error)}`);
        }
        throw new Error(`Worktree removal needs recovery. Open Worktree recovery before retrying. ${error instanceof Error ? error.message : String(error)}`);
      }
      const remaining = await readRegistration(runner, fresh.commonDir);
      report("verifying");
      if (remaining.some((item) => resolve(item.path) === fresh.path) ||
          await lstat(fresh.path).then(() => true, (error) => !isMissingFileError(error))) {
        throw new Error("Worktree removal needs recovery: verify the directory and Git registration");
      }
      const verificationWarnings: string[] = [];
      try {
        if ((await readMainGitState(runner, fresh.repositoryPath)).fingerprint !== mainBefore.fingerprint ||
            await readRepositoryRefs(runner, fresh.repositoryPath) !== refsBefore) {
          verificationWarnings.push("Worktree removed, but the main Git status or branch references changed during cleanup. Review this repository before continuing; the recovery point is retained.");
        }
        const stale = await readGit(runner, ["worktree", "prune", "--dry-run", "--verbose"], { cwd: fresh.repositoryPath, timeoutMs: 8_000, maxOutputBytes: 100_000 });
        if ((stale.stdout + stale.stderr).trim()) verificationWarnings.push("Git reports stale Worktree registrations. Review them separately; no registrations were pruned.");
      } catch {
        verificationWarnings.push("Worktree removed, but repository verification could not finish. Review this repository before continuing; the recovery point is retained.");
      }
      const completed = { ...record, status: "removed" as const, reclaimedSizeBytes: record.backupHash ? 0 : record.sourceSizeBytes,
        ...(verificationWarnings.length ? { verificationWarnings } : {}) };
      await saveRecovery(completed);
      return completed;
    },
    listRecovery: async (scope) => {
      const trash = await disposal.list();
      if (scope === "trash") return { records: trash.records.filter((item) => item.retainedPath || item.mode === "trash"), issues: trash.issues };
      try {
        const files = (await readdir(recoveryRoot)).filter((name) => /^[0-9a-f-]{36}\.json$/.test(name));
        const results = await Promise.allSettled(files.map((name) => readRecovery(name.slice(0, -5))));
        const issues: string[] = [];
        const records: WorktreeRecoveryRecord[] = [];
        for (const [index, result] of results.entries()) {
          if (result.status === "rejected") {
            issues.push(`${files[index]}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
            continue;
          }
          let record = result.value;
          if (record.status === "prepared") {
            try {
              const runner = await git();
              const registration = await readRegistration(runner, record.repositoryPath);
              const registered = registration.some((item) => resolve(item.path) === record.path);
              const exists = await pathExists(record.path);
              if (!registered && !exists) {
                record = { ...record, status: "removed", reclaimedSizeBytes: record.backupHash ? 0 : record.sourceSizeBytes };
                await saveRecovery(record);
              } else if (registered && exists && record.sourceHash &&
                         await hashWorktreeTree(record.path) === record.sourceHash &&
                         (!record.sourceGitFingerprint || (await readWorktreeGitState(runner, record.path)).fingerprint === record.sourceGitFingerprint)) {
                record = { ...record, status: "unchanged" };
                await saveRecovery(record);
              }
            } catch (error) {
              issues.push(`${record.path}: ${error instanceof Error ? error.message : String(error)}`);
            }
          }
          records.push(record);
        }
        return {
          records: [...trash.records, ...records].sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
          issues: [...trash.issues, ...issues]
        };
      } catch (error) {
        if (isMissingFileError(error)) return { records: trash.records, issues: trash.issues };
        throw error;
      }
    },
    restore: async (id) => {
      if (await disposal.owns(id)) return disposal.restore(id);
      let record = await readRecovery(id);
      if (record.status === "restored") return record;
      if (record.status === "unchanged") throw new Error("This worktree was not removed; the original directory is still present");
      if (record.status === "prepared") throw new Error("Cleanup is incomplete. Check the original directory and Git registration before restoring.");
      const backup = backupPath(record.id);
      if (record.backupHash && await hashWorktreeTree(backup) !== record.backupHash) {
        throw new Error("Worktree recovery copy failed its integrity check");
      }
      if (record.indexHash &&
          await hashRequiredPathEntry(join(recoveryRoot, id, "index")) !== record.indexHash) {
        throw new Error("Worktree staged-state recovery copy failed its integrity check");
      }
      const operation = join(recoveryRoot, id, "operation");
      if (record.operationHash && await operationMetadataHash(operation) !== record.operationHash) {
        throw new Error("Worktree operation-state recovery copy failed its integrity check");
      }
      const runner = await git();
      const registration = await readRegistration(runner, record.repositoryPath);
      if (resolve(registration[0].path) === resolve(record.path) || resolve(record.repositoryPath) === resolve(record.path)) {
        throw new Error("Recovery cannot overwrite the main working tree");
      }
      let isRegistered = registration.some((item) => resolve(item.path) === record.path);
      let exists = await pathExists(record.path);
      const commonDir = resolve(record.repositoryPath, (await readGit(runner, ["rev-parse", "--git-common-dir"], {
        cwd: record.repositoryPath, timeoutMs: 8_000, maxOutputBytes: 32_000
      })).stdout.trim());
      const readRestoreGitDir = async () => {
        if (!record.restoreRegistration) throw new Error("Recovery Git registration identity is unverified; nothing was overwritten");
        await assertRestoreRegistration(record.restoreRegistration, commonDir, record.path);
        return record.restoreRegistration.gitDir;
      };
      const checkpoint = async () => {
        const gitDir = await readRestoreGitDir();
        record = { ...record, restoreAttemptHash: await hashWorktreeTree(record.path),
          restoreAttemptGitHash: await recoveryGitStateHash(gitDir) };
        await readRestoreGitDir();
        await saveRecovery(record);
      };
      if (exists && isRegistered && record.status === "restoring" &&
          (!record.restoreRegistration || record.legacyCheckoutMigration)) {
        if (!record.restoreAttemptHash || await hashWorktreeTree(record.path) !== record.restoreAttemptHash) {
          throw new Error("Legacy recovery checkout changed; nothing was overwritten");
        }
        const state = await readWorktreeGitState(runner, record.path);
        const flags = await readGit(runner, ["ls-files", "-v", "-z"], {
          cwd: record.path, timeoutMs: 8_000, maxOutputBytes: 4_000_000
        });
        if (state.head !== record.head || state.status || flags.stdout.split("\0").some((line) => /^[a-zS] /.test(line))) {
          throw new Error("Legacy recovery checkout or index contains unverified changes; nothing was overwritten");
        }
        for (const name of await readdir(state.gitDir)) {
          if (["HEAD", "index", "gitdir", "commondir", "logs"].includes(name)) continue;
          if (name === "refs" && (await lstat(join(state.gitDir, name))).isDirectory() &&
              (await readdir(join(state.gitDir, name))).length === 0) continue;
          if (name === "ORIG_HEAD" && (await readFile(join(state.gitDir, name), "utf8")).trim() === record.head) continue;
          throw new Error(`Legacy recovery Git metadata contains unverified changes (${name}); nothing was overwritten`);
        }
        if (!record.restoreRegistration) record = { ...record,
          restoreRegistration: await readLinkedRegistrationIdentity(commonDir, record.path, state.gitDir) };
        const gitDir = await readRestoreGitDir();
        if (record.restoreAttemptGitHash && await recoveryGitStateHash(gitDir) !== record.restoreAttemptGitHash) {
          throw new Error("Legacy recovery Git state changed; nothing was overwritten");
        }
        // Preserve the entire verified legacy checkout and admin directory before
        // replacing the pristine placeholder via Git, never by overwriting it.
        const legacyRoot = join(recoveryRoot, id, "legacy-checkout");
        await mkdir(legacyRoot, { recursive: true, mode: 0o700 });
        const adminHash = await hashRequiredPathEntry(gitDir);
        await copyRecoveryPathExclusive(record.path, join(legacyRoot, "files"));
        await copyRecoveryPathExclusive(gitDir, join(legacyRoot, "git"));
        if (await hashWorktreeTree(record.path) !== record.restoreAttemptHash ||
            await hashWorktreeTree(join(legacyRoot, "files")) !== record.restoreAttemptHash ||
            await hashRequiredPathEntry(gitDir) !== adminHash ||
            await hashRequiredPathEntry(join(legacyRoot, "git")) !== adminHash) {
          throw new Error("Legacy recovery checkout changed during migration; nothing was removed");
        }
        await checkpoint();
        record = { ...record, legacyCheckoutMigration: true };
        await saveRecovery(record);
        await assertNoWorktreeWriter(await readRestoreGitDir());
        await runner.run(["-c", "core.fsmonitor=false", "worktree", "remove", "--", record.path], {
          cwd: record.repositoryPath, timeoutMs: 60_000, maxOutputBytes: 1_000_000
        });
        if (await pathExists(record.path) || (await readRegistration(runner, record.repositoryPath))
          .some((item) => resolve(item.path) === record.path)) {
          throw new Error("Legacy recovery migration is incomplete; preserved checkout remains available");
        }
        exists = false;
        isRegistered = false;
      }
      if (exists || isRegistered) {
        if (record.status !== "restoring" || !record.restoreAttemptHash || !exists || !isRegistered ||
            await hashWorktreeTree(record.path) !== record.restoreAttemptHash) {
          throw new Error("The recovery path contains unverified files or Git registration. Nothing was overwritten; inspect it before retrying.");
        }
        if (record.restoreAttemptGitHash &&
            await recoveryGitStateHash(await readRestoreGitDir()) !== record.restoreAttemptGitHash) {
          throw new Error("The recovery Git state contains unverified files. Nothing was overwritten; inspect it before retrying.");
        }
        await assertNoWorktreeWriter(await readRestoreGitDir());
        const currentHead = await runner.run(["rev-parse", "HEAD"], {
          cwd: record.path, timeoutMs: 8_000, maxOutputBytes: 100_000
        });
        if (currentHead.stdout.trim() !== record.head) {
          throw new Error("The recovery worktree changed commit. Nothing was overwritten; inspect it before retrying.");
        }
      } else {
        record = { ...record, status: "restoring", restoreAttemptHash: undefined, restoreAttemptGitHash: undefined,
          restoreRegistration: undefined, legacyCheckoutMigration: undefined };
        await saveRecovery(record);
        const adminBefore = await worktreeAdminIdentities(commonDir);
        try {
          let useBranch = false;
          if (record.branch) {
            const currentBranch = await runner.run(["rev-parse", "--verify", `refs/heads/${record.branch}`], {
              cwd: record.repositoryPath, timeoutMs: 8_000, maxOutputBytes: 100_000
            }).then((result) => result.stdout.trim(), () => undefined);
            useBranch = currentBranch === record.head;
          }
          await runner.run(["worktree", "add", ...(record.backupHash ? ["--no-checkout"] : []), ...(useBranch ? [] : ["--detach"]),
            record.path, useBranch ? record.branch! : record.head], {
            cwd: record.repositoryPath, timeoutMs: 60_000, maxOutputBytes: 1_000_000
          });
          record = { ...record, restoreRegistration: await pinRestoreRegistration(commonDir, record.path, adminBefore) };
          await checkpoint();
        } catch (error) {
          if (await pathExists(record.path)) {
            const current = await readRegistration(runner, record.repositoryPath);
            if (current.some((item) => resolve(item.path) === record.path)) {
              // An interrupted no-checkout add owns only its .git link, never
              // adopt arbitrary files another writer put in the new directory.
              if (!record.backupHash || (await readdir(record.path)).every((name) => name === ".git")) {
                if (!record.restoreRegistration) record = { ...record,
                  restoreRegistration: await pinRestoreRegistration(commonDir, record.path, adminBefore) };
                await checkpoint();
              }
            }
          }
          throw error;
        }
      }
      try {
        if (record.backupHash) {
          await assertNoWorktreeWriter(await readRestoreGitDir());
          for (const file of await readdir(backup)) {
            if (file === ".git") continue;
            await copyRecoveryPathExclusive(join(backup, file), join(record.path, file));
          }
          if (await hashWorktreeTree(record.path, { omitGitFile: true }) !== await hashWorktreeTree(backup, { omitGitFile: true }) ||
              record.restoreAttemptGitHash !== await recoveryGitStateHash(await readRestoreGitDir())) {
            throw new Error("The recovery path contains unverified files or Git state. Nothing was overwritten.");
          }
          await checkpoint();
        }
        if (record.indexHash) {
          const gitDirOutput = await runner.run(["rev-parse", "--git-dir"], {
            cwd: record.path, timeoutMs: 8_000, maxOutputBytes: 32_000
          });
          const gitDir = await readRestoreGitDir();
          if (await realpath(resolve(record.path, gitDirOutput.stdout.trim())) !== gitDir) {
            throw new Error("Recovery Git registration identity changed; nothing was overwritten");
          }
          await assertNoWorktreeWriter(gitDir);
          await copyRecoveryPathExclusive(join(recoveryRoot, id, "index"), join(gitDir, "index"));
          await checkpoint();
        }
        if (record.operationHash) {
          const gitDir = await readRestoreGitDir();
          await assertNoWorktreeWriter(gitDir);
          for (const name of await readdir(operation)) {
            await readRestoreGitDir();
            await copyRecoveryPathExclusive(join(operation, name), join(gitDir, name));
          }
          if (await operationMetadataHash(gitDir) !== record.operationHash) {
            throw new Error("Restored Git operation state does not match the recovery point");
          }
          await checkpoint();
        }
        if (record.backupHash) {
          if (await hashWorktreeTree(record.path, { omitGitFile: true }) !==
              await hashWorktreeTree(backup, { omitGitFile: true })) {
            throw new Error("Restored files need review. The recovery copy remains available.");
          }
        } else {
          const restoredHead = await runner.run(["rev-parse", "HEAD"], {
            cwd: record.path, timeoutMs: 8_000, maxOutputBytes: 100_000
          });
          if (restoredHead.stdout.trim() !== record.head) {
            throw new Error("Restored Git commit does not match the recovery point");
          }
        }
        const restoredState = await readWorktreeGitState(runner, record.path);
        await readRestoreGitDir();
        if (restoredState.head !== record.head || (record.indexHash && restoredState.index !== record.indexHash) ||
            (record.gitStatusHash && createHash("sha256").update(restoredState.status).digest("hex") !== record.gitStatusHash)) {
          throw new Error("Restored Git state does not match the recovery point");
        }
      } catch (error) {
        // Only completed phases advance the journal (bounded full-tree passes).
        // A crash inside a copy phase may require manual recovery; all payloads
        // stay protected, and unjournaled partial files are never overwritten.
        throw error;
      }
      const restored = { ...record, status: "restored" as const, restoreAttemptHash: undefined, restoreAttemptGitHash: undefined };
      await saveRecovery(restored);
      return restored;
    }
  };
  const scan = service.inventory;
  service.inventory = (mode) => {
    if (disposed) return Promise.reject(new WorktreeScanCancelledError());
    if (scanPromise) {
      if (!mode && scanMode === "background") {
        // Expand the running discovery in place. Only a sealed partial result
        // (already being persisted) needs a follow-up full scan.
        if (discoverySealed) return scanPromise.then(() => service.inventory());
        scanMode = undefined;
      }
      return scanPromise;
    }
    discoverySealed = false;
    scanMode = mode;
    measurementQueue.cancel();
    inventoryCache.markStale();
    scanPromise = (async () => {
      try {
        const result = await scan(mode);
        await inventoryCache.save(result);
        // From here the canonical inventory also receives late disk measurements.
        disposalEntries.clear();
        retainedInventory = undefined;
        measuringSince = performance.now();
        if (!disposed) measurementQueue.start(result);
        return result;
      } catch (error) {
        measurementQueue.cancel();
        throw error;
      } finally { scanPromise = undefined; }
    })();
    return scanPromise;
  };
  const guard = <A extends unknown[], R>(operation: (...args: A) => Promise<R>, keepDisplay = false) => async (...args: A) => {
    measurementQueue.cancel();
    service.cancelScan();
    await scanPromise?.catch(() => undefined);
    await inventoryCache.invalidate(keepDisplay);
    if (keepDisplay) {
      const cached = await inventoryCache.read();
      if (cached.inventory) notifyInventory(cached.inventory);
    }
    if (!keepDisplay) {
      measurements.clear();
      measurementQueue.clear();
      lastDiscoveryAt = 0;
    }
    return operation(...args);
  };
  service.addScanRoot = guard(service.addScanRoot);
  service.setBuiltinRoot = guard(service.setBuiltinRoot);
  service.removeScanRoot = guard(service.removeScanRoot);
  service.setKeep = guard(service.setKeep, true);
  service.setRepositoryKeep = guard(service.setRepositoryKeep, true);
  service.setIntegrationRef = guard(service.setIntegrationRef, true);
  service.remove = guard(service.remove);
  service.restore = guard(service.restore);
  service.trashArtifact = guard(service.trashArtifact);
  return service;
};
