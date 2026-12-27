/**
 * BE3: Inspect a previously completed video sync run.
 *
 * Reads the video_sync_runs registry.
 * This module never writes to D1.
 *
 * Fingerprint metadata is nullable for compatibility
 * with synchronization runs created before migration 0007.
 *
 * IMPORTANT:
 * A matching video-ID fingerprint does not prove that
 * all video metadata is identical.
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
 *
 * A missing record does not prove that another request
 * is not currently being processed.
 *
 * Legacy records without fingerprint metadata are valid
 * for lookup but cannot establish retry identity.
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

  // Both fields must be absent together for legacy rows,
  // or present together for fingerprinted rows.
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
