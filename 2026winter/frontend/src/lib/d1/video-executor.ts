/**
 * BE3: Execute a trusted video synchronization plan using one Cloudflare D1 batch.
 * BE3: 信頼できる動画同期計画を一つの Cloudflare D1 バッチで実行する。
 *
 * The batch includes revision guards, upserts, and scoped deletions.
 * バッチにはリビジョンチェック、UPSERT、範囲を限定した削除が含まれる。
 *
 * Do not expose this function directly to HTTP clients.
 * この関数を HTTP クライアントに直接公開しないこと。
 */

import type { VideoSyncPlan } from "./video-plan.ts";
import type { D1Statement } from "./video-sql.ts";
import type { VideoSyncRequest } from "./video-sync-contract.ts";

import {
  buildVideoExecutionStatements,
  buildRegisteredVideoExecutionStatements,
} from "./video-execution.ts";

import { validateVideoExecutionLimits } from "./video-execution-limits.ts";

interface PreparedStatement {
  bind(...values: D1Statement["params"]): PreparedStatement;
}

interface BatchDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<unknown>;
}

export interface VideoExecutionResult {
  statementCount: number;
  upsertCount: number;
  deletionCount: number;
  newRevision: number;
}

/**
 * Execute a trusted synchronization plan.
 * 信頼できる同期計画を実行する。
 *
 * This is the original executor retained for compatibility with existing internal tests.
 * 既存の内部テストとの互換性のために残した当初の実行処理。
 *
 * IMPORTANT:
 * 重要：
 * This legacy executor does not include run registration.
 * この旧実行処理には実行履歴の登録が含まれない。
 * It must not be exposed through the HTTP API.
 * HTTP API 経由で公開しないこと。
 */
export async function executeVideoSyncPlan(
  database: BatchDatabase,
  plan: VideoSyncPlan,
): Promise<VideoExecutionResult> {
  // Construct the guarded, ordered statement list.
  // ガードを含む文のリストを実行順に構築する。
  const statements = buildVideoExecutionStatements(plan);

  // Reject oversized or invalid batches before database access.
  // データベースへのアクセス前に上限超過や不正なバッチを拒否する。
  validateVideoExecutionLimits(statements);

  // Prepare every statement before executing anything.
  // 実行前にすべての文を準備する。
  const prepared = statements.map((statement) =>
    database.prepare(statement.sql).bind(...statement.params),
  );

  // Execute everything in ONE atomic D1 batch.
  // すべてを必ず一つのアトミックな D1 バッチで実行する。
  // A SQL constraint failure must propagate to the caller.
  // SQL の制約違反は必ず呼び出し元に伝播させる。
  await database.batch(prepared);

  return {
    statementCount: statements.length,
    upsertCount: plan.upserts.length,
    deletionCount: plan.deletions.length,
    newRevision: plan.expectedRevision + 1,
  };
}

/**
 * Execute a registered synchronization batch.
 * 登録を伴う同期バッチを実行する。
 *
 * The registration, revision guards, and video writes must all succeed in the same D1 transaction.
 * 登録、リビジョンチェック、動画の書き込みはすべて同じ D1 トランザクション内で成功する必要がある。
 *
 * Deletions remain disabled until collection completeness can be independently verified.
 * 収集データの完全性を独立して検証できるまで削除は無効とする。
 *
 * This is the execution path intended for the future authenticated HTTP API.
 * 将来の認証付き HTTP API で使用する予定の実行経路。
 */
export async function executeRegisteredVideoSyncPlan(
  database: BatchDatabase,
  plan: VideoSyncPlan,
  request: VideoSyncRequest,
): Promise<VideoExecutionResult> {
  // BE3: Deletions are disabled until collection completeness can be independently verified.
  // BE3: 収集データの完全性を独立して検証できるまで削除は無効とする。
  //
  // Never accept an allowDeletions flag from HTTP clients.
  // HTTP クライアントから allowDeletions フラグを受け付けないこと。
  if (plan.deletions.length > 0) {
    throw new Error("Video deletions are disabled until collection verification is implemented");
  }

  // Build registration, revision guards, and video writes.
  // 登録、リビジョンチェック、動画書き込み用の文を構築する。
  const statements = buildRegisteredVideoExecutionStatements(plan, request);

  // Validate before preparing or executing SQL.
  // SQL の準備や実行の前に検証する。
  validateVideoExecutionLimits(statements);

  // Prepare all statements before starting the batch.
  // バッチ開始前にすべての文を準備する。
  const prepared = statements.map((statement) =>
    database.prepare(statement.sql).bind(...statement.params),
  );

  // Execute everything in one atomic D1 batch.
  // すべてを一つのアトミックな D1 バッチで実行する。
  // Duplicate run IDs and revision conflicts must propagate.
  // 実行 ID の重複とリビジョンの競合は必ず呼び出し元に伝播させる。
  await database.batch(prepared);

  return {
    statementCount: statements.length,
    upsertCount: plan.upserts.length,
    deletionCount: plan.deletions.length,
    newRevision: plan.expectedRevision + 1,
  };
}
