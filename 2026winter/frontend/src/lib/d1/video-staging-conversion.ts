/**
 * BE3: Convert staged Niconico records to D1 video fields.
 * BE3: ステージング済みのニコニコのレコードを D1 の動画フィールドに変換する。
 *
 * The staged records must already be collected, enriched, and classified by the trusted Python backend.
 * ステージング済みレコードは信頼できる Python バックエンドで収集・情報補完・分類済みであること。
 *
 * Does not read or write the database.
 * データベースの読み書きは行わない。
 */

export interface ConvertedStagingVideo {
  video_id: string;
  title: string;
  user_id: string | null;
  user_name: string | null;
  posted_at: string;
  description: string;
  duration_time: number;
  view_count: number;
  like_count: number;
  comment_count: number;
  mylist_count: number;
  video_url: string;
  thumbnail_url: string | null;
  status: string;
  excluded: boolean;
}

export class StagingConversionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingConversionError";
  }
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new StagingConversionError("Invalid staged Niconico video");
  }

  return value as Record<string, unknown>;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new StagingConversionError(`Invalid Niconico ${field}`);
  }

  return value;
}

function requireCount(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new StagingConversionError(`Invalid Niconico ${field}`);
  }

  return value;
}

function optionalString(value: unknown, field: string): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value !== "string") {
    throw new StagingConversionError(`Invalid Niconico ${field}`);
  }

  return value;
}

/**
 * Convert one enriched and classified Niconico video.
 * 情報補完・分類済みのニコニコ動画を 1 件変換する。
 *
 * The caller supplies the collection's trusted status.
 * 呼び出し元が収集データの信頼できるステータスを指定する。
 * An individual record cannot silently change category.
 * 個別レコードによる暗黙の区分変更は許可しない。
 */
export function convertStagedNiconicoVideo(input: unknown, status: string): ConvertedStagingVideo {
  const video = requireRecord(input);

  const collectionStatus = requireString(status, "collection status");

  if (video.status !== collectionStatus) {
    throw new StagingConversionError("Staged video status does not match collection");
  }

  if (typeof video.excluded !== "boolean") {
    throw new StagingConversionError("Missing or invalid exclusion classification");
  }

  const videoId = requireString(video.contentId, "video ID");
  
  // Accept regular videos, Nico Nico Movie Maker videos, and Niconico Shorts.
  // 通常動画、ニコニコムービーメーカー動画、ニコニコショートの ID を受け付ける。
  if (!/^(sm|nm|ss)\d+$/.test(videoId)) {
    throw new StagingConversionError("Invalid Niconico video ID format");
  }

  const title = requireString(video.title, "title");

  const postedAt = requireString(video.startTime, "posting timestamp");

  if (!Number.isFinite(Date.parse(postedAt))) {
    throw new StagingConversionError("Invalid Niconico posting timestamp");
  }

  const userId = video.userId;

  if (
    userId !== null &&
    userId !== undefined &&
    typeof userId !== "string" &&
    (typeof userId !== "number" || !Number.isSafeInteger(userId) || userId < 0)
  ) {
    throw new StagingConversionError("Invalid Niconico user ID");
  }

  const normalizedUserId = userId === null || userId === undefined ? null : String(userId);

  if (normalizedUserId !== null && normalizedUserId.length === 0) {
    throw new StagingConversionError("Invalid Niconico user ID");
  }

  const description =
    video.description === null || video.description === undefined ? "" : video.description;

  if (typeof description !== "string") {
    throw new StagingConversionError("Invalid Niconico description");
  }

  return {
    video_id: videoId,
    title,
    user_id: normalizedUserId,
    user_name: optionalString(video.userName, "username"),
    posted_at: postedAt,
    description,
    duration_time: requireCount(video.lengthSeconds, "duration"),
    view_count: requireCount(video.viewCounter, "view count"),
    // Matches the existing Python build_row fallback.
    // 既存の Python の build_row と同じフォールバックを使う。
    like_count: requireCount(video.likeCounter ?? 0, "like count"),
    comment_count: requireCount(video.commentCounter, "comment count"),
    mylist_count: requireCount(video.mylistCounter, "mylist count"),
    video_url: `https://www.nicovideo.jp/watch/${videoId}`,
    thumbnail_url: optionalString(video.thumbnailUrl, "thumbnail URL"),
    status: collectionStatus,
    excluded: video.excluded,
  };
}

/**
 * Convert all videos for a collection.
 * 収集データの全動画を変換する。
 *
 * Rejects duplicate IDs rather than silently overwriting records.
 * ID が重複した場合はレコードを暗黙に上書きせず拒否する。
 */
export function convertStagedNiconicoVideos(
  inputs: unknown[],
  status: string,
): ConvertedStagingVideo[] {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new StagingConversionError("Staged video collection is empty");
  }

  const seenIds = new Set<string>();

  return inputs.map((input) => {
    const converted = convertStagedNiconicoVideo(input, status);

    if (seenIds.has(converted.video_id)) {
      throw new StagingConversionError("Duplicate staged video ID");
    }

    seenIds.add(converted.video_id);

    return converted;
  });
}
