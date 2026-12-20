// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AIAnalysisReview } from "../../src/renderer/components/AIAnalysisReview";
import { AIAssistanceSettings } from "../../src/renderer/components/AIAssistanceSettings";
import { SkillSummarySettings } from "../../src/renderer/components/SkillSummarySettings";
import { defaultAIPreferences, type AIPreferences, type AIAnalysisRecord } from "../../src/shared/aiAssistance";
import type { AgentEnvApi } from "../../src/shared/types";

afterEach(cleanup);
const record: AIAnalysisRecord = { schemaVersion: 1, key: "key", kind: "comparison", locale: "en", generatedAt: "2026-09-06T00:00:00Z", endpoint: "https://example.test/", model: "fixture", partial: false,
  overview: "Adds a test", findings: [{ category: "observation", detail: "A test was added", suggestion: "Review the assertion", evidence: ["proposed"] }], limitations: [], documents: [{ id: "proposed", label: "With Profile", content: "test added" }] };
const install = (cached = false, prefs = defaultAIPreferences()) => {
  const listeners = new Set<(prefs: AIPreferences) => void>();
  const api = {
    readAIPreferences: vi.fn(async () => prefs),
    onAIPreferencesChanged: vi.fn((listener) => { listeners.add(listener); return () => listeners.delete(listener); }),
    saveAIPreferences: vi.fn(async (next) => { prefs = next; listeners.forEach((listener) => listener(next)); return next; }),
    prepareAIAnalysis: vi.fn().mockResolvedValue({ key: "key", documents: record.documents, warnings: [], partial: false, cached: cached ? record : undefined }),
    readSkillSummaryConfig: vi.fn().mockResolvedValue({ endpoint: "https://example.test/", model: "fixture", hasKey: true }),
    generateAIAnalysis: vi.fn().mockResolvedValue(record), cancelAIAnalysis: vi.fn()
  };
  window.agentEnv = api as unknown as AgentEnvApi;
  return api;
};
describe("AI assistance surfaces", () => {
  it("treats an explicitly cancelled request as neutral and keeps the previous analysis", async () => {
    const api = install(true);
    let reject!: (error: Error) => void;
    api.generateAIAnalysis.mockImplementationOnce(() => new Promise((_, rejectRequest) => { reject = rejectRequest; }));
    api.cancelAIAnalysis.mockImplementation(() => reject(new Error("Request cancelled")));
    render(<AIAnalysisReview subject={{ kind: "comparison", runId: "cancel" }} />);
    await screen.findByText("Adds a test");
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await screen.findByText("Cancelled");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Adds a test")).toBeInTheDocument();
    expect(api.generateAIAnalysis).toHaveBeenCalledOnce();
  });
  it.each([
    ["Invalid evidence", "Retry"],
    ["AI service returned HTTP 429", "Retry"],
    ["AI service returned HTTP 401", "Configure AI service"]
  ])("offers the appropriate recovery for %s without automatically retrying", async (message, action) => {
    const api = install();
    api.generateAIAnalysis.mockRejectedValueOnce(new Error(message));
    render(<AIAnalysisReview subject={{ kind: "comparison", runId: "recovery" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Analyze results" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: action })).toBeEnabled();
    expect(api.generateAIAnalysis).toHaveBeenCalledTimes(1);
    if (action === "Retry") {
      fireEvent.click(screen.getByRole("button", { name: action }));
      await screen.findByText("Adds a test");
      expect(api.generateAIAnalysis).toHaveBeenCalledTimes(2);
    }
  });
  it("offers manual Worktree analysis, cancels on close and keeps another tree's result out", async () => {
    const api = install();
    const first = { kind: "worktree" as const, commonDir: "/repo/.git", path: "/tree" };
    const view = render(<AIAnalysisReview subject={first} />);
    const analyze = await screen.findByRole("button", { name: "Analyze retention" });
    expect(api.prepareAIAnalysis).toHaveBeenCalledWith(first, "en", "saved");
    expect(api.generateAIAnalysis).not.toHaveBeenCalled();
    fireEvent.click(analyze);
    await screen.findByText("Adds a test");
    expect(api.prepareAIAnalysis).toHaveBeenCalledTimes(1);
    expect(api.generateAIAnalysis).toHaveBeenCalledWith(expect.objectContaining({ subject: first, expectedKey: undefined }));
    api.prepareAIAnalysis.mockRejectedValueOnce(new Error("Unavailable new tree"));
    view.rerender(<AIAnalysisReview subject={{ ...first, path: "/other" }} />);
    expect(screen.queryByText("Adds a test")).not.toBeInTheDocument();
    await screen.findByText("Error: Unavailable new tree");
    api.generateAIAnalysis.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Analyze retention" }));
    await screen.findByRole("button", { name: "Stop" });
    expect(screen.getByRole("button", { name: "Analyze retention" })).toHaveAttribute("aria-busy", "true");
    view.unmount();
    expect(api.cancelAIAnalysis).toHaveBeenCalled();
  });
  it.each(["duplicates", "comparison"] as const)("keeps %s concise without hiding concrete risks", async (kind) => {
    const api = install();
    api.prepareAIAnalysis.mockResolvedValue({ key: "key", documents: record.documents, warnings: [], partial: false, cached: {
      ...record, kind, findings: Array.from({ length: 7 }, (_, index) => ({
        category: index > 4 ? "risk" : "observation", detail: `Finding ${index}`, suggestion: "", evidence: ["proposed"]
      }))
    } });
    const subject = kind === "duplicates" ? { kind, documents: record.documents } : { kind, runId: "one" };
    const { container } = render(<AIAnalysisReview subject={subject} />);
    await screen.findByText("Finding 6");
    for (const index of [5, 6]) expect(screen.getByText(`Finding ${index}`).closest("details")).toBeNull();
    expect([...container.querySelectorAll(".ai-review-finding")].filter((node) => !node.closest("details"))).toHaveLength(5);
    expect(screen.getByText("Finding 4").closest("details")).not.toBeNull();
    expect(api.generateAIAnalysis).not.toHaveBeenCalled();
  });
  it("prioritizes three Profile findings without losing older cached details or evidence", async () => {
    const api = install();
    api.prepareAIAnalysis.mockResolvedValue({ key: "key", documents: record.documents, warnings: [], partial: false, cached: {
      ...record, kind: "profile", findings: Array.from({ length: 6 }, (_, index) => ({
        category: index === 5 ? "risk" : "suggestion", title: `Issue ${index}`, detail: `Impact ${index}`, suggestion: `Edit ${index}`, evidence: ["proposed"]
      }))
    } });
    const { container } = render(<AIAnalysisReview subject={{ kind: "profile", profileId: "review", targetId: "codex" }} />);
    await screen.findByText("Issue 5");
    const headings = [...container.querySelectorAll("h4")].filter((node) => !node.closest("details"));
    expect(headings.map((node) => node.textContent)).toEqual(["Issue 5", "Issue 0", "Issue 1", "Issue 2"]);
    expect(screen.getByText("Issue 4").closest("details")).not.toBeNull();
    fireEvent.click(screen.getByText("More findings (2)"));
    expect(screen.getByText("Edit 4")).toBeVisible();
    fireEvent.click(screen.getByText("Evidence and scope"));
    fireEvent.click(screen.getByRole("button", { name: "With Profile" }));
    await screen.findByText("test added");
    expect(api.generateAIAnalysis).not.toHaveBeenCalled();
  });
  it("uses the standard dialog action lane and makes Close primary after analysis", async () => {
    install(); const close = vi.fn();
    const { container } = render(<AIAnalysisReview standalone onClose={close} subject={{ kind: "profile", profileId: "review", targetId: "codex" }} />);
    const analyze = await screen.findByRole("button", { name: "Analyze Profile" });
    expect(analyze.closest(".ui-dialog-footer")).not.toBeNull();
    expect(container.querySelector(".ui-dialog-body .ui-resource-panel-toolbar")).toBeNull();
    fireEvent.click(analyze);
    await screen.findByText("Adds a test");
    expect(screen.getByRole("button", { name: "Regenerate" })).toHaveClass("ui-icon-button");
    expect(screen.getByRole("button", { name: "Regenerate" }).closest("footer")).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toHaveClass("ui-button--primary");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("clears a different object's cached result even if the new preview fails", async () => {
    const api = install(true);
    const view = render(<AIAnalysisReview subject={{ kind: "comparison", runId: "one" }} />);
    await screen.findByText("Adds a test");
    api.prepareAIAnalysis.mockRejectedValue(new Error("Could not read new run"));
    view.rerender(<AIAnalysisReview subject={{ kind: "comparison", runId: "two" }} />);
    expect(screen.queryByText("Adds a test")).not.toBeInTheDocument();
    await screen.findByText("Error: Could not read new run");
    expect(screen.queryByText("Adds a test")).not.toBeInTheDocument();
  });
  it("keeps stale analysis only for the same duplicate object and labels it even on preview failure", async () => {
    const api = install(true);
    const view = render(<AIAnalysisReview subject={{ kind: "duplicates", objectId: "one", documents: record.documents }} />);
    await screen.findByText("Adds a test");
    api.prepareAIAnalysis.mockRejectedValue(new Error("Read failed"));
    view.rerender(<AIAnalysisReview subject={{ kind: "duplicates", objectId: "one", documents: [{ ...record.documents[0], content: "changed" }] }} />);
    await screen.findByText("Error: Read failed");
    expect(screen.getByText("Adds a test")).toBeInTheDocument();
    expect(screen.getByText(/Inputs changed/)).toBeInTheDocument();
  });
  it("configures the service in place without generating until another explicit action", async () => {
    const api = install();
    api.readSkillSummaryConfig.mockResolvedValue({ endpoint: "https://example.test/", model: "", hasKey: false });
    window.agentEnv.saveSkillSummaryConfig = vi.fn(async () => {
      api.readSkillSummaryConfig.mockResolvedValue({ endpoint: "https://example.test/", model: "configured", hasKey: false });
    });
    render(<AIAnalysisReview subject={{ kind: "comparison", runId: "run" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Analyze results" }));
    fireEvent.click(await screen.findByRole("button", { name: "Configure AI service" }));
    fireEvent.change(await screen.findByLabelText("Model"), { target: { value: "configured" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument());
    expect(api.generateAIAnalysis).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Analyze results" }));
    await waitFor(() => expect(api.generateAIAnalysis).toHaveBeenCalledTimes(1));
  });
  it("shows configuration read errors outside the collapsed disclosure", async () => {
    const api = install(); api.readSkillSummaryConfig.mockRejectedValue(new Error("Config unreadable"));
    render(<SkillSummarySettings />);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(retry.closest("details")).toBeNull();
    api.readSkillSummaryConfig.mockResolvedValue({ endpoint: "https://example.test/", model: "fixture", hasKey: true });
    fireEvent.click(retry);
    await screen.findByText("AI service · Configured");
  });
  it("keeps generation manual, uses one click and shows linked evidence", async () => {
    const api = install(); render(<AIAnalysisReview subject={{ kind: "comparison", runId: "run" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Analyze results" }));
    await screen.findByText("Adds a test");
    fireEvent.click(screen.getByText("Evidence and scope"));
    fireEvent.click(screen.getByRole("button", { name: "With Profile" })); await screen.findByText("test added");
    expect(api.generateAIAnalysis).toHaveBeenCalledTimes(1);
  });
  it("preserves cached results on failure and allows read-only access with AI disabled", async () => {
    const api = install(true); render(<AIAnalysisReview subject={{ kind: "comparison", runId: "run" }} />);
    api.generateAIAnalysis.mockRejectedValue(new Error("Quota exceeded"));
    fireEvent.click(await screen.findByRole("button", { name: "Regenerate" }));
    await screen.findByText("Error: Quota exceeded"); expect(screen.getByText("Adds a test")).toBeInTheDocument();
    await api.saveAIPreferences({ ...defaultAIPreferences(), enabled: false });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Regenerate" })).not.toBeInTheDocument());
    expect(screen.getByText("Adds a test")).toBeInTheDocument();
  });
  it("cancels an open analysis when disabled", async () => {
    const api = install(); api.generateAIAnalysis.mockImplementation(() => new Promise(() => undefined));
    render(<AIAnalysisReview subject={{ kind: "comparison", runId: "run" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Analyze results" }));
    await waitFor(() => expect(api.generateAIAnalysis).toHaveBeenCalled());
    await api.saveAIPreferences({ ...defaultAIPreferences(), enabled: false });
    await waitFor(() => expect(api.cancelAIAnalysis).toHaveBeenCalled());
  });
  it("restores individual choices after the master switch reopens", async () => {
    const api = install(); render(<AIAssistanceSettings />);
    const master = await screen.findByRole("switch", { name: "AI assistance" });
    await waitFor(() => expect(master).toBeEnabled());
    fireEvent.click(screen.getByRole("switch", { name: "Tag suggestions" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Tag suggestions" })).not.toBeChecked());
    fireEvent.click(master); await waitFor(() => expect(master).not.toBeChecked());
    expect(screen.getByRole("switch", { name: "Tag suggestions" })).toBeDisabled();
    fireEvent.click(master); await waitFor(() => expect(master).toBeChecked());
    expect(screen.getByRole("switch", { name: "Tag suggestions" })).not.toBeChecked();
    expect(api.saveAIPreferences).toHaveBeenCalledTimes(3);
  });
});
