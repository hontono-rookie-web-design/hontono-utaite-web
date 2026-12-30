/**
 * BE3: Read-only final synchronization retry inspection.
 * BE3: 最終同期の再試行に向けた読み取り専用の確認。
 *
 * Checks both the staging registry and completed-run registry in one database query.
 * 一つのクエリでステージングと完了済み実行の両レジストリを確認する。
 *
 * Does not execute synchronization or modify D1.
 * 同期の実行や D1 の変更は行わない。
 *
 * A committed result establishes consistency between the two stored registries. It does not independently authenticate an external retry request.
 * committed は保存済みの両レジストリの整合性を示す。外部からの再試行リクエストを単独で認証するものではない。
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
 * 保存された同期実行結果を確認する。
 *
 * The single SELECT obtains both registries together.
 * 一つの SELECT で両レジストリをまとめて取得する。
 *
 * "verified" means the completed-run registry does not contain this run. It is NOT an authorization to execute the synchronization immediately.
 * "verified" は完了済み実行レジストリにこの実行がないことを示す。即時の同期実行を許可するものではない。
 *
 * "committed" requires a matching completed-run row with a matching source, status, collection timestamp, fingerprint and video count.
 * "committed" にはソース、ステータス、収集日時、フィンガープリント、動画件数が一致する完了済み実行行が必要。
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

  // Completed records must correspond to committed staging collections, never pending or verified ones.
  // 完了レコードは committed のステージングデータにのみ対応し、pending や verified には対応しないこと。
  if (row.staging_state !== "committed") {
    return fail("Completed synchronization has uncommitted staging");
  }

  // A historical completed run without fingerprint metadata cannot establish safe retry identity.
  // フィンガープリント情報がない過去の完了済み実行では再試行対象の同一性を安全に確認できない。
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
