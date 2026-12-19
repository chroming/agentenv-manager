import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProfileStore } from "../../src/main/profileStore";
import { createInstructionLibraryStore } from "../../src/main/instructionLibraryStore";
import { createPaths } from "../../src/main/paths";
import { createTargetRegistry } from "../../src/main/targets/registry";

let root = "";

const writeProfile = async (
  profileRoot: string,
  input: { id?: string; name?: string; createdAt?: string } = {}
) => {
  const id = input.id ?? "daily-coding";
  const profileDir = join(profileRoot, "profiles", id);
  await mkdir(profileDir, { recursive: true });
  await writeFile(join(profileDir, "profile.json"), JSON.stringify({
    id,
    preferredTargetId: "codex",
    name: input.name ?? "Daily Coding",
    description: "Default",
    iconKey: "rocket",
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    version: 2
  }));
  await writeFile(join(profileDir, "INSTRUCTIONS.md"), "# Agent\n");
  await writeFile(join(profileDir, "resources.json"), JSON.stringify({
    skills: [{ libraryId: "review", targetName: "review", enabled: true }],
    mcpByTarget: {
      codex: { mode: "manage", selections: [{ name: "docs", enabled: true }] }
    }
  }));
};

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

describe("profile store v2", () => {
  it("moves legacy inline Instructions into one reusable Library reference without changing deployment", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-instruction-migration-"));
    await writeProfile(root);
    const paths = createPaths({ appDataRoot: root });
    const instructionLibrary = createInstructionLibraryStore(paths);
    const store = createProfileStore(
      { appDataRoot: root },
      createTargetRegistry(),
      instructionLibrary
    );
    const before = await store.readProfile("daily-coding");

    await expect(store.migrateInlineInstructions()).resolves.toEqual({ migrated: 1, skipped: [] });

    const migrated = await store.readProfile("daily-coding");
    expect(migrated.instructions).toBe("");
    expect(migrated.resolvedInstructions).toBe("# Agent\n");
    expect(migrated.targetContentHashes).toEqual(before.targetContentHashes);
    expect(migrated.resources.instructions).toEqual([
      { libraryId: expect.stringMatching(/^profile-[a-f0-9]{12}-[a-f0-9]{12}$/), enabled: true }
    ]);
    const [block] = await instructionLibrary.list();
    expect(block).toMatchObject({
      name: "Daily Coding instructions",
      content: "# Agent\n"
    });
    await expect(readFile(join(migrated.profileDir!, "INSTRUCTIONS.md"), "utf8"))
      .resolves.toBe("");
    const compile = vi.spyOn(instructionLibrary, "compile");
    await expect(store.migrateInlineInstructions()).resolves.toEqual({ migrated: 0, skipped: [] });
    expect(compile).not.toHaveBeenCalled();
    await expect(instructionLibrary.list()).resolves.toHaveLength(1);
  });

  it("keeps an unsafe legacy Instruction visible when it cannot enter Library", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-instruction-skip-"));
    await writeProfile(root);
    const profileDir = join(root, "profiles", "daily-coding");
    await writeFile(
      join(profileDir, "INSTRUCTIONS.md"),
      "api_key: sk-1234567890abcdefghijklmnop\n"
    );
    const paths = createPaths({ appDataRoot: root });
    const instructionLibrary = createInstructionLibraryStore(paths);
    const store = createProfileStore(
      { appDataRoot: root },
      createTargetRegistry(),
      instructionLibrary
    );

    const result = await store.migrateInlineInstructions();

    expect(result).toMatchObject({
      migrated: 0,
      skipped: [{ profileId: "daily-coding", error: expect.stringContaining("credentials") }]
    });
    expect((await store.readProfile("daily-coding")).instructions)
      .toContain("sk-1234567890");
    await expect(instructionLibrary.list()).resolves.toEqual([]);
  });

  it("creates a blank Profile without adopting native Agent resources", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-create-"));

    const created = await createProfileStore({ appDataRoot: root }).createProfile({
      preferredTargetId: "opencode",
      name: "Blank workspace",
      description: "Start without captured resources"
    });

    expect(created.instructions).toBe("");
    expect(created.resources).toEqual({ skills: [], mcpByTarget: {} });
    expect(created.manifest.iconKey).toBe("opencode");
  });

  it("lists valid profiles with per-target hashes", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-v2-"));
    await writeProfile(root);

    const [profile] = await createProfileStore({ appDataRoot: root }).listProfiles();

    expect(profile).toMatchObject({
      id: "daily-coding",
      preferredTargetId: "codex",
      name: "Daily Coding",
      iconKey: "rocket",
      contentHash: expect.stringMatching(/^[a-f0-9]{64}$/)
    });
    expect(profile.targetContentHashes).toMatchObject({
      codex: expect.stringMatching(/^[a-f0-9]{64}$/),
      opencode: expect.stringMatching(/^[a-f0-9]{64}$/)
    });
  });

  it("orders Profiles by persisted creation time", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-order-"));
    await writeProfile(root, { id: "newer", createdAt: "2026-07-16T10:00:00.000Z" });
    await writeProfile(root, { id: "older", createdAt: "2026-07-15T10:00:00.000Z" });

    expect((await createProfileStore({ appDataRoot: root }).listProfiles()).map(({ id }) => id))
      .toEqual(["newer", "older"]);
  });

  it("keeps valid Profiles visible when another Profile is malformed", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-recovery-"));
    await writeProfile(root);
    const brokenDir = join(root, "profiles", "broken-profile");
    await mkdir(brokenDir, { recursive: true });
    await writeFile(join(brokenDir, "profile.json"), "{}\n");

    const profiles = await createProfileStore({ appDataRoot: root }).listProfiles();

    expect(profiles[0]).toMatchObject({ id: "daily-coding" });
    expect(profiles[0]).not.toHaveProperty("loadError");
    expect(profiles[1]).toMatchObject({ id: "broken-profile", loadError: expect.any(String) });
  });

  it("reads and atomically saves only the v2 Profile files", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-save-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });
    const profile = await store.readProfile("daily-coding");
    await writeFile(join(profile.profileDir!, "stale-native-config.json"), "do not retain");

    const saved = await store.saveProfile({
      manifest: { ...profile.manifest, createdAt: undefined },
      instructions: "# Updated\n",
      resources: profile.resources,
      expectedContentHash: profile.contentHash
    });

    expect(saved.instructions).toBe("# Updated\n");
    expect(saved.manifest.createdAt).toBe(profile.manifest.createdAt);
    await expect(readdir(profile.profileDir!)).resolves.toEqual([
      "INSTRUCTIONS.md",
      "profile.json",
      "resources.json"
    ]);
  });

  it("preserves canonical Profile data changed after the editor loaded it", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-stale-save-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });
    const stale = await store.readProfile("daily-coding");
    await writeFile(join(stale.profileDir!, "INSTRUCTIONS.md"), "# External edit\n");

    await expect(store.saveProfile({
      manifest: stale.manifest,
      instructions: "# Editor change\n",
      resources: stale.resources,
      expectedContentHash: stale.contentHash
    })).rejects.toThrow("changed outside this view");

    await expect(readFile(join(stale.profileDir!, "INSTRUCTIONS.md"), "utf8"))
      .resolves.toBe("# External edit\n");
  });

  it("updates metadata without changing environment content", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-metadata-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });
    const current = await store.readProfile("daily-coding");

    const updated = await store.updateProfileMetadata({
      id: "daily-coding",
      expectedContentHash: current.contentHash!,
      name: "Review Focus",
      description: "Review metadata",
      iconKey: "shield"
    });

    expect(updated.manifest).toMatchObject({
      name: "Review Focus",
      description: "Review metadata",
      iconKey: "shield"
    });
    expect(updated.instructions).toBe("# Agent\n");
    expect(updated.resources.skills).toHaveLength(1);
  });

  it("stores and restores verified Profile versions without changing another owner", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-history-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });
    const original = await store.readProfile("daily-coding");

    const changed = await store.saveProfile({
      manifest: original.manifest,
      instructions: "# Changed\n",
      resources: original.resources,
      expectedContentHash: original.contentHash
    });
    const [recovery] = await store.listProfileRecovery(original.id);

    expect(recovery).toMatchObject({
      profileId: original.id,
      profileName: original.manifest.name,
      contentHash: original.contentHash,
      skillCount: 1,
      mcpCount: 1
    });

    const preview = await store.previewProfileRecovery(original.id, recovery!.id);
    expect(preview.changes.some(change => change.diff.includes("-# Changed"))).toBe(true);
    await expect(store.restoreProfileRecovery(original.id, recovery!.id, "stale")).rejects.toThrow("changed");
    const restored = await store.restoreProfileRecovery(original.id, recovery!.id, preview.token);
    await expect(store.restoreProfileRecovery(original.id, recovery!.id, preview.token)).rejects.toThrow("changed");
    expect(restored.instructions).toBe(original.instructions);
    expect(restored.contentHash).toBe(original.contentHash);
    expect(changed.contentHash).not.toBe(restored.contentHash);
    expect(await store.listProfileRecovery(original.id)).toHaveLength(2);
  });

  it("rejects a modified Profile recovery snapshot and preserves the current Profile", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-history-integrity-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });
    const original = await store.readProfile("daily-coding");
    const changed = await store.saveProfile({
      manifest: original.manifest,
      instructions: "# Current\n",
      resources: original.resources,
      expectedContentHash: original.contentHash
    });
    const [recovery] = await store.listProfileRecovery(original.id);
    const recoveryManifestPath = join(
      root,
      "profile-recovery",
      original.id,
      recovery!.id,
      "profile",
      "profile.json"
    );
    const recoveryManifest = JSON.parse(await readFile(recoveryManifestPath, "utf8"));
    await writeFile(recoveryManifestPath, JSON.stringify({
      ...recoveryManifest,
      name: "Tampered identity"
    }));

    await expect(store.restoreProfileRecovery(original.id, recovery!.id))
      .rejects.toThrow("integrity check");
    expect((await store.readProfile(original.id)).contentHash).toBe(changed.contentHash);
    expect((await store.readProfile(original.id)).instructions).toBe("# Current\n");
  });

  it("refuses to overwrite a Profile changed after it was loaded", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-stale-save-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });
    const profile = await store.readProfile("daily-coding");
    await writeFile(join(profile.profileDir!, "INSTRUCTIONS.md"), "# External edit\n");

    await expect(store.saveProfile({
      manifest: profile.manifest,
      instructions: "# Draft edit\n",
      resources: profile.resources,
      expectedContentHash: profile.contentHash
    })).rejects.toThrow("changed outside this view");

    await expect(readFile(join(profile.profileDir!, "INSTRUCTIONS.md"), "utf8"))
      .resolves.toBe("# External edit\n");
  });

  it("updates only Profile Skills from an Agent detail and skips semantic no-ops", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-skills-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });
    const profile = await store.readProfile("daily-coding");

    const noOp = await store.updateProfileSkills({
      profileId: profile.id,
      targetId: "codex",
      expectedContentHash: profile.contentHash!,
      skills: profile.resources.skills
    });
    expect(noOp.changed).toBe(false);

    const updated = await store.updateProfileSkills({
      profileId: profile.id,
      targetId: "codex",
      expectedContentHash: profile.contentHash!,
      skills: [
        ...profile.resources.skills,
        { libraryId: "testing", targetName: "testing", enabled: false }
      ],
      managementMode: "manage"
    });

    expect(updated.changed).toBe(true);
    expect(updated.profile.instructions).toBe("# Agent\n");
    expect(updated.profile.resources.mcpByTarget).toEqual(profile.resources.mcpByTarget);
    expect(updated.profile.resources.skills).toEqual([
      { libraryId: "review", targetName: "review", enabled: true },
      { libraryId: "testing", targetName: "testing", enabled: false }
    ]);
  });

  it("rejects stale Agent-detail Skill edits", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-skills-stale-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });
    const profile = await store.readProfile("daily-coding");
    await store.saveProfile({
      manifest: profile.manifest,
      instructions: "# Changed elsewhere\n",
      resources: profile.resources,
      expectedContentHash: profile.contentHash
    });

    await expect(store.updateProfileSkills({
      profileId: profile.id,
      targetId: "codex",
      expectedContentHash: profile.contentHash!,
      skills: []
    })).rejects.toThrow("changed outside this Agent view");

    expect((await store.readProfile(profile.id)).instructions).toBe("# Changed elsewhere\n");
  });

  it("forks a shared Profile and applies the Agent-specific Skill intent", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-skills-fork-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });
    const profile = await store.readProfile("daily-coding");

    const result = await store.forkProfileSkills({
      profileId: profile.id,
      targetId: "opencode",
      expectedContentHash: profile.contentHash!,
      name: "Daily Coding (OpenCode)",
      skills: [
        { libraryId: "review", targetName: "review", enabled: false }
      ],
      managementMode: "manage"
    });

    expect(result.profile.id).not.toBe(profile.id);
    expect(result.profile.manifest).toMatchObject({
      name: "Daily Coding (OpenCode)",
      preferredTargetId: "opencode"
    });
    expect(result.profile.resources.skills).toEqual([
      { libraryId: "review", targetName: "review", enabled: false }
    ]);
    expect((await store.readProfile(profile.id)).resources.skills).toEqual([
      { libraryId: "review", targetName: "review", enabled: true }
    ]);
  });

  it("rejects unsafe ids, duplicate resources, and literal credentials", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-validation-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });
    const profile = await store.readProfile("daily-coding");

    await expect(store.readProfile("../bad")).rejects.toThrow("Invalid profile id");
    await expect(store.saveProfile({
      manifest: profile.manifest,
      instructions: "api_key: sk-1234567890abcdefghijklmnop",
      resources: profile.resources
    })).rejects.toThrow("literal credentials");
    await expect(store.saveProfile({
      manifest: profile.manifest,
      instructions: profile.instructions,
      resources: {
        ...profile.resources,
        skills: [
          { libraryId: "one", targetName: "same", enabled: true },
          { libraryId: "two", targetName: "same", enabled: true }
        ]
      }
    })).rejects.toThrow("more than once");
  });

  it("duplicates canonical Profile content", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-copy-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });

    const duplicate = await store.duplicateProfile("daily-coding");

    expect(duplicate.id).not.toBe("daily-coding");
    expect(duplicate.manifest.name).toBe("Daily Coding Copy");
    expect(duplicate.instructions).toBe("# Agent\n");
    expect(duplicate.resources.skills).toEqual([
      { libraryId: "review", targetName: "review", enabled: true }
    ]);
  });

  it("moves deleted Profiles to recovery trash", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-delete-"));
    await writeProfile(root);
    const store = createProfileStore({ appDataRoot: root });

    await store.deleteProfile("daily-coding");

    await expect(store.listProfiles()).resolves.toEqual([]);
    await expect(readdir(join(root, "trash", "profiles"))).resolves.toEqual([
      expect.stringMatching(/^daily-coding-/)
    ]);
  });

  it("refuses to follow a Profile directory symlink", async () => {
    root = await mkdtemp(join(tmpdir(), "agentenv-profile-symlink-"));
    const outside = join(root, "outside");
    await writeProfile(outside, { id: "linked" });
    await mkdir(join(root, "profiles"), { recursive: true });
    await symlink(join(outside, "profiles", "linked"), join(root, "profiles", "linked"));

    await expect(createProfileStore({ appDataRoot: root }).readProfile("linked"))
      .rejects.toThrow("real directory");
  });
});
