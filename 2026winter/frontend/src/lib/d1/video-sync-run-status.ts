/**
 * BE3: Inspect a previously executed video sync run.
 *
 * Reads video_sync_runs, which is populated in the
 * same transaction as registered video synchronization.
 *
 * This function is read-only.
 *
 * IMPORTANT:
 * Run existence alone does not establish payload identity.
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
}

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function isValidTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    TIMESTAMP_PATTERN.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

/**
 * Return a registered synchronization run, if present.
 *
 * A matching row means the registration transaction
 * committed, provided all writers use the registered
 * atomic execution protocol.
 *
 * A missing row does not prove that an earlier request
 * never arrived or is not still being processed.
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
        created_at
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

  return {
    runId,
    status: row.status,
    source: "niconico",
    collectedAt: row.collected_at,
    createdAt: row.created_at,
  };
}
