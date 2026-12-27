export function scanArtifact(fs: typeof import("node:fs/promises"), path: string, device: bigint, signal?: AbortSignal):
  Promise<{ sizeBytes: number; estimatedBytes: number; digest: string; manual: boolean; inode: string; device: string } | undefined>;
export function removeReviewed(fs: typeof import("node:fs/promises"), request: {
  path: string; inode: string; device: string; artifactDigest: string
}): Promise<void>;
export function marker(info: import("node:fs").BigIntStats): string;
type DirectoryMetrics = {
  cost: number; stamp: string; children: string[]; excluded: boolean; size: number; estimated: number; manual: boolean;
  allocated: number; modified: number; links: [string, number][]; count: number; digest: string;
};
export type DirectorySummary = {
  partial: boolean; bytes: number; excluded: boolean;
  at: number; path: string; directories: [string, string, DirectoryMetrics][]; modified: number;
  allocated: number; links: [string, number][];
  info: NonNullable<Awaited<ReturnType<typeof scanArtifact>>>;
};
