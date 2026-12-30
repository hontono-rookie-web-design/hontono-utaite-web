/**
 * BE3: Inspect a previously completed video sync run.
 * BE3: 完了済みの動画同期実行を確認する。
 *
 * Reads the video_sync_runs registry.
 * video_sync_runs レジストリを読み取る。
 * This module never writes to D1.
 * このモジュールは D1 に書き込まない。
 *
 * Fingerprint metadata is nullable for compatibility with synchronization runs created before migration 0007.
 * マイグレーション 0007 より前の同期実行との互換性のため、フィンガープリント情報に NULL を許可する。
 *
 * IMPORTANT:
 * 重要：
 * A matching video-ID fingerprint does not prove that all video metadata is identical.
 * 動画 ID のフィンガープリントが一致しても全動画のメタデータが同一とは限らない。
 */

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
}

interface RunStatusDatabase {
  prepare(sql: string): PreparedStatement;
}

export interface CompletedVideoSyncRun {
  runId: string;
  status: string;
  source: "niconico";
  collectedAt: string;
  createdAt: string;
  videoIdsSha256: string | null;
  videoCount: number | null;
}

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

function isValidTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    TIMESTAMP_PATTERN.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

/**
 * Return a completed synchronization record, if present.
 * 完了済みの同期レコードがあれば返す。
 *
 * A missing record does not prove that another request is not currently being processed.
 * レコードがなくても別のリクエストが処理中の可能性がある。
 *
 * Legacy records without fingerprint metadata are valid for lookup but cannot establish retry identity.
 * フィンガープリント情報がない旧レコードは検索できるが、再試行対象の同一性は確認できない。
 */
export async function getCompletedVideoSyncRun(
  database: RunStatusDatabase,
  inputRunId: string,
): Promise<CompletedVideoSyncRun | null> {
  if (typeof inputRunId !== "string" || !RUN_ID_PATTERN.test(inputRunId)) {
    throw new Error("Invalid video sync run ID");
  }

  const runId = inputRunId.toLowerCase();

  const row = await database
    .prepare(
      `
      SELECT
        run_id,
        status,
        source,
        collected_at,
        created_at,
        video_ids_sha256,
        video_count
      FROM video_sync_runs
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
    !isValidTimestamp(row.collected_at) ||
    typeof row.created_at !== "string" ||
    !Number.isFinite(Date.parse(row.created_at))
  ) {
    throw new Error("Invalid completed video sync run metadata");
  }

  const fingerprint = row.video_ids_sha256;
  const count = row.video_count;

  // Both fields must be absent together for legacy rows, or present together for fingerprinted rows.
  // 旧行では両項目とも未設定、フィンガープリント付きの行では両項目とも設定済みであること。
  if ((fingerprint === null) !== (count === null)) {
    throw new Error("Incomplete completed video sync fingerprint metadata");
  }

  if (fingerprint !== null) {
    if (
      typeof fingerprint !== "string" ||
      !SHA256_PATTERN.test(fingerprint) ||
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count <= 0
    ) {
      throw new Error("Invalid completed video sync fingerprint metadata");
    }
  }

  return {
    runId,
    status: row.status,
    source: "niconico",
    collectedAt: row.collected_at,
    createdAt: row.created_at,
    videoIdsSha256: fingerprint as string | null,
    videoCount: count as number | null,
  };
}
