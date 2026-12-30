/**
 * BE3: Idempotent staging chunk uploads.
 * BE3: ステージング用チャンクの冪等なアップロード。
 *
 * First attempt an atomic insert. If it fails, inspect the stored chunk before deciding whether the upload was already completed.
 * まずアトミックな挿入を試み、失敗時は保存済みチャンクを確認してアップロード済みか判定する。
 *
 * Never modifies the main videos table.
 * メインの videos テーブルは変更しない。
 */

import { stageVideoChunk, type StagingChunk } from "./video-staging.ts";

import { compareStagedVideoChunk } from "./video-staging-compare.ts";

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
}

interface RetryDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<
    Array<{
      results: Record<string, unknown>[];
    }>
  >;
}

export interface StagingRetryResult {
  runId: string;
  chunkIndex: number;
  videoCount: number;
  outcome: "inserted" | "already_received";
}

export class StagingChunkConflictError extends Error {
  constructor() {
    super("Staging chunk conflicts with existing records");
    this.name = "StagingChunkConflictError";
  }
}

/**
 * Upload a chunk with safe retry handling.
 * 再試行を安全に処理しながらチャンクをアップロードする。
 *
 * Successful insertion:
 * 挿入成功時：
 * return "inserted".
 * "inserted" を返す。
 *
 * Failed insertion with identical stored data:
 * 挿入に失敗し、保存済みデータが一致する場合：
 * return "already_received".
 * "already_received" を返す。
 *
 * Conflicting stored data:
 * 保存済みデータが競合する場合：
 * throw StagingChunkConflictError.
 * StagingChunkConflictError を送出する。
 *
 * No stored chunk:
 * 保存済みチャンクがない場合：
 * propagate the original insertion error.
 * 元の挿入エラーを伝播させる。
 *
 * This function does not retry HTTP requests.
 * この関数は HTTP リクエストを再試行しない。
 */
export async function uploadStagingChunk(
  database: RetryDatabase,
  input: StagingChunk,
): Promise<StagingRetryResult> {
  try {
    const inserted = await stageVideoChunk(database, input);

    return {
      runId: inserted.runId,
      chunkIndex: inserted.chunkIndex,
      videoCount: inserted.videoCount,
      outcome: "inserted",
    };
  } catch (originalError) {
    // An insertion error does not necessarily mean the database transaction failed to commit.
    // 挿入エラーが発生してもデータベースのトランザクションがコミットに失敗したとは限らない。
    //
    // Compare actual stored records before reporting a retry as successful.
    // 再試行の成功を報告する前に実際の保存済みレコードを比較する。
    const comparison = await compareStagedVideoChunk(database, input);

    if (comparison === "identical") {
      return {
        runId: input.runId.toLowerCase(),
        chunkIndex: input.chunkIndex,
        videoCount: input.videos.length,
        outcome: "already_received",
      };
    }

    if (comparison === "conflict") {
      throw new StagingChunkConflictError();
    }

    // The chunk is still missing. Do not pretend the failed upload succeeded.
    // チャンクは依然として存在しないため、失敗したアップロードを成功扱いしない。
    throw originalError;
  }
}
