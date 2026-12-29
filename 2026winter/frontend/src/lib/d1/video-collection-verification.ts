/**
 * BE3: Compare a prepared collection with verified Niconico staging.
 * BE3: 準備済みコレクションと検証済みニコニコステージングを照合する。
 *
 * Read-only preflight. Does not finalize or publish a collection.
 * 読み取り専用の事前検証。コレクションの確定や公開は行わない。
 *
 * The finalizer must independently guard the verified source.
 * 最終確定処理では検証済みの元データを別途保護すること。
 */

import {
  convertStagedNiconicoVideos,
  type ConvertedStagingVideo,
} from "./video-staging-conversion.ts";
import { loadVerifiedStagingSnapshot } from "./video-staging-snapshot.ts";

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
  all(): Promise<{ results: Record<string, unknown>[] }>;
}

interface QueryResult {
  results: Record<string, unknown>[];
}

export interface CollectionVerificationDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<QueryResult[]>;
}

export interface CollectionVerificationRequest {
  collectionId: string;
  eventId: string;
  runId: string;
}

export interface CollectionVerificationResult {
  collectionId: string;
  eventId: string;
  runId: string;
  status: string;
  videoCount: number;
  videoIdsSha256: string;
  stagingRevision: number;
}

export class CollectionVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CollectionVerificationError";
  }
}

const COLLECTION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const EVENT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const VIDEO_FIELDS = [
  "title",
  "user_id",
  "user_name",
  "posted_at",
  "description",
  "duration_time",
  "view_count",
  "like_count",
  "comment_count",
  "mylist_count",
  "video_url",
  "thumbnail_url",
] as const;

function validateRequest(input: CollectionVerificationRequest): void {
  if (
    !input ||
    typeof input.collectionId !== "string" ||
    !COLLECTION_ID_PATTERN.test(input.collectionId) ||
    typeof input.eventId !== "string" ||
    !EVENT_ID_PATTERN.test(input.eventId) ||
    typeof input.runId !== "string" ||
    !RUN_ID_PATTERN.test(input.runId)
  ) {
    throw new CollectionVerificationError("Invalid collection verification request");
  }
}

function matchesVideo(row: Record<string, unknown>, video: ConvertedStagingVideo): boolean {
  if (
    row.video_id !== video.video_id ||
    row.excluded !== (video.excluded ? 1 : 0) ||
    row.deleted !== 0
  ) {
    return false;
  }

  return VIDEO_FIELDS.every((field) => row[field] === video[field]);
}

/**
 * Compare all prepared records against a verified staging snapshot.
 * 準備済みの全レコードを検証済みステージングと照合する。
 *
 * Rejects missing, unexpected, duplicated or mismatched records.
 * 欠落、余分なレコード、重複、内容の不一致を拒否する。
 *
 * This function does not authorize publication.
 * この関数だけでは公開を許可しない。
 */
export async function verifyPreparedCollection(
  database: CollectionVerificationDatabase,
  input: CollectionVerificationRequest,
): Promise<CollectionVerificationResult> {
  validateRequest(input);

  // BE3: Load the authoritative staging data from D1.
  // BE3: D1 から正本となるステージングデータを取得する。
  const snapshot = await loadVerifiedStagingSnapshot(database, input.runId);

  const verification = snapshot.verification;

  // BE3: Reuse the established Niconico conversion contract.
  // BE3: 既存のニコニコ動画変換規約を再利用する。
  const expectedVideos = convertStagedNiconicoVideos(snapshot.videos, verification.status);

  const collection = await database
    .prepare(
      `
      SELECT
        collection_id,
        event_id,
        status,
        expected_video_count,
        state
      FROM video_collection_versions
      WHERE collection_id = ?
      `,
    )
    .bind(input.collectionId)
    .first();

  if (
    !collection ||
    collection.collection_id !== input.collectionId ||
    collection.event_id !== input.eventId ||
    collection.status !== verification.status ||
    collection.state !== "preparing" ||
    collection.expected_video_count !== verification.videoCount ||
    expectedVideos.length !== verification.videoCount
  ) {
    throw new CollectionVerificationError("Collection metadata does not match verified staging");
  }

  // BE3: Compare every stored video, not only its ID.
  // BE3: 動画 ID だけでなく保存された全動画の内容を照合する。
  const result = await database
    .prepare(
      `
      SELECT
        video_id,
        title,
        user_id,
        user_name,
        posted_at,
        description,
        duration_time,
        view_count,
        like_count,
        comment_count,
        mylist_count,
        video_url,
        thumbnail_url,
        excluded,
        deleted
      FROM video_collection_items
      WHERE collection_id = ?
      ORDER BY video_id
      `,
    )
    .bind(input.collectionId)
    .all();

  if (
    !result ||
    !Array.isArray(result.results) ||
    result.results.length !== verification.videoCount
  ) {
    throw new CollectionVerificationError("Prepared collection video count mismatch");
  }

  const storedVideos = new Map<string, Record<string, unknown>>();

  for (const row of result.results) {
    if (typeof row.video_id !== "string" || storedVideos.has(row.video_id)) {
      throw new CollectionVerificationError("Invalid or duplicate stored video ID");
    }

    storedVideos.set(row.video_id, row);
  }

  for (const video of expectedVideos) {
    const stored = storedVideos.get(video.video_id);

    if (!stored || !matchesVideo(stored, video)) {
      throw new CollectionVerificationError(
        `Prepared video does not match verified staging: ${video.video_id}`,
      );
    }
  }

  // BE3: Recheck the collection state after the comparison.
  // BE3: 照合後にコレクションの状態を再確認する。
  const finalState = await database
    .prepare(
      `
      SELECT state, expected_video_count
      FROM video_collection_versions
      WHERE collection_id = ?
      `,
    )
    .bind(input.collectionId)
    .first();

  if (
    finalState?.state !== "preparing" ||
    finalState.expected_video_count !== verification.videoCount
  ) {
    throw new CollectionVerificationError("Collection changed during verification");
  }

  return {
    collectionId: input.collectionId,
    eventId: input.eventId,
    runId: verification.runId,
    status: verification.status,
    videoCount: verification.videoCount,
    videoIdsSha256: verification.videoIdsSha256,
    stagingRevision: verification.stagingRevision,
  };
}
