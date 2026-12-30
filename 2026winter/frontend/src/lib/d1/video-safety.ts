/**
 * BE3: Safety checks for category-scoped video deletion.
 * BE3: 区分別の動画削除の安全性チェック。
 *
 * This module validates deletion decisions only.
 * このモジュールは削除判断の検証のみを行う。
 * It does not modify D1.
 * D1 は変更しない。
 */

export interface DeletionSafetyOptions {
  fetchComplete: boolean;
  maxDeletionRatio?: number;
}

export interface DeletionSafetyResult {
  existingCount: number;
  fetchedCount: number;
  missingIds: string[];
  deletionRatio: number;
}

export function validateDeletionSafety(
  existingIds: string[],
  fetchedIds: string[],
  options: DeletionSafetyOptions,
): DeletionSafetyResult {
  const { fetchComplete, maxDeletionRatio = 0.2 } = options;

  if (!fetchComplete) {
    throw new Error("Video fetch is incomplete");
  }

  if (!Number.isFinite(maxDeletionRatio) || maxDeletionRatio < 0 || maxDeletionRatio > 1) {
    throw new Error("Invalid deletion ratio");
  }

  if (fetchedIds.length === 0) {
    throw new Error("Cannot synchronize empty fetch results");
  }

  if ([...existingIds, ...fetchedIds].some((id) => typeof id !== "string" || !id.trim())) {
    throw new Error("Invalid video ID");
  }

  if (
    new Set(existingIds).size !== existingIds.length ||
    new Set(fetchedIds).size !== fetchedIds.length
  ) {
    throw new Error("Duplicate video IDs");
  }

  const fetchedSet = new Set(fetchedIds);
  const missingIds = existingIds.filter((id) => !fetchedSet.has(id));

  const deletionRatio = existingIds.length === 0 ? 0 : missingIds.length / existingIds.length;

  if (deletionRatio > maxDeletionRatio) {
    throw new Error(`Too many missing videos: ${missingIds.length}/${existingIds.length}`);
  }

  return {
    existingCount: existingIds.length,
    fetchedCount: fetchedIds.length,
    missingIds,
    deletionRatio,
  };
}
