/**
 * BE3: Read-only final synchronization retry inspection.
 *
 * Checks both the staging registry and completed-run
 * registry in one database query.
 *
 * Does not execute synchronization or modify D1.
 *
 * A committed result establishes consistency between
 * the two stored registries. It does not independently
 * authenticate an external retry request.
 */

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
}

interface RetryDatabase {
  prepare(sql: string): PreparedStatement;
}

export type FinalRetryState = "missing" | "pending" | "verified" | "committed";

export interface FinalRetryStatus {
  runId: string;
  state: FinalRetryState;
  videoCount: number | null;
  videoIdsSha256: string | null;
}

export class FinalRetryVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinalRetryVerificationError";
  }
}

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

function fail(message: string): never {
  throw new FinalRetryVerificationError(message);
}

/**
 * Inspect the stored outcome of a synchronization run.
 *
 * The single SELECT obtains both registries together.
 *
 * "verified" means the completed-run registry does
 * not contain this run. It is NOT an authorization
 * to execute the synchronization immediately.
 *
 * "committed" requires a matching completed-run row
 * with a matching source, status, collection timestamp,
 * fingerprint and video count.
 */
export async function inspectFinalSyncRetry(
  database: RetryDatabase,
  inputRunId: string,
): Promise<FinalRetryStatus> {
  if (typeof inputRunId !== "string" || !RUN_ID_PATTERN.test(inputRunId)) {
    return fail("Invalid final retry run ID");
  }

  const runId = inputRunId.toLowerCase();

  const row = await database
    .prepare(
      `
      SELECT
        s.run_id AS staging_run_id,
        s.state AS staging_state,
        s.status AS staging_status,
        s.source AS staging_source,
        s.collected_at AS staging_collected_at,
        s.expected_video_count,
        s.video_ids_sha256 AS staging_fingerprint,

        c.run_id AS completed_run_id,
        c.status AS completed_status,
        c.source AS completed_source,
        c.collected_at AS completed_collected_at,
        c.video_count AS completed_video_count,
        c.video_ids_sha256 AS completed_fingerprint

      FROM (SELECT ? AS run_id) AS requested

      LEFT JOIN video_sync_staging_runs AS s
        ON s.run_id = requested.run_id

      LEFT JOIN video_sync_runs AS c
        ON c.run_id = requested.run_id
      `,
    )
    .bind(runId)
    .first();

  if (!row) {
    return fail("Incomplete final retry status query");
  }

  const stagingExists = row.staging_run_id !== null;
  const completedExists = row.completed_run_id !== null;

  if (!stagingExists) {
    if (completedExists) {
      return fail("Completed synchronization has no staging record");
    }

    return {
      runId,
      state: "missing",
      videoCount: null,
      videoIdsSha256: null,
    };
  }

  if (
    row.staging_run_id !== runId ||
    row.staging_source !== "niconico" ||
    typeof row.staging_status !== "string" ||
    row.staging_status.length === 0 ||
    typeof row.staging_collected_at !== "string" ||
    !Number.isFinite(Date.parse(row.staging_collected_at)) ||
    typeof row.expected_video_count !== "number" ||
    !Number.isSafeInteger(row.expected_video_count) ||
    row.expected_video_count <= 0 ||
    typeof row.staging_fingerprint !== "string" ||
    !SHA256_PATTERN.test(row.staging_fingerprint)
  ) {
    return fail("Invalid staging retry metadata");
  }

  if (
    row.staging_state !== "pending" &&
    row.staging_state !== "verified" &&
    row.staging_state !== "committed"
  ) {
    return fail("Invalid staging retry state");
  }

  if (!completedExists) {
    if (row.staging_state === "committed") {
      return fail("Committed staging collection has no completed run");
    }

    return {
      runId,
      state: row.staging_state,
      videoCount: row.expected_video_count,
      videoIdsSha256: row.staging_fingerprint,
    };
  }

  // Completed records must correspond to committed
  // staging collections, never pending or verified ones.
  if (row.staging_state !== "committed") {
    return fail("Completed synchronization has uncommitted staging");
  }

  // A historical completed run without fingerprint
  // metadata cannot establish safe retry identity.
  if (
    row.completed_run_id !== runId ||
    row.completed_source !== row.staging_source ||
    row.completed_status !== row.staging_status ||
    row.completed_collected_at !== row.staging_collected_at ||
    typeof row.completed_video_count !== "number" ||
    !Number.isSafeInteger(row.completed_video_count) ||
    row.completed_video_count !== row.expected_video_count ||
    typeof row.completed_fingerprint !== "string" ||
    !SHA256_PATTERN.test(row.completed_fingerprint) ||
    row.completed_fingerprint !== row.staging_fingerprint
  ) {
    return fail("Completed synchronization metadata mismatch");
  }

  return {
    runId,
    state: "committed",
    videoCount: row.expected_video_count,
    videoIdsSha256: row.staging_fingerprint,
  };
}
