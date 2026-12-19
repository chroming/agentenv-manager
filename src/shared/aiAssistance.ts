import type { AIResultQuality } from "./aiReliability";

export const aiFeatures = ["summaries", "tags", "comparison", "duplicates", "profile", "worktree"] as const;
export type AIFeature = typeof aiFeatures[number];
export type AIAnalysisKind = "comparison" | "duplicates" | "profile" | "worktree";
export interface AIPreferences { enabled: boolean; features: Record<AIFeature, boolean> }
export const defaultAIPreferences = (): AIPreferences => ({ enabled: true,
  features: { summaries: true, tags: true, comparison: true, duplicates: true, profile: true, worktree: true } });
export interface AIAnalysisDocument { id: string; label: string; content: string }
export type AIAnalysisSubject =
  | { kind: "profile"; profileId: string; targetId: string }
  | { kind: "comparison"; runId: string }
  | { kind: "worktree"; titles?: string[]; commonDir: string; path: string }
  | { kind: "duplicates"; objectId?: string; documents: AIAnalysisDocument[] };
export interface AIAnalysisCoverage { total: number; included: number; truncated: number; omitted: number }
export interface AIAnalysisRecord extends AIResultQuality {
  schemaVersion: 1; key: string; kind: AIAnalysisKind; locale: string;
  generatedAt: string; endpoint: string; model: string; overview: string;
  findings: Array<{ category: "observation" | "suggestion" | "risk" | "unclassified"; title?: string; detail: string; suggestion: string; evidence: string[]; evidenceStatus?: "unverified" }>;
  limitations: string[]; documents: AIAnalysisDocument[]; partial: boolean;
  coverage?: AIAnalysisCoverage;
}
export interface AIAnalysisPreview {
  key: string; documents: AIAnalysisDocument[]; partial: boolean; warnings: string[];
  cached?: AIAnalysisRecord;
  cacheDamaged?: boolean;
  coverage?: AIAnalysisCoverage;
  snapshotStatus?: "saved";
}
export interface AIAnalysisGenerateInput {
  subject: AIAnalysisSubject; locale: string; expectedKey?: string; requestId: string;
  confirmed: true; expectedEndpoint: string; expectedModel: string; regenerate?: boolean; retrySave?: boolean;
}
