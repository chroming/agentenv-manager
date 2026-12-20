// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PlanChanges, RemovalPaths } from "../../src/renderer/components/ReviewDetails";
import { SkillBatchDialog } from "../../src/renderer/components/SkillBatchDialog";
import { BatchReviewDialog } from "../../src/renderer/components/BatchReviewDialog";
import { agentSkillGroups, runtimeEvidence } from "../../src/renderer/deploymentEvidence";
import { reviewEvidence } from "../../src/renderer/skillReview";
import type { SkillInventoryEntry, SkillLibraryEntry, TargetManagementState } from "../../src/shared/types";

afterEach(cleanup);

it("requires explicit review and retries failed items without replaying successful mutations", async () => {
  const first = vi.fn().mockRejectedValueOnce(new Error("stale")).mockResolvedValue(undefined);
  const second = vi.fn().mockResolvedValue(undefined);
  const changed = vi.fn();
  const rows = [first, second].map((commit, index) => ({
    id: String(index), name: "Agent " + index, icon: null,
    prepare: vi.fn(async () => ({ commit, review: index === 1, detail: "Plan " + index }))
  }));
  render(<BatchReviewDialog title="Batch" description="Test" confirm="Apply" items={rows} onChanged={changed} onClose={vi.fn()} />);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  click("Select all");
  click("Preview (2)");
  await screen.findByRole("button", { name: "Apply (1)" });
  expect(first).not.toHaveBeenCalled();
  expect(screen.getByText("Select to confirm")).toBeVisible();
  fireEvent.click(screen.getByRole("checkbox", { name: "Agent 1" }));
  expect(screen.queryByText("Select to confirm")).toBeNull();
  click("Apply (2)");
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
  expect(second).toHaveBeenCalledOnce();
  click("Review again");
  fireEvent.click(await screen.findByRole("button", { name: "Apply (1)" }));
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
  expect(rows[0].prepare).toHaveBeenCalledTimes(2);
  expect(rows[1].prepare).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();
});

it("does not pre-authorize removal of every identical copy", async () => {
  const remove = vi.fn();
  const original = window.agentEnv;
  window.agentEnv = { ...original, removeSkillFromLibrary: remove, previewRemoveLibrarySkill: async id => ({
    previewId: id, libraryId: id, libraryPath: "/tests/" + id, profiles: [], groups: [], installs: []
  }) };
  try {
    const skills = ["first", "second"].map(id => ({ id, name: id, contentHash: "same" })) as SkillLibraryEntry[];
    render(<SkillBatchDialog skills={skills} hashes={new Map([["same", ["first", "second"]]])} remove
      usage={{}} onChanged={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview (2)" }));
    expect(await screen.findByRole("button", { name: "Remove from library (0)" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "second" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove from library (1)" }));
    await screen.findByText("Completed");
    expect(remove).toHaveBeenCalledExactlyOnceWith("second", "second");
  } finally { window.agentEnv = original; }
});

it("separates runtime collisions from exact copies and keeps last-known remote deployments", () => {
  const row = { id: "a", libraryId: "a", path: "/a", runtimeName: "review", foundIn: ["one", "two"],
    runtimeAvailability: "enabled", runtimeConfidence: "verified" } as SkillInventoryEntry;
  expect(runtimeEvidence(row, "two", text => text)).toBe("Not verified");
  const rows = [row, row, { ...row, path: "/b", foundIn: ["one"] }];
  expect(agentSkillGroups(rows, "one")[0].copies).toHaveLength(2);
  expect(agentSkillGroups(rows, "two")[0].copies).toHaveLength(1);
  const skills = [{id:"a",contentHash:"same"}, {id:"b",contentHash:"same"},
    {id:"c",contentHash:"same",readIssue:"unknown"}] as SkillLibraryEntry[];
  const states = [{remoteDeployment:[{kind:"skill",id:"b"}]}] as TargetManagementState[];
  const evidence = reviewEvidence(skills, rows, states);
  expect(evidence.hashes.get("same")).toEqual(["a","b"]);
  expect(evidence.deployed.has("b")).toBe(true);
});

it("keeps every removal path and unrelated blocker visible when grouping review messages", () => {
  const paths = ["/a/example", "/b/example"];
  const plan = {
    changes: [], resourceChanges: paths.map(path => ({ path, action: "remove", name: "example" })),
    issues: [...paths.map(path => ({ id: path, disposition: "review", path, code: "outside-skill-removal", message: "Review " + path })),
      { id: "blocked", disposition: "block", message: "Cannot overwrite" }]
  } as unknown as import("../../src/shared/types").ActivationPreview;
  render(<PlanChanges plan={plan} compact />);
  for (const path of paths) expect(screen.getByText(path)).toBeVisible();
  expect(screen.getByText("Cannot overwrite")).toBeVisible();
  const summary = screen.getByText(/Review removal of 2/);
  fireEvent.click(summary);
  for (const path of paths) expect(screen.getByText("Review " + path)).toBeVisible();
});

it("groups exact siblings only and keeps each deletion visible with its original path", () => {
  const paths = ["/skills/a", "/skills/b", "/skills/c", "/other/a"];
  render(<RemovalPaths items={paths.map(path => ({ path }))} />);
  expect(screen.getByText("/skills/")).toBeVisible();
  for (const path of paths.slice(0, 3)) expect(screen.getByTitle(path)).toBeVisible();
  expect(screen.getByText("/other/a")).toBeVisible();
});
