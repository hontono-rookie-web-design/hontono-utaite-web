/**
 * BE3: Build a staging collection registration statement.
 * BE3: ステージング用コレクションの登録 SQL を生成する。
 *
 * Registration declares one complete verified-source collection.
 * 登録では検証済みソースの収集データ全体を宣言する。
 *
 * This module does not execute SQL or modify D1.
 * このモジュールは SQL の実行や D1 の変更を行わない。
 */

import type { D1Statement } from "./video-sql.ts";

export interface StagingRegistration {
  runId: string;
  status: string;
  source: "niconico";
  collectedAt: string;
  expectedVideoCount: number;
  expectedChunkCount: number;
  videoIdsSha256: string;
}

export class StagingRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingRegistrationError";
  }
}

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SHA256_PATTERN = /^[0-9a-f]{64}$/i;

const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Validate the collection manifest and prepare registration.
 * 収集データのマニフェストを検証し、登録文を準備する。
 *
 * The database supplies the initial pending state.
 * 初期状態の pending はデータベース側で設定する。
 *
 * Registration does not authorize a final commit.
 * 登録のみでは最終コミットを許可しない。
 */
export function buildStagingRegistration(input: StagingRegistration): D1Statement {
  if (!input || typeof input.runId !== "string" || !RUN_ID_PATTERN.test(input.runId)) {
    throw new StagingRegistrationError("Invalid staging run ID");
  }

  if (
    typeof input.status !== "string" ||
    input.status.trim().length === 0 ||
    input.status !== input.status.trim()
  ) {
    throw new StagingRegistrationError("Invalid staging status");
  }

  if (input.source !== "niconico") {
    throw new StagingRegistrationError("Invalid staging source");
  }

  if (
    typeof input.collectedAt !== "string" ||
    !TIMESTAMP_PATTERN.test(input.collectedAt) ||
    !Number.isFinite(Date.parse(input.collectedAt)) ||
    new Date(input.collectedAt).toISOString() !== input.collectedAt
  ) {
    throw new StagingRegistrationError("Invalid collection timestamp");
  }

  if (
    !Number.isSafeInteger(input.expectedVideoCount) ||
    input.expectedVideoCount <= 0 ||
    !Number.isSafeInteger(input.expectedChunkCount) ||
    input.expectedChunkCount <= 0 ||
    input.expectedChunkCount > input.expectedVideoCount
  ) {
    throw new StagingRegistrationError("Invalid staging collection counts");
  }

  if (typeof input.videoIdsSha256 !== "string" || !SHA256_PATTERN.test(input.videoIdsSha256)) {
    throw new StagingRegistrationError("Invalid staging collection fingerprint");
  }

  // Register only immutable collection metadata.
  // 変更不可の収集データのメタデータのみを登録する。
  return {
    sql: `
      INSERT INTO video_sync_staging_runs (
        run_id,
        status,
        source,
        collected_at,
        expected_video_count,
        expected_chunk_count,
        video_ids_sha256
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `.trim(),

    params: [
      input.runId.toLowerCase(),
      input.status,
      "niconico",
      input.collectedAt,
      input.expectedVideoCount,
      input.expectedChunkCount,
      input.videoIdsSha256.toLowerCase(),
    ],
  };
}
