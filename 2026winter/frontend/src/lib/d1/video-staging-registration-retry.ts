/**
 * BE3: Register a staging collection with safe retry handling.
 * BE3: 安全な再試行処理を備えたステージング登録。
 *
 * A failed D1 response does not prove that registration failed.
 * D1 の応答失敗だけでは登録失敗と断定できない。
 *
 * Existing registration metadata must match exactly.
 * 既存の登録メタデータは完全に一致する必要がある。
 *
 * No video records are modified.
 * 動画レコードは変更しない。
 */

import {
  buildStagingRegistration,
  type StagingRegistration,
} from "./video-staging-registration.ts";

interface RegistrationPreparedStatement {
  bind(...values: (string | number | null)[]): RegistrationPreparedStatement;
  run(): Promise<unknown>;
  first(): Promise<Record<string, unknown> | null>;
}

interface RegistrationDatabase {
  prepare(sql: string): RegistrationPreparedStatement;
}

export interface StagingRegistrationResult {
  runId: string;
  outcome: "registered" | "already_registered";
}

export class StagingRegistrationConflictError extends Error {
  constructor() {
    super("Staging registration conflicts with existing metadata");
    this.name = "StagingRegistrationConflictError";
  }
}

/**
 * Inspect the stored registration after a failed insert.
 * INSERT 失敗後に保存済みの登録情報を確認する。
 *
 * Compare all immutable manifest fields, including collected_at.
 * collected_at を含む変更不可の全マニフェスト項目を比較する。
 */
async function inspectRegistration(
  database: RegistrationDatabase,
  runId: string,
): Promise<Record<string, unknown> | null> {
  return database
    .prepare(
      `
      SELECT
        run_id,
        status,
        source,
        collected_at,
        expected_video_count,
        expected_chunk_count,
        video_ids_sha256,
        state
      FROM video_sync_staging_runs
      WHERE run_id = ?
      `,
    )
    .bind(runId)
    .first();
}

function matchesRegistration(row: Record<string, unknown>, input: StagingRegistration): boolean {
  return (
    row.run_id === input.runId.toLowerCase() &&
    row.status === input.status &&
    row.source === "niconico" &&
    row.collected_at === input.collectedAt &&
    row.expected_video_count === input.expectedVideoCount &&
    row.expected_chunk_count === input.expectedChunkCount &&
    row.video_ids_sha256 === input.videoIdsSha256.toLowerCase() &&
    (row.state === "pending" || row.state === "verified" || row.state === "committed")
  );
}

/**
 * Register one collection, recovering from uncertain D1 responses.
 * D1 の応答結果が不確かな場合にも対応して収集データを登録する。
 *
 * Never overwrite an existing run.
 * 既存の実行記録は上書きしない。
 *
 * A matching existing run is safe to resume.
 * 一致する既存の実行記録は安全に再開できる。
 */
export async function registerStagingCollection(
  database: RegistrationDatabase,
  input: StagingRegistration,
): Promise<StagingRegistrationResult> {
  // Validate before performing database operations.
  // データベース操作の前に入力を検証する。
  const statement = buildStagingRegistration(input);
  const runId = input.runId.toLowerCase();

  try {
    await database
      .prepare(statement.sql)
      .bind(...statement.params)
      .run();

    return {
      runId,
      outcome: "registered",
    };
  } catch (originalError) {
    let existing: Record<string, unknown> | null;

    try {
      // Read the authoritative stored registration.
      // 正本となる保存済みの登録情報を読み取る。
      existing = await inspectRegistration(database, runId);
    } catch (inspectionError) {
      // Preserve both errors when recovery inspection fails.
      // 復旧確認にも失敗した場合は両方のエラーを保持する。
      throw new AggregateError(
        [originalError, inspectionError],
        "Staging registration outcome is uncertain",
      );
    }

    if (existing === null) {
      // Do not claim success when no registration exists.
      // 登録が存在しない場合は成功扱いしない。
      throw originalError;
    }

    if (!matchesRegistration(existing, input)) {
      throw new StagingRegistrationConflictError();
    }

    return {
      runId,
      outcome: "already_registered",
    };
  }
}
