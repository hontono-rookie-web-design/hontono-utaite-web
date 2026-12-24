import type { ExecutionCheckpoint } from "./checkpoint.js";
import type { MylistPlan } from "./types.js";

/**
 * 復旧処理の計画
 */
export interface RecoveryPlan extends MylistPlan {
  existingMylistId?: string;
  skippedVideoIds: string[];
  retryVideoIds: string[];
  pendingVideoIds: string[];
}

/**
 * 保存された進捗情報から復旧計画を生成する。
 */
export function createRecoveryPlans(
  checkpoint: ExecutionCheckpoint,
): RecoveryPlan[] {
  const recoveryPlans: RecoveryPlan[] = [];

  for (const [index, plan] of checkpoint.plans.entries()) {
    const previousResult = checkpoint.mylists[index];

    if (
      previousResult &&
      (
        previousResult.name !== plan.name ||
        previousResult.isPublic !== plan.isPublic
      )
    ) {
      throw new Error(
        "作成計画と実行結果が一致しません。",
      );
    }

    const registeredIds = new Set(
      previousResult?.registeredVideoIds ?? [],
    );

    const failedIds = new Set(
      previousResult?.failedVideos.map(
        (video) => video.videoId,
      ) ?? [],
    );

    const skippedVideoIds = plan.videoIds.filter(
      (videoId) => registeredIds.has(videoId),
    );

    const retryVideoIds = plan.videoIds.filter(
      (videoId) =>
        !registeredIds.has(videoId) &&
        failedIds.has(videoId),
    );

    const pendingVideoIds = plan.videoIds.filter(
      (videoId) =>
        !registeredIds.has(videoId) &&
        !failedIds.has(videoId),
    );

    const remainingVideoIds = plan.videoIds.filter(
      (videoId) => !registeredIds.has(videoId),
    );

    // 処理済みのマイリスは復旧対象から除外する。
    if (
      previousResult &&
      remainingVideoIds.length === 0
    ) {
      continue;
    }

    recoveryPlans.push({
      ...plan,
      existingMylistId: previousResult?.mylistId,
      videoIds: remainingVideoIds,
      skippedVideoIds,
      retryVideoIds,
      pendingVideoIds,
    });
  }

  return recoveryPlans;
}