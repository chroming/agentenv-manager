import type { Dirent } from "node:fs";
import { lstat, mkdir, readdir, readFile, readlink, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { SafeIdSchema } from "../shared/schemas";
import type {
  BackupEntry,
  BackupManifest,
  ManagedBackupFile,
  SkillCleanupBackupSummary,
  TargetPaths
} from "../shared/types";
import { writeAtomic } from "./fileUtils";
import { restoreBackupWithSafety } from "./backupRestore";
import { createBackupStore } from "./backupStore";
import {
  copyPathVerified,
  hashPathEntry,
  syncPathTree
} from "./filesystemIntegrity";
import type { AgentEnvPaths } from "./paths";
import { canonicalPathKey, isPathInside, pathsEqual } from "./platformPaths";

export interface SkillCleanupBackupManifest {
  formatVersion: 2;
  id: string;
  libraryId: string;
  libraryCreated: boolean;
  libraryRemoved?: boolean;
  libraryBackupPath?: string;
  createdAt: string;
  operation?: "cleanup" | "remove" | "retire" | "update" | "merge";
  status: "prepared" | "complete" | "rolled-back" | "rollback-prepared" | "restored" | "recovery-required";
  recoveryError?: string;
  safetyBackupId?: string;
  libraryBackupHash?: string;
  expectedPaths: Array<{ path: string; sha256?: string }>;
  mutationHashes?: Array<{ path: string; sha256?: string }>;
  entries: Array<{ sourcePath: string; backupPath: string; sha256: string }>;
}

export interface SkillCleanupRecoveryResult {
  recoveredIds: string[];
  recoveryRequiredIds: string[];
}

interface SkillCleanupBackupStoreOptions {
  paths: AgentEnvPaths;
  resolveLibraryDir: () => Promise<string>;
  targetPathsProvider: () => TargetPaths[] | Promise<TargetPaths[]>;
}

class UnsupportedLegacyCleanupBackupError extends Error {}

export type CleanupPathClaimer = ((...sourcePaths: string[]) => Promise<void>) & {
  readonly claimedPaths: ReadonlySet<string>;
  readonly mutationHashes: ReadonlyMap<string, string | undefined>;
  recordMutation(...sourcePaths: string[]): Promise<void>;
  findUnrecordedChanges(): Promise<string[]>;
};

export const createSkillCleanupBackupStore = ({
  paths,
  resolveLibraryDir,
  targetPathsProvider
}: SkillCleanupBackupStoreOptions) => {
  const cleanupBackupRoot = () => join(paths.backupsDir, "skill-cleanup");
  const mutationTrackerByManifest = new WeakMap<SkillCleanupBackupManifest, CleanupPathClaimer>();
  const safetyBackupStore = createBackupStore(paths);
  const invalidBackupWarnings = new Set<string>();

  const writeCleanupManifest = async (manifest: SkillCleanupBackupManifest) => {
    const backupDir = join(cleanupBackupRoot(), manifest.id);
    await writeAtomic(
      join(backupDir, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`
    );
    await syncPathTree(backupDir);
  };

  const copyCleanupEntry = async (
    entries: SkillCleanupBackupManifest["entries"],
    sourcePath: string,
    backupPath: string
  ) => {
    await mkdir(dirname(backupPath), { recursive: true });
    const sha256 = await copyPathVerified(sourcePath, backupPath, {
      dereference: false,
      recursive: (await lstat(sourcePath)).isDirectory()
    });
    entries.push({ sourcePath, backupPath, sha256 });
  };

  const snapshotCleanupPaths = async (sourcePaths: string[]) =>
    Promise.all(
      [...new Set(sourcePaths.map((path) => resolve(path)))].map(async (path) => ({
        path,
        sha256: await hashPathEntry(path)
      }))
    );

  const createCleanupPathClaimer = (manifest: SkillCleanupBackupManifest) => {
    const expected = new Map(
      manifest.expectedPaths.map((entry) => [resolve(entry.path), entry.sha256])
    );
    const claimed = new Set<string>();
    const mutationHashes = new Map<string, string | undefined>();
    let backupVerified = false;
    const claim = async (...sourcePaths: string[]) => {
      if (!backupVerified) {
        await readCleanupBackup(manifest.id);
        backupVerified = true;
      }
      for (const sourcePath of sourcePaths) {
        const path = resolve(sourcePath);
        if (claimed.has(path)) continue;
        if (!expected.has(path)) {
          throw new Error(`Cleanup transaction did not preserve the path before mutation: ${path}`);
        }
        if (await hashPathEntry(path) !== expected.get(path)) {
          throw new Error(`Cleanup path changed after backup and was not modified: ${path}`);
        }
        claimed.add(path);
      }
    };
    const tracker = Object.assign(claim, {
      claimedPaths: claimed,
      mutationHashes,
      recordMutation: async (...sourcePaths: string[]) => {
        for (const sourcePath of sourcePaths) {
          const path = resolve(sourcePath);
          if (!claimed.has(path)) {
            throw new Error(`Cannot record an unclaimed cleanup mutation: ${path}`);
          }
          mutationHashes.set(path, await hashPathEntry(path));
        }
        manifest.mutationHashes = [...mutationHashes.entries()]
          .map(([path, sha256]) => ({ path, sha256 }))
          .sort((left, right) => left.path.localeCompare(right.path));
        await writeCleanupManifest(manifest);
      },
      findUnrecordedChanges: async () => {
        const changed: string[] = [];
        for (const path of claimed) {
          if (mutationHashes.has(path)) continue;
          try {
            if (await hashPathEntry(path) !== expected.get(path)) changed.push(path);
          } catch {
            changed.push(path);
          }
        }
        return changed;
      }
    }) satisfies CleanupPathClaimer;
    mutationTrackerByManifest.set(manifest, tracker);
    return tracker;
  };

  const setCleanupStatus = async (
    manifest: SkillCleanupBackupManifest,
    status: SkillCleanupBackupManifest["status"],
    details: Pick<SkillCleanupBackupManifest, "recoveryError" | "safetyBackupId"> = {}
  ) => {
    manifest.status = status;
    manifest.recoveryError = details.recoveryError;
    manifest.safetyBackupId = details.safetyBackupId;
    await writeCleanupManifest(manifest);
  };

  const trustedSkillRoots = async (): Promise<string[]> => {
    const targetRoots = (await targetPathsProvider()).flatMap((target) => [
      target.skillsDir,
      ...(target.skillScanDirs ?? []),
      ...(target.skillLocations ?? []).map((location) => location.path)
    ]);
    return [
      await resolveLibraryDir(),
      paths.profilesDir,
      paths.targetStatesDir,
      paths.userSkillsDir,
      ...targetRoots
    ]
      .filter((path): path is string => Boolean(path))
      .map((path) => resolve(path))
      .filter((path, index, roots) => roots.indexOf(path) === index);
  };

  const readCleanupBackup = async (backupId: string, verifyPayload = true) => {
    const safeId = SafeIdSchema.parse(backupId);
    const backupDir = join(cleanupBackupRoot(), safeId);
    const backupStats = await lstat(backupDir);
    if (!backupStats.isDirectory() || backupStats.isSymbolicLink()) {
      throw new Error(`Invalid Skill cleanup backup directory: ${safeId}`);
    }
    const manifestPath = join(backupDir, "manifest.json");
    const manifestStats = await lstat(manifestPath);
    if (!manifestStats.isFile() || manifestStats.isSymbolicLink()) {
      throw new Error(`Invalid Skill cleanup backup manifest: ${safeId}`);
    }
    const manifest = JSON.parse(
      await readFile(manifestPath, "utf8")
    ) as SkillCleanupBackupManifest;
    if (manifest.formatVersion === undefined) {
      throw new UnsupportedLegacyCleanupBackupError(
        `Legacy Skill cleanup backup cannot be restored safely: ${safeId}`
      );
    }
    const safeLibraryId = SafeIdSchema.parse(manifest.libraryId);
    if (
      manifest.formatVersion !== 2 ||
      manifest.id !== safeId ||
      !Array.isArray(manifest.entries) ||
      !Array.isArray(manifest.expectedPaths) ||
      (manifest.mutationHashes !== undefined && !Array.isArray(manifest.mutationHashes)) ||
      !["prepared", "complete", "rolled-back", "rollback-prepared", "restored", "recovery-required"]
        .includes(manifest.status)
    ) {
      throw new Error(`Invalid Skill cleanup backup: ${safeId}`);
    }

    const allowedRoots = await trustedSkillRoots();
    const allowedExactPaths = new Set([
      canonicalPathKey(paths.sharedSkillAreaStatePath),
      ...(manifest.operation === "remove" ? [canonicalPathKey(paths.skillGroupsPath)] : [])
    ]);
    const sourcePathAllowed = (sourcePath: string) =>
      allowedExactPaths.has(canonicalPathKey(sourcePath)) ||
      (manifest.operation === "remove" && basename(sourcePath) === "resources.json" &&
        SafeIdSchema.safeParse(basename(dirname(sourcePath))).success &&
        pathsEqual(dirname(dirname(sourcePath)), paths.profilesDir)) ||
      allowedRoots.some(
        (root) => pathsEqual(dirname(sourcePath), root) && isPathInside(root, sourcePath)
      );
    const backupLocationsRoot = resolve(backupDir, "locations");
    const backupTargetStatesRoot = resolve(backupDir, "target-states");
    const payloadRootsFor = (sourcePath: string) =>
      pathsEqual(dirname(sourcePath), paths.targetStatesDir)
        ? [backupLocationsRoot, backupTargetStatesRoot]
        : [backupLocationsRoot];
    const payloadRoots = new Set<string>();
    for (const entry of manifest.entries) {
      if (typeof entry?.sourcePath !== "string" || typeof entry?.backupPath !== "string") {
        continue;
      }
      const payloadRoot = resolve(dirname(entry.backupPath));
      if (!payloadRootsFor(resolve(entry.sourcePath)).some((root) => pathsEqual(root, payloadRoot))) {
        throw new Error(`Skill cleanup backup contains an unsafe path: ${safeId}`);
      }
      payloadRoots.add(payloadRoot);
    }
    for (const payloadRoot of payloadRoots) {
      const payloadStats = await lstat(payloadRoot);
      if (!payloadStats.isDirectory() || payloadStats.isSymbolicLink()) {
        throw new Error(`Invalid Skill cleanup backup payload directory: ${safeId}`);
      }
    }
    const seenBackupPaths = new Set<string>();
    const seenExpectedPaths = new Set<string>();
    const expectedPathKeys = new Set<string>();
    for (const entry of manifest.expectedPaths) {
      if (
        !entry ||
        typeof entry.path !== "string" ||
        (entry.sha256 !== undefined &&
          (typeof entry.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(entry.sha256)))
      ) {
        throw new Error(`Invalid Skill cleanup expected path: ${safeId}`);
      }
      const sourcePath = resolve(entry.path);
      const sourceAllowed = sourcePathAllowed(sourcePath);
      const key = canonicalPathKey(sourcePath);
      if (!sourceAllowed || seenExpectedPaths.has(key)) {
        throw new Error(`Skill cleanup backup contains an unsafe expected path: ${safeId}`);
      }
      seenExpectedPaths.add(key);
      expectedPathKeys.add(key);
    }
    const seenMutationPaths = new Set<string>();
    for (const mutation of manifest.mutationHashes ?? []) {
      if (
        !mutation ||
        typeof mutation.path !== "string" ||
        (mutation.sha256 !== undefined &&
          (typeof mutation.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(mutation.sha256)))
      ) {
        throw new Error(`Invalid Skill cleanup mutation receipt: ${safeId}`);
      }
      const mutationPath = resolve(mutation.path);
      const key = canonicalPathKey(mutationPath);
      if (!expectedPathKeys.has(key) || seenMutationPaths.has(key)) {
        throw new Error(`Skill cleanup backup contains an unsafe mutation receipt: ${safeId}`);
      }
      seenMutationPaths.add(key);
    }
    for (const entry of manifest.entries) {
      if (
        !entry ||
        typeof entry.sourcePath !== "string" ||
        typeof entry.backupPath !== "string" ||
        typeof entry.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(entry.sha256)
      ) {
        throw new Error(`Invalid Skill cleanup backup entry: ${safeId}`);
      }
      const sourcePath = resolve(entry.sourcePath);
      const backupPath = resolve(entry.backupPath);
      const sourceAllowed = sourcePathAllowed(sourcePath);
      const backupPathKey = canonicalPathKey(backupPath);
      const expected = manifest.expectedPaths.find((item) => pathsEqual(item.path, sourcePath));
      const backupNameMatch = basename(backupPath).match(/^\d+-(.+)$/);
      const sourceName = basename(sourcePath);
      const backupSourceName = backupNameMatch?.[1];
      const nameMatches = backupSourceName === sourceName || (
        sourceName.endsWith(".agentenv-owner.json") &&
        typeof backupSourceName === "string" &&
        new RegExp(
          `^${sourceName.slice(0, -".json".length).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d+\\.json$`
        ).test(backupSourceName)
      );
      const payloadRoot = resolve(dirname(backupPath));
      if (
        !sourceAllowed ||
        expected?.sha256 !== entry.sha256 ||
        !payloadRootsFor(sourcePath).some((root) => pathsEqual(root, payloadRoot)) ||
        !nameMatches ||
        seenBackupPaths.has(backupPathKey) ||
        !isPathInside(payloadRoot, backupPath)
      ) {
        throw new Error(`Skill cleanup backup contains an unsafe path: ${safeId}`);
      }
      if (verifyPayload && await hashPathEntry(backupPath) !== entry.sha256) {
        throw new Error(`Skill cleanup backup failed its integrity check: ${safeId}`);
      }
      seenBackupPaths.add(backupPathKey);
    }
    if (manifest.libraryBackupPath) {
      const libraryRoot = resolve(backupDir, "library");
      const libraryRootStats = await lstat(libraryRoot);
      if (!libraryRootStats.isDirectory() || libraryRootStats.isSymbolicLink()) {
        throw new Error(`Invalid Skill cleanup Library payload directory: ${safeId}`);
      }
      const expected = resolve(libraryRoot, safeLibraryId);
      const targetLibraryPath = resolve(await resolveLibraryDir(), safeLibraryId);
      const expectedTarget = manifest.expectedPaths.find((item) =>
        pathsEqual(item.path, targetLibraryPath)
      );
      if (!pathsEqual(manifest.libraryBackupPath, expected)) {
        throw new Error(`Skill cleanup backup contains an unsafe Library path: ${safeId}`);
      }
      if (
        typeof manifest.libraryBackupHash !== "string" ||
        (verifyPayload && await hashPathEntry(expected) !== manifest.libraryBackupHash) ||
        expectedTarget?.sha256 !== manifest.libraryBackupHash
      ) {
        throw new Error(`Skill cleanup Library backup failed its integrity check: ${safeId}`);
      }
    }
    return { backupDir, manifest };
  };

  const listCleanupBackups = async (id?: string, verifyPayload = true): Promise<SkillCleanupBackupSummary[]> => {
    let entries: Pick<Dirent, "name" | "isDirectory">[];
    try {
      entries = id ? [{ name: SafeIdSchema.parse(id), isDirectory: () => true }] : await readdir(cleanupBackupRoot(), { withFileTypes: true });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        return [];
      }
      throw error;
    }
    const summaries = await Promise.all(
      entries.filter((entry) => entry.isDirectory()).map(async (entry): Promise<SkillCleanupBackupSummary | undefined> => {
        if (!SafeIdSchema.safeParse(entry.name).success) return undefined;
        try {
          const { manifest } = await readCleanupBackup(entry.name, verifyPayload);
          const recoveryRequired =
            manifest.status === "prepared" ||
            manifest.status === "rollback-prepared" ||
            manifest.status === "recovery-required";
          return {
            id: manifest.id,
            libraryId: manifest.libraryId,
            createdAt: manifest.createdAt,
            locationCount: manifest.operation === "update"
              ? 1
              : manifest.entries.filter(
                  (item) =>
                    !item.sourcePath.endsWith(".agentenv-owner.json") &&
                    !pathsEqual(dirname(item.sourcePath), paths.targetStatesDir)
                ).length,
            operation: manifest.operation,
            ...(recoveryRequired ? { recoveryRequired: true } : {}),
            ...(manifest.safetyBackupId ? { safetyBackupId: manifest.safetyBackupId } : {})
          };
        } catch (error) {
          if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
            return undefined;
          }
          if (error instanceof UnsupportedLegacyCleanupBackupError) return undefined;
          const message = error instanceof Error ? error.message : String(error);
          const warning = `${entry.name}: ${message}`;
          if (!invalidBackupWarnings.has(warning)) {
            invalidBackupWarnings.add(warning);
            console.warn(
              `[AgentEnv] Ignoring invalid Skill cleanup backup ${warning}`
            );
          }
          return undefined;
        }
      })
    );
    return summaries
      .filter((item): item is SkillCleanupBackupSummary => Boolean(item))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  };

  const previewCleanupBackup = async (id: string, includeRestoreScope = false): Promise<ManagedBackupFile[]> => {
    const { manifest } = await readCleanupBackup(id);
    if (!includeRestoreScope) {
      return manifest.entries.filter((entry) =>
        !entry.sourcePath.endsWith(".agentenv-owner.json") &&
        !pathsEqual(dirname(entry.sourcePath), paths.targetStatesDir)
      ).map((entry) => ({ kind: "directory", path: entry.sourcePath, state: "saved" }));
    }
    // Match rollback, including paths that were absent before the operation.
    const backup = await cleanupBackupAsManagedBackup(manifest);
    return backup.entries.map((entry) => ({
      kind: entry.kind === "file" || entry.linkType === "file" ? "file" : "directory",
      path: entry.sourcePath,
      state: entry.missing ? "missing" : "saved"
    }));
  };

  const cleanupBackupAsManagedBackup = async (
    manifest: SkillCleanupBackupManifest,
    selectedPaths?: Iterable<string>
  ): Promise<BackupManifest> => {
    const selected = selectedPaths
      ? new Set([...selectedPaths].map((path) => resolve(path)))
      : undefined;
    const selectedPath = (path: string) => !selected || selected.has(resolve(path));
    const payloadBySource = new Map(
      manifest.entries.map((entry) => [resolve(entry.sourcePath), entry.backupPath])
    );
    const targetLibraryDir = join(await resolveLibraryDir(), manifest.libraryId);
    if (manifest.libraryRemoved && manifest.libraryBackupPath) {
      payloadBySource.set(resolve(targetLibraryDir), manifest.libraryBackupPath);
    }
    const entries: BackupEntry[] = [];
    for (const expected of manifest.expectedPaths) {
      if (!selectedPath(expected.path)) continue;
      const sourcePath = resolve(expected.path);
      if (expected.sha256 === undefined) {
        entries.push({ sourcePath, missing: true });
        continue;
      }
      const backupPath = payloadBySource.get(sourcePath);
      if (!backupPath) {
        throw new Error(`Cleanup backup ${manifest.id} has no payload for ${sourcePath}`);
      }
      const stats = await lstat(backupPath);
      if (stats.isSymbolicLink()) {
        const linkTarget = await readlink(backupPath);
        const linkType = await stat(backupPath)
          .then((targetStats) => targetStats.isDirectory() ? "dir" as const : "file" as const)
          .catch(() => "dir" as const);
        entries.push({
          sourcePath,
          backupPath,
          linkTarget,
          linkType,
          sha256: expected.sha256,
          missing: false,
          kind: "symlink"
        });
      } else if (stats.isDirectory() || stats.isFile()) {
        entries.push({
          sourcePath,
          backupPath,
          sha256: expected.sha256,
          mode: stats.mode & 0o777,
          missing: false,
          kind: stats.isDirectory() ? "directory" : "file"
        });
      } else {
        throw new Error(`Cleanup backup ${manifest.id} contains an unsupported payload`);
      }
    }
    return {
      formatVersion: 2,
      id: manifest.id,
      createdAt: manifest.createdAt,
      operation: "rollback-safety",
      profileName: `${manifest.libraryId} cleanup recovery`,
      entries
    };
  };

  const restoreCleanupBackupSafely = async (
    manifest: SkillCleanupBackupManifest,
    selectedPaths?: Iterable<string>,
    preparedSafetyBackup?: BackupManifest,
    expectedCurrentHashes?: ReadonlyMap<string, string | undefined>
  ) => {
    const backup = await cleanupBackupAsManagedBackup(manifest, selectedPaths);
    if (backup.entries.length === 0) return undefined;
    return restoreBackupWithSafety({
      backup,
      backupStore: safetyBackupStore,
      continueOnError: true,
      restoreSafetyOnFailure: false,
      safetyBackup: preparedSafetyBackup,
      safetyProfileName: `${manifest.libraryId} before cleanup recovery`,
      expectedCurrentHashes
    });
  };

  const failAfterCleanupRollback = async (
    manifest: SkillCleanupBackupManifest,
    label: string,
    operationError: unknown
  ): Promise<never> => {
    const operationMessage = operationError instanceof Error
      ? operationError.message
      : String(operationError);
    try {
      const tracker = mutationTrackerByManifest.get(manifest);
      const unrecordedChanges = await tracker?.findUnrecordedChanges() ?? [];
      if (unrecordedChanges.length > 0) {
        throw new Error(
          `Automatic cleanup recovery stopped because these paths changed without a completed ` +
          `write receipt: ${unrecordedChanges.join(", ")}`
        );
      }
      await restoreCleanupBackupSafely(
        manifest,
        tracker?.mutationHashes.keys() ?? [],
        undefined,
        tracker?.mutationHashes
      );
      await setCleanupStatus(manifest, "rolled-back");
    } catch (rollbackError) {
      const recoveryError = rollbackError instanceof Error
        ? rollbackError.message
        : String(rollbackError);
      await setCleanupStatus(manifest, "recovery-required", { recoveryError }).catch(
        () => undefined
      );
      throw new Error(
        `${label} failed: ${operationMessage}. Rollback incomplete: ${recoveryError}`
      );
    }
    throw new Error(`${label} failed and was rolled back: ${operationMessage}`);
  };

  // Startup needs journal state, not a rehash of every completed historical backup.
  // Pending operations still pass readCleanupBackup's full validation before any write.
  const hasPendingJournal = async (id: string) => {
    try {
      const candidate = JSON.parse(await readFile(join(cleanupBackupRoot(), id, "manifest.json"), "utf8")) as Partial<SkillCleanupBackupManifest> | null;
      return candidate?.formatVersion === 2 &&
        ["prepared", "rollback-prepared", "recovery-required"].includes(String(candidate.status));
    } catch { return false; }
  };

  const recoverInterruptedCleanupBackups = async (): Promise<SkillCleanupRecoveryResult> => {
    let entries: Dirent[];
    try {
      entries = await readdir(cleanupBackupRoot(), { withFileTypes: true });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        return { recoveredIds: [], recoveryRequiredIds: [] };
      }
      throw error;
    }

    const recoveredIds: string[] = [];
    const recoveryRequiredIds: string[] = [];
    for (const entry of entries.filter((candidate) => candidate.isDirectory())) {
      if (!SafeIdSchema.safeParse(entry.name).success) continue;
      if (!(await hasPendingJournal(entry.name))) continue;
      let manifest: SkillCleanupBackupManifest;
      try {
        ({ manifest } = await readCleanupBackup(entry.name));
      } catch {
        recoveryRequiredIds.push(entry.name);
        continue;
      }
      if (manifest.status === "recovery-required" || manifest.status === "rollback-prepared") {
        recoveryRequiredIds.push(manifest.id);
        continue;
      }
      if (manifest.status !== "prepared") continue;

      const expectedHashes = new Map(
        manifest.expectedPaths.map((item) => [resolve(item.path), item.sha256])
      );
      const mutationHashes = new Map(
        (manifest.mutationHashes ?? []).map((item) => [resolve(item.path), item.sha256])
      );
      const changedPaths: string[] = [];
      const ambiguousPaths: string[] = [];
      for (const [path, expectedHash] of expectedHashes) {
        const currentHash = await hashPathEntry(path).catch(() => "unreadable");
        if (currentHash === expectedHash) continue;
        changedPaths.push(path);
        if (!mutationHashes.has(path) || currentHash !== mutationHashes.get(path)) {
          ambiguousPaths.push(path);
        }
      }

      if (ambiguousPaths.length > 0) {
        await setCleanupStatus(manifest, "recovery-required", {
          recoveryError:
            `Interrupted Skill mutation has unverified filesystem changes: ${ambiguousPaths.join(", ")}`
        });
        recoveryRequiredIds.push(manifest.id);
        continue;
      }

      try {
        if (changedPaths.length > 0) {
          const expectedCurrentHashes = new Map(
            changedPaths.map((path) => [path, mutationHashes.get(path)])
          );
          const safetyBackup = await restoreCleanupBackupSafely(
            manifest,
            changedPaths,
            undefined,
            expectedCurrentHashes
          );
          await setCleanupStatus(manifest, "rolled-back", {
            safetyBackupId: safetyBackup?.id
          });
        } else {
          await setCleanupStatus(manifest, "rolled-back");
        }
        recoveredIds.push(manifest.id);
      } catch (error) {
        const recoveryError = error instanceof Error ? error.message : String(error);
        await setCleanupStatus(manifest, "recovery-required", { recoveryError }).catch(
          () => undefined
        );
        recoveryRequiredIds.push(manifest.id);
      }
    }
    return { recoveredIds, recoveryRequiredIds };
  };

  const listPendingCleanupRecoveries = async (): Promise<string[]> => {
    let entries: Dirent[];
    try {
      entries = await readdir(cleanupBackupRoot(), { withFileTypes: true });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        return [];
      }
      throw error;
    }
    const pending: string[] = [];
    for (const entry of entries.filter((candidate) => candidate.isDirectory())) {
      if (!SafeIdSchema.safeParse(entry.name).success) continue;
      if (await hasPendingJournal(entry.name)) pending.push(entry.name);
    }
    return pending.sort();
  };

  return {
    cleanupBackupRoot,
    writeCleanupManifest,
    copyCleanupEntry,
    snapshotCleanupPaths,
    createCleanupPathClaimer,
    setCleanupStatus,
    readCleanupBackup,
    listCleanupBackups,
    listCleanupBackupMetadata: (id?: string) => listCleanupBackups(id, false),
    previewCleanupBackup,
    listPendingCleanupRecoveries,
    recoverInterruptedCleanupBackups,
    restoreCleanupBackupSafely,
    failAfterCleanupRollback
  };
};
