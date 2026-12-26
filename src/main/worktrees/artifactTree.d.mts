export function scanArtifact(fs: typeof import("node:fs/promises"), path: string, device: bigint, signal?: AbortSignal):
  Promise<{ sizeBytes: number; estimatedBytes: number; digest: string; manual: boolean; inode: string; device: string } | undefined>;
export function removeReviewed(fs: typeof import("node:fs/promises"), request: {
  path: string; inode: string; device: string; artifactDigest: string
}): Promise<void>;
export function marker(info: import("node:fs").BigIntStats): string;
export type DirectorySummary = {
  at: number; path: string; directories: [string, string][]; modified: number;
  allocated: number; links: [string, number][];
  info: NonNullable<Awaited<ReturnType<typeof scanArtifact>>>;
};
