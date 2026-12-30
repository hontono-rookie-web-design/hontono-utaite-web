/**
 * BE3: Safely mark a staged collection as verified.
 * BE3: ステージング済みの収集データを安全に検証済みとする。
 *
 * The collection must pass read-only verification first.
 * 収集データは先に読み取り専用の検証に合格する必要がある。
 * The final UPDATE checks that the staging revision has not changed since verification.
 * 最後の UPDATE で検証後にステージングリビジョンが変わっていないことを確認する。
 *
 * This module does not modify the main videos table.
 * このモジュールはメインの videos テーブルを変更しない。
 */

import {
  verifyStagedVideoCollection,
  StagingVerificationError,
} from "./video-staging-verification.ts";

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
}

interface TransitionDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<Array<{ results: Record<string, unknown>[] }>>;
}

export interface VerifiedStagingResult {
  runId: string;
  status: string;
  state: "verified";
  stagingRevision: number;
  videoCount: number;
  chunkCount: number;
  videoIdsSha256: string;
}

export async function markStagedCollectionVerified(
  database: TransitionDatabase,
  runId: string,
): Promise<VerifiedStagingResult> {
  // Verify counts, chunk positions, checksums, fingerprints and current pending state.
  // 件数、チャンク位置、チェックサム、フィンガープリント、現在の状態が pending であることを確認する。
  const verification = await verifyStagedVideoCollection(database, runId);

  // The revision comparison and state change happen together in a single guarded SQL statement.
  // 一つのガード付き SQL 文でリビジョン比較と状態変更を同時に行う。
  const updated = await database
    .prepare(
      `
      UPDATE video_sync_staging_runs
      SET state = 'verified'
      WHERE run_id = ?
        AND state = 'pending'
        AND staging_revision = ?
        AND status = ?
        AND expected_video_count = ?
        AND expected_chunk_count = ?
        AND video_ids_sha256 = ?
      RETURNING
        run_id,
        state,
        staging_revision
      `,
    )
    .bind(
      verification.runId,
      verification.stagingRevision,
      verification.status,
      verification.videoCount,
      verification.chunkCount,
      verification.videoIdsSha256,
    )
    .first();

  if (!updated) {
    throw new StagingVerificationError("Staging collection changed after verification");
  }

  if (
    updated.run_id !== verification.runId ||
    updated.state !== "verified" ||
    updated.staging_revision !== verification.stagingRevision
  ) {
    throw new StagingVerificationError("Unexpected staging state transition result");
  }

  return {
    runId: verification.runId,
    status: verification.status,
    state: "verified",
    stagingRevision: verification.stagingRevision,
    videoCount: verification.videoCount,
    chunkCount: verification.chunkCount,
    videoIdsSha256: verification.videoIdsSha256,
  };
}
