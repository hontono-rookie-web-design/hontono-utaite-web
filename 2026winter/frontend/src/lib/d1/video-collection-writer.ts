/**
 * BE3: Prepare unpublished, versioned D1 video collections.
 * BE3: 未公開のバージョン付き D1 動画コレクションを準備する。
 *
 * Internal use only. Do not expose these functions through public HTTP routes.
 * 内部専用。公開 HTTP ルートから呼び出さないこと。
 *
 * Publication and readiness verification are implemented separately.
 * 公開処理と準備完了の検証は別途実装する。
 */

import {
  convertStagedNiconicoVideos,
  type ConvertedStagingVideo,
} from "./video-staging-conversion.ts";

type D1Value = string | number | null;

interface PreparedStatement {
  bind(...values: D1Value[]): PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
  all(): Promise<{ results: Record<string, unknown>[] }>;
  run(): Promise<unknown>;
}

export interface CollectionWriteDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<unknown>;
}

export interface CollectionRegistration {
  collectionId: string;
  eventId: string;
  status: string;
  expectedVideoCount: number;
}

export class CollectionWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CollectionWriteError";
  }
}

// BE3: Keep batches small until remote performance is verified.
// BE3: リモートで性能を確認するまで小さなバッチを使用する。
export const COLLECTION_WRITE_BATCH_SIZE = 50;

const VIDEO_COLUMNS = [
  "video_id",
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
  "excluded",
] as const;

function validateRegistration(input: CollectionRegistration): void {
  if (
    !input ||
    typeof input.collectionId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(input.collectionId) ||
    typeof input.eventId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(input.eventId) ||
    typeof input.status !== "string" ||
    input.status.trim().length === 0 ||
    !Number.isSafeInteger(input.expectedVideoCount) ||
    input.expectedVideoCount <= 0
  ) {
    throw new CollectionWriteError("Invalid collection registration");
  }
}

async function requirePreparingCollection(
  db: CollectionWriteDatabase,
  collectionId: string,
): Promise<CollectionRegistration> {
  const row = await db
    .prepare(
      `SELECT collection_id, event_id, status,
              expected_video_count, state
       FROM video_collection_versions
       WHERE collection_id = ?`,
    )
    .bind(collectionId)
    .first();

  if (!row || row.state !== "preparing") {
    throw new CollectionWriteError("Collection is not preparing");
  }

  if (
    typeof row.event_id !== "string" ||
    typeof row.status !== "string" ||
    typeof row.expected_video_count !== "number"
  ) {
    throw new CollectionWriteError("Invalid stored collection metadata");
  }

  return {
    collectionId,
    eventId: row.event_id,
    status: row.status,
    expectedVideoCount: row.expected_video_count,
  };
}

/**
 * Register a collection without publishing it.
 * 公開せずにコレクションを登録する。
 *
 * An identical registration may be retried while preparing.
 * 準備中であれば同一の登録を再試行できる。
 */
export async function registerVersionedCollection(
  db: CollectionWriteDatabase,
  input: CollectionRegistration,
): Promise<void> {
  validateRegistration(input);

  await db
    .prepare(
      `INSERT INTO video_collection_versions
         (collection_id, event_id, status, expected_video_count)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(collection_id) DO NOTHING`,
    )
    .bind(input.collectionId, input.eventId, input.status, input.expectedVideoCount)
    .run();

  const stored = await requirePreparingCollection(db, input.collectionId);

  if (
    stored.eventId !== input.eventId ||
    stored.status !== input.status ||
    stored.expectedVideoCount !== input.expectedVideoCount
  ) {
    throw new CollectionWriteError("Conflicting collection registration");
  }
}

function videoValues(video: ConvertedStagingVideo): D1Value[] {
  return [
    video.video_id,
    video.title,
    video.user_id,
    video.user_name,
    video.posted_at,
    video.description,
    video.duration_time,
    video.view_count,
    video.like_count,
    video.comment_count,
    video.mylist_count,
    video.video_url,
    video.thumbnail_url,
    video.excluded ? 1 : 0,
  ];
}

function matchesStoredVideo(row: Record<string, unknown>, video: ConvertedStagingVideo): boolean {
  const expected = videoValues(video);

  return VIDEO_COLUMNS.every((column, index) => row[column] === expected[index]);
}

/**
 * Append one validated batch to an unpublished collection.
 * 未公開コレクションに検証済みの動画バッチを追加する。
 *
 * Retry behavior:
 * 再試行時の動作：
 *
 * - Identical video records are accepted.
 * - 同一の動画レコードは受け付ける。
 * - Conflicting records are rejected.
 * - 内容が異なるレコードは拒否する。
 * - No published collection may be changed.
 * - 公開済みコレクションは変更できない。
 *
 * The caller must provide trusted, previously collected Niconico records.
 * 呼び出し元は事前に収集した信頼できるニコニコ動画データを渡すこと。
 */
export async function appendVersionedVideoBatch(
  db: CollectionWriteDatabase,
  collectionId: string,
  inputs: unknown[],
): Promise<number> {
  if (
    typeof collectionId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(collectionId) ||
    !Array.isArray(inputs) ||
    inputs.length === 0 ||
    inputs.length > COLLECTION_WRITE_BATCH_SIZE
  ) {
    throw new CollectionWriteError("Invalid collection batch");
  }

  const collection = await requirePreparingCollection(db, collectionId);

  // BE3: Reuse authoritative Niconico conversion and duplicate checks.
  // BE3: 既存のニコニコ変換処理と重複チェックを再利用する。
  const videos = convertStagedNiconicoVideos(inputs, collection.status);

  // BE3: Reject an unexpectedly empty converted batch.
  // BE3: 変換後のバッチが予期せず空になった場合は拒否する。
  if (videos.length === 0) {
    throw new CollectionWriteError("Converted collection batch is empty");
  }

  const placeholders = VIDEO_COLUMNS.map(() => "?").join(", ");

  const insertSql = `
    INSERT INTO video_collection_items
      (collection_id, ${VIDEO_COLUMNS.join(", ")})
    VALUES (?, ${placeholders})
    ON CONFLICT(collection_id, video_id) DO NOTHING
  `;

  const statements = videos.map((video) =>
    db.prepare(insertSql).bind(collectionId, ...videoValues(video)),
  );

  // BE3: Database triggers reject conflicting records inside the transaction.
  // BE3: DB トリガーで競合レコードをトランザクション内から拒否する。
  try {
    await db.batch(statements);
  } catch (error) {
    // BE3: Do not report a partially rejected batch as successful.
    // BE3: 拒否されたバッチを成功として扱わない。
    throw new CollectionWriteError(
      "Collection batch transaction failed: " +
        (error instanceof Error ? error.message : String(error)),
    );
  }

  // BE3: Verify every stored row after execution, including retries.
  // BE3: 再試行を含め、実行後に保存された全レコードを照合する。
  const ids = videos.map((video) => video.video_id);
  const idPlaceholders = ids.map(() => "?").join(", ");

  const result = await db
    .prepare(
      `SELECT ${VIDEO_COLUMNS.join(", ")}
       FROM video_collection_items
       WHERE collection_id = ?
         AND video_id IN (${idPlaceholders})`,
    )
    .bind(collectionId, ...ids)
    .all();

  const stored = new Map(result.results.map((row) => [row.video_id, row]));

  for (const video of videos) {
    const row = stored.get(video.video_id);

    if (!row || !matchesStoredVideo(row, video)) {
      throw new CollectionWriteError("Conflicting stored video record");
    }
  }

  // BE3: Reject a concurrent readiness transition.
  // BE3: 同時に準備完了へ遷移した場合は拒否する。
  await requirePreparingCollection(db, collectionId);

  return videos.length;
}
