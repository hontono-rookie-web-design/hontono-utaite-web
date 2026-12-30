/**
 * BE3: Assemble the atomic final synchronization batch.
 * BE3: アトミックな最終同期バッチを組み立てる。
 *
 * SQL generation only. Does not access D1.
 * SQL の生成のみを行い、D1 にはアクセスしない。
 *
 * Required execution protocol:
 * 必須の実行手順：
 *
 * 1. Register the verified collection.
 * 1. 検証済みの収集データを登録する。
 * 2. Guard and advance the sync revision.
 * 2. 同期リビジョンをチェックして進める。
 * 3. Upsert validated staged videos.
 * 3. 検証済みのステージング動画を UPSERT する。
 * 4. Transition staging state to committed.
 * 4. ステージング状態を committed に遷移させる。
 *
 * All statements MUST be executed by one atomic D1 batch. Never execute them separately.
 * すべての文を必ず一つのアトミックな D1 バッチで実行し、個別には実行しないこと。
 *
 * No deletion statements are generated.
 * 削除文は生成しない。
 */

import type { D1Statement } from "./video-sql.ts";
import type { VerifiedStagingSnapshot } from "./video-staging-snapshot.ts";

import { buildVerifiedVideoSyncRegistration } from "./video-staging-commit.ts";
import { buildStagingUpsertStatements } from "./video-staging-statements.ts";
import { buildRevisionGuards } from "./video-revision-batch.ts";
import { inspectStagingCommitBudget } from "./video-staging-commit-budget.ts";

export interface StagingFinalCommitBatch {
  runId: string;
  status: string;
  videoCount: number;
  expectedRevision: number;
  statements: D1Statement[];
}

export class StagingFinalCommitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingFinalCommitError";
  }
}

/**
 * Build a fail-closed staging state transition.
 * 異常時に処理を拒否するステージング状態遷移を構築する。
 *
 * The run registration statement must be executed before this statement in the same transaction.
 * 同じトランザクション内でこの文より先に実行履歴の登録文を実行すること。
 * That registration guarantees the run exists.
 * この登録により実行記録の存在が保証される。
 *
 * The CHECK constraint on staging_runs.state rejects the deliberately invalid fallback state.
 * staging_runs.state の CHECK 制約が意図的に無効にしたフォールバック状態を拒否する。
 */
export function buildStagingCommittedTransition(snapshot: VerifiedStagingSnapshot): D1Statement {
  const verification = snapshot?.verification;

  if (
    !verification ||
    !Number.isSafeInteger(verification.stagingRevision) ||
    verification.stagingRevision < 0 ||
    !Number.isSafeInteger(verification.videoCount) ||
    verification.videoCount <= 0 ||
    !Number.isSafeInteger(verification.chunkCount) ||
    verification.chunkCount <= 0 ||
    typeof verification.runId !== "string"
  ) {
    throw new StagingFinalCommitError("Invalid staging transition metadata");
  }

  return {
    sql: `
      UPDATE video_sync_staging_runs
      SET state = CASE
        WHEN state = 'verified'
          AND staging_revision = ?
          AND expected_video_count = ?
          AND expected_chunk_count = ?
          AND video_ids_sha256 = ?
        THEN 'committed'
        ELSE '__invalid_staging_transition__'
      END
      WHERE run_id = ?
    `.trim(),

    params: [
      verification.stagingRevision,
      verification.videoCount,
      verification.chunkCount,
      verification.videoIdsSha256,
      verification.runId.toLowerCase(),
    ],
  };
}

/**
 * Assemble the complete final commit batch.
 * 最終コミット用のバッチ全体を組み立てる。
 *
 * The supplied snapshot must have been loaded from the verified D1 staging collection.
 * 指定するスナップショットは D1 の検証済みステージングデータから読み込んだものであること。
 *
 * expectedRevision must be the currently planned synchronization revision, obtained separately.
 * expectedRevision には別途取得した現在の計画上の同期リビジョンを指定すること。
 *
 * This function does not execute the statements.
 * この関数は SQL 文を実行しない。
 */
export function buildStagingFinalCommitBatch(
  snapshot: VerifiedStagingSnapshot,
  expectedRevision: number,
): StagingFinalCommitBatch {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new StagingFinalCommitError("Invalid expected synchronization revision");
  }

  // Reuse the existing validated upsert builder.
  // 既存の検証済み UPSERT ビルダーを再利用する。
  // It also applies our conservative initial size limit.
  // このビルダーは初期の保守的なサイズ制限も適用する。
  const upsertResult = buildStagingUpsertStatements(snapshot);

  const verification = snapshot.verification;

  // The existing registration builder checks the run ID, fingerprint, staging revision and counts.
  // 既存の登録ビルダーが実行 ID、フィンガープリント、ステージングリビジョン、各件数を確認する。
  const registration = buildVerifiedVideoSyncRegistration(verification);

  const revisionGuards = buildRevisionGuards(verification.status, expectedRevision);

  if (revisionGuards.length === 0) {
    throw new StagingFinalCommitError("Missing synchronization revision guards");
  }

  const transition = buildStagingCommittedTransition(snapshot);

  const statements: D1Statement[] = [
    registration,
    ...revisionGuards,
    ...upsertResult.upserts,
    transition,
  ];

  // Validate D1 statement resource limits before preparing the final transaction.
  // 最終トランザクションを準備する前に、D1 ステートメントのリソース制限を検証する。
  inspectStagingCommitBudget(statements);

  return {
    runId: verification.runId.toLowerCase(),
    status: verification.status,
    videoCount: upsertResult.videoCount,
    expectedRevision,
    statements,
  };
}
