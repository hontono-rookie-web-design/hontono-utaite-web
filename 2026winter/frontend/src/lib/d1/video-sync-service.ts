/**
 * BE3: Internal video synchronization workflow.
 * BE3: 内部動画同期ワークフロー。
 *
 * Accepts a trusted collector, not SQL or a client-supplied execution plan.
 * 信頼できる収集処理を受け付け、SQL やクライアント指定の実行計画は受け付けない。
 *
 * Do not expose this function directly to HTTP clients.
 * この関数を HTTP クライアントに直接公開しないこと。
 */

import { buildVideoSyncPlan } from "./video-plan.ts";
import { executeVideoSyncPlan } from "./video-executor.ts";

type SyncDatabase = Parameters<typeof buildVideoSyncPlan>[0] &
  Parameters<typeof executeVideoSyncPlan>[0];

export interface CollectedVideoSnapshot {
  payload: unknown;
  complete: boolean;
}

export type TrustedVideoCollector = () => Promise<CollectedVideoSnapshot>;

export async function runCollectedVideoSync(
  database: SyncDatabase,
  collectVideos: TrustedVideoCollector,
) {
  const collection = await collectVideos();

  if (!collection || collection.complete !== true) {
    throw new Error("Video collection is incomplete");
  }

  // Build the plan internally.
  // 内部で計画を構築する。
  // The caller cannot supply a prebuilt plan here.
  // ここでは呼び出し元が作成済みの計画を指定することはできない。
  const plan = await buildVideoSyncPlan(database, collection.payload, { fetchComplete: true });

  // This executor performs revision-guarded batch writes.
  // この実行処理はリビジョンガード付きのバッチ書き込みを行う。
  return executeVideoSyncPlan(database, plan);
}
