/**
 * BE3: Inspect the current state of a staged collection.
 * BE3: ステージング済みの収集データの現在の状態を確認する。
 *
 * Used to support safe retries after lost responses.
 * 応答が失われた後の安全な再試行に使用する。
 *
 * This module is read-only and does not authorize uploading, verification, or synchronization.
 * このモジュールは読み取り専用で、アップロード、検証、同期の許可は行わない。
 */

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
}

interface StatusDatabase {
  prepare(sql: string): PreparedStatement;
}

export type StagingState = "pending" | "verified" | "committed";

export interface StagingRunStatus {
  runId: string;
  state: StagingState;
  status: string;
  source: "niconico";
  expectedVideoCount: number;
  expectedChunkCount: number;
  videoIdsSha256: string;
  stagingRevision: number;
}

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

function requireNonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid staging ${field}`);
  }

  return value;
}

/**
 * Return the staging status for a run.
 * 指定した実行のステージング状態を返す。
 *
 * null means the run does not exist in the staging registry. It does not prove the run was never processed.
 * null はステージングレジストリに実行記録がないことを示す。未処理である証明にはならない。
 */
export async function getStagingRunStatus(
  database: StatusDatabase,
  inputRunId: string,
): Promise<StagingRunStatus | null> {
  if (typeof inputRunId !== "string" || !RUN_ID_PATTERN.test(inputRunId)) {
    throw new Error("Invalid staging run ID");
  }

  const runId = inputRunId.toLowerCase();

  const row = await database
    .prepare(
      `
      SELECT
        run_id,
        status,
        source,
        state,
        expected_video_count,
        expected_chunk_count,
        video_ids_sha256,
        staging_revision
      FROM video_sync_staging_runs
      WHERE run_id = ?
      `,
    )
    .bind(runId)
    .first();

  if (row === null) {
    return null;
  }

  if (
    row.run_id !== runId ||
    typeof row.status !== "string" ||
    row.status.length === 0 ||
    row.source !== "niconico" ||
    (row.state !== "pending" && row.state !== "verified" && row.state !== "committed") ||
    typeof row.video_ids_sha256 !== "string" ||
    !SHA256_PATTERN.test(row.video_ids_sha256)
  ) {
    throw new Error("Invalid staging run metadata");
  }

  const expectedVideoCount = requireNonNegativeInteger(row.expected_video_count, "video count");

  const expectedChunkCount = requireNonNegativeInteger(row.expected_chunk_count, "chunk count");

  const stagingRevision = requireNonNegativeInteger(row.staging_revision, "revision");

  if (expectedVideoCount === 0 || expectedChunkCount === 0) {
    throw new Error("Invalid staging collection totals");
  }

  return {
    runId,
    state: row.state,
    status: row.status,
    source: "niconico",
    expectedVideoCount,
    expectedChunkCount,
    videoIdsSha256: row.video_ids_sha256,
    stagingRevision,
  };
}
