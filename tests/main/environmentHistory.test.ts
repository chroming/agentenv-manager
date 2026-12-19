import { expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEnvironmentHistory } from "../../src/main/environmentHistory";

it("persists only observed differences, separates Apply events and omits private content", async () => {
  const root = await mkdtemp(join(tmpdir(), "aem-environment-"));
  try {
    const paths = { appDataRoot: root, activationHistoryPath: join(root, "journal") };
    const history = createEnvironmentHistory(paths);
    const id = "codex";
    const mcp = { targetId: id, scope: "user" as const, controllable: true, name: "service", sourcePath: "/private/config", enabled: false };
    history.mcp(id, [mcp]);
    history.instructions(id, "/private/AGENTS.md", "private notes");
    expect(await history.list(id)).toEqual([]);
    history.mcp(id, [{ ...mcp, enabled: true }]);
    history.instructions(id, "/private/AGENTS.md", "different private notes");
    history.instructions(id, "/private/AGENTS.md", "different private notes");
    await writeFile(paths.activationHistoryPath, JSON.stringify({ at: "2026-01-01", targetId: id, type: "apply", profileId: "daily" }));
    expect(await history.list(id)).toHaveLength(3);
    expect(await history.list("opencode")).toEqual([]);
    expect((await createEnvironmentHistory(paths).list(id)).map(item => item.action).sort()).toEqual(["Changed", "Enabled", "Profile applied"]);
    expect(await readFile(join(root, "environment-history.json"), "utf8")).not.toContain("private");
    const skill = { id: "demo", name: "demo", skillKey: "demo", description: "private",
      foundIn: [id], status: "managed" as const, path: "/private/demo", contentHash: "one" };
    history.inventory([id], { entries: [skill], issues: [] });
    history.inventory([id], { entries: [], issues: [
      { code: "unreadable-skill-location", severity: "warning", message: "partial scan" }
    ] });
    history.inventory([id], { entries: [{ ...skill, contentHash: "two" }], issues: [] });
    expect((await history.list(id)).filter(event => event.kind === "Skills")).toEqual([
      expect.objectContaining({ name: "demo", action: "Changed" })
    ]);
    expect(await readFile(join(root, "environment-history.json"), "utf8")).not.toContain("private");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
