/**
 * BE3: Execute a verified staging collection atomically.
 * BE3: 検証済みのステージングデータをアトミックに処理する。
 *
 * Internal use only. No HTTP endpoint is enabled.
 * 内部専用で、HTTP エンドポイントは無効。
 *
 * Accepts a run ID, never a caller-provided snapshot or video payload.
 * 実行 ID のみを受け付け、呼び出し元のスナップショットや動画ペイロードは受け付けない。
 *
 * No automatic deletions.
 * 自動削除は行わない。
 */

import { inspectFinalSyncRetry } from "./video-staging-final-retry.ts";
import { loadVerifiedStagingSnapshot } from "./video-staging-snapshot.ts";
import { buildStagingFinalCommitBatch } from "./video-staging-final-commit.ts";

type D1Value = string | number | null;

interface PreparedStatement {
  bind(...values: D1Value[]): PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
}

interface QueryResult {
  results: Record<string, unknown>[];
}

interface FinalSyncDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<QueryResult[]>;
}

export type FinalSyncOutcome = "committed" | "already_committed";

export interface FinalSyncResult {
  runId: string;
  outcome: FinalSyncOutcome;
  videoCount: number;
  videoIdsSha256: string;
}

export class FinalSyncExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinalSyncExecutionError";
  }
}

/**
 * Read the current synchronization revision.
 * 現在の同期リビジョンを読み取る。
 *
 * This preliminary read is not a concurrency lock.
 * この事前読み取りでは排他ロックを取得しない。
 * The final transaction independently guards the revision against concurrent changes.
 * 最終トランザクションでは別途リビジョンをチェックして同時変更を防ぐ。
 */
async function readSyncRevision(database: FinalSyncDatabase, status: string): Promise<number> {
  const row = await database
    .prepare(
      `
      SELECT revision
      FROM video_sync_state
      WHERE status = ?
      `,
    )
    .bind(status)
    .first();

  const revision = row?.revision;

  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) {
    throw new FinalSyncExecutionError("Missing or invalid synchronization revision");
  }

  return revision;
}

/**
 * Commit one verified collection.
 * 検証済みの収集データを 1 件コミットする。
 *
 * Results:
 * 結果：
 *
 * committed:
 * committed（コミット完了）：
 * This invocation successfully executed the final D1 transaction and confirmed the stored outcome.
 * 今回の呼び出しで最終 D1 トランザクションが成功し、保存結果を確認できた。
 *
 * already_committed:
 * already_committed（コミット済み）：
 * The registries confirm this run was committed.
 * 両レジストリからこの実行がコミット済みと確認できた。
 *
 * Errors:
 * エラー：
 * Missing, pending, inconsistent, oversized or invalid collections fail closed.
 * 収集データの欠落、pending 状態、不整合、上限超過、不正があれば処理を拒否する。
 *
 * A failed database request is inspected afterward:
 * データベースリクエストが失敗した場合は後から結果を確認する。
 * If the transaction committed but its response was lost, the committed state can still be recognized.
 * コミット後に応答が失われてもコミット済みと判定できる。
 */
export async function executeFinalStagingSync(
  database: FinalSyncDatabase,
  runId: string,
): Promise<FinalSyncResult> {
  const initial = await inspectFinalSyncRetry(database, runId);

  if (initial.state === "committed") {
    return {
      runId: initial.runId,
      outcome: "already_committed",
      videoCount: initial.videoCount!,
      videoIdsSha256: initial.videoIdsSha256!,
    };
  }

  if (initial.state !== "verified") {
    throw new FinalSyncExecutionError(`Staging collection is not ready: ${initial.state}`);
  }

  // Always obtain the authoritative records from D1.
  // 必ず D1 から正本のレコードを取得する。
  const snapshot = await loadVerifiedStagingSnapshot(database, initial.runId);

  // Detect unexpected changes between status inspection and snapshot loading.
  // 状態確認からスナップショット読み込みまでの予期しない変更を検出する。
  if (
    snapshot.verification.runId !== initial.runId ||
    snapshot.verification.videoCount !== initial.videoCount ||
    snapshot.verification.videoIdsSha256 !== initial.videoIdsSha256
  ) {
    throw new FinalSyncExecutionError("Staging collection changed during inspection");
  }

  const expectedRevision = await readSyncRevision(database, snapshot.verification.status);

  // This builder rejects oversized collections and creates registration, revision guards, upserts and the committed-state transition in that order.
  // このビルダーは上限超過を拒否し、登録、リビジョンチェック、UPSERT、committed への遷移の順に文を生成する。
  const commit = buildStagingFinalCommitBatch(snapshot, expectedRevision);

  const prepared = commit.statements.map(({ sql, params }) =>
    database.prepare(sql).bind(...params),
  );

  let batchError: unknown = null;

  try {
    // Exactly one atomic D1 batch for the final commit.
    // 最終コミットには必ず一つのアトミックな D1 バッチを使う。
    await database.batch(prepared);
  } catch (error) {
    batchError = error;
  }

  // Do not infer the outcome from the success or failure of the transport response alone.
  // 通信の成否だけで処理結果を判断しないこと。
  //
  // Check the authoritative stored registries.
  // 正本となる保存済みレジストリを確認する。

  // The final inspection can fail independently of the transaction itself.
  // トランザクション自体の成否にかかわらず最終確認が失敗することがある。
  //
  // If both operations fail, preserve both errors.
  // 両方が失敗した場合は両方のエラーを保持する。
  // Never report a commit without a verified stored outcome.
  // 保存結果を確認せずにコミット済みと報告しないこと。
  let finalStatus: Awaited<ReturnType<typeof inspectFinalSyncRetry>>;

  try {
    finalStatus = await inspectFinalSyncRetry(database, commit.runId);
  } catch (inspectionError) {
    if (batchError !== null) {
      throw new AggregateError(
        [batchError, inspectionError],
        "Final synchronization outcome is uncertain",
      );
    }

    throw new FinalSyncExecutionError(
      "Final synchronization committed state could not be confirmed",
    );
  }

  if (finalStatus.state === "committed") {
    if (
      finalStatus.videoCount !== commit.videoCount ||
      finalStatus.videoIdsSha256 !== snapshot.verification.videoIdsSha256
    ) {
      throw new FinalSyncExecutionError("Committed collection identity mismatch");
    }

    return {
      runId: commit.runId,
      outcome: batchError === null ? "committed" : "already_committed",
      videoCount: commit.videoCount,
      videoIdsSha256: snapshot.verification.videoIdsSha256,
    };
  }

  if (batchError !== null) {
    throw batchError;
  }

  // A successful D1 response without a matching committed record must never be reported as success.
  // D1 の応答が成功でも対応するコミット済みレコードがなければ成功と報告しないこと。
  throw new FinalSyncExecutionError("Final synchronization did not reach committed state");
}
