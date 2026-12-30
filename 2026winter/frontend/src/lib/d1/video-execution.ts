/**
 * BE3: Combine synchronization statements into one ordered execution plan.
 * BE3: 同期用の文を実行順に並べ、一つの実行計画にまとめる。
 *
 * This module generates SQL statements only.
 * このモジュールは SQL 文の生成のみを行う。
 * No database writes are performed here.
 * ここではデータベースに書き込まない。
 */

import type { D1Statement } from "./video-sql.ts";
import type { VideoSyncPlan } from "./video-plan.ts";
import { buildRevisionGuards } from "./video-revision-batch.ts";
import type { VideoSyncRequest } from "./video-sync-contract.ts";
import { buildVideoSyncRunRegistration } from "./video-sync-run.ts";

export function buildVideoExecutionStatements(plan: VideoSyncPlan): D1Statement[] {
  const guards = buildRevisionGuards(plan.status, plan.expectedRevision);

  return [...guards, ...plan.upserts, ...plan.deletions];
}

/**
 * Build an execution batch that also registers a unique synchronization run ID.
 * 一意の同期実行 ID も登録する実行バッチを構築する。
 *
 * The request must already be validated, and the plan must be derived from the same request payload.
 * 検証済みのリクエストを使い、同じリクエストのペイロードから計画を作成すること。
 */
export function buildRegisteredVideoExecutionStatements(
  plan: VideoSyncPlan,
  request: VideoSyncRequest,
): D1Statement[] {
  if (plan.status !== request.payload.status || plan.fetchedCount !== request.videoCount) {
    throw new Error("Synchronization request and plan mismatch");
  }

  const registration = buildVideoSyncRunRegistration(request);
  const statements = buildVideoExecutionStatements(plan);

  return [registration, ...statements];
}
