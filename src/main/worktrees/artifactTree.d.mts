export function scanArtifact(fs: typeof import("node:fs/promises"), path: string, device: bigint, signal?: AbortSignal):
  Promise<{ sizeBytes: number; estimatedBytes: number; digest: string; manual: boolean; inode: string; device: string } | undefined>;
export function removeReviewed(fs: typeof import("node:fs/promises"), request: {
  path: string; inode: string; device: string; artifactDigest: string
}): Promise<void>;
