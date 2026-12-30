/**
 * BE3: Validate the backend-to-Worker sync request.
 * BE3: バックエンドから Worker への同期リクエストを検証する。
 *
 * This module validates request structure only.
 * このモジュールはリクエスト構造の検証のみを行う。
 * It does not authenticate callers, verify collection completeness, or modify D1.
 * 呼び出し元の認証、収集データの完全性の検証、D1 の変更は行わない。
 */

import { validateVideoSyncPayload } from "./video-sync.ts";

export interface VideoSyncRequest {
  schemaVersion: 1;
  source: "niconico";
  runId: string;
  collectedAt: string;
  videoCount: number;
  payload: ReturnType<typeof validateVideoSyncPayload>;
}

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const ALLOWED_KEYS = new Set([
  "schemaVersion",
  "source",
  "runId",
  "collectedAt",
  "videoCount",
  "payload",
]);

export function validateVideoSyncRequest(input: unknown): VideoSyncRequest {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("Invalid synchronization request");
  }

  const request = input as Record<string, unknown>;

  if (Object.keys(request).some((key) => !ALLOWED_KEYS.has(key))) {
    throw new Error("Unsupported synchronization request field");
  }

  if (request.schemaVersion !== 1) {
    throw new Error("Unsupported synchronization schema version");
  }

  if (request.source !== "niconico") {
    throw new Error("Unsupported synchronization source");
  }

  if (typeof request.runId !== "string" || !RUN_ID_PATTERN.test(request.runId)) {
    throw new Error("Invalid synchronization run ID");
  }

  if (
    typeof request.collectedAt !== "string" ||
    !TIMESTAMP_PATTERN.test(request.collectedAt) ||
    !Number.isFinite(Date.parse(request.collectedAt)) ||
    new Date(request.collectedAt).toISOString() !== request.collectedAt
  ) {
    throw new Error("Invalid collection timestamp");
  }

  // Reuse the existing video payload validator.
  // 既存の動画ペイロード検証処理を再利用する。
  const payload = validateVideoSyncPayload(request.payload);

  if (
    typeof request.videoCount !== "number" ||
    !Number.isSafeInteger(request.videoCount) ||
    request.videoCount !== payload.videos.length
  ) {
    throw new Error("Video count mismatch");
  }

  return {
    schemaVersion: 1,
    source: "niconico",
    runId: request.runId.toLowerCase(),
    collectedAt: request.collectedAt,
    videoCount: payload.videos.length,
    payload,
  };
}
