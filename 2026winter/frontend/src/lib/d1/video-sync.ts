/**
 * BE3: Validate video synchronization requests.
 * BE3: 動画同期リクエストを検証する。
 *
 * This module performs validation only.
 * このモジュールは検証のみを行う。
 * It does not connect to D1 or modify any records.
 * D1 への接続やレコードの変更は行わない。
 */
export interface VideoSyncItem {
  video_id: string;
  title: string;
  status: string;
  user_id?: string;
  user_name?: string;
  posted_at?: string;
  description?: string;
  duration_time?: number;
  view_count?: number;
  like_count?: number;
  comment_count?: number;
  mylist_count?: number;
  video_url?: string;
  thumbnail_url?: string;
  excluded?: boolean;
}

export interface VideoSyncPayload {
  status: string;
  videos: VideoSyncItem[];
}

const MAX_VIDEOS = 1000;
const MAX_VIDEO_ID_LENGTH = 128;
const MAX_TITLE_LENGTH = 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateMetadata(video: Record<string, unknown>): Partial<VideoSyncItem> {
  const result: Record<string, string | number | boolean> = {};

  const stringFields = [
    "user_id",
    "user_name",
    "posted_at",
    "description",
    "video_url",
    "thumbnail_url",
  ] as const;

  const numberFields = [
    "duration_time",
    "view_count",
    "like_count",
    "comment_count",
    "mylist_count",
  ] as const;

  for (const field of stringFields) {
    if (!(field in video)) continue;

    if (typeof video[field] !== "string" || video[field].length > 10000) {
      throw new Error(`Invalid ${field}`);
    }

    result[field] = video[field];
  }

  for (const field of numberFields) {
    if (!(field in video)) continue;

    const value = video[field];

    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Invalid ${field}`);
    }

    result[field] = value;
  }

  if ("excluded" in video) {
    if (typeof video.excluded !== "boolean") {
      throw new Error("Invalid excluded");
    }

    result.excluded = video.excluded;
  }

  return result;
}

export function validateVideoSyncPayload(input: unknown): VideoSyncPayload {
  if (!isRecord(input)) {
    throw new Error("Invalid sync payload");
  }

  const { status, videos } = input;

  // Only the existing rookie category is supported by this initial prototype.
  // この初期試作版では既存のルーキー区分のみをサポートする。
  if (status !== "ルーキー") {
    throw new Error("Unsupported sync status");
  }

  if (!Array.isArray(videos) || videos.length === 0 || videos.length > MAX_VIDEOS) {
    throw new Error("Invalid video count");
  }

  const seenIds = new Set<string>();
  const validated: VideoSyncItem[] = [];

  for (const video of videos) {
    if (!isRecord(video)) {
      throw new Error("Invalid video record");
    }

    const { video_id, title, status: videoStatus } = video;

    if (typeof video_id !== "string" || !video_id.trim() || video_id.length > MAX_VIDEO_ID_LENGTH) {
      throw new Error("Invalid video_id");
    }

    if (typeof title !== "string" || !title.trim() || title.length > MAX_TITLE_LENGTH) {
      throw new Error("Invalid video title");
    }

    if (videoStatus !== status) {
      throw new Error("Video status does not match sync scope");
    }

    const id = video_id.trim();

    if (seenIds.has(id)) {
      throw new Error(`Duplicate video_id: ${id}`);
    }

    seenIds.add(id);

    validated.push({
      video_id: id,
      title,
      status,
      ...validateMetadata(video),
    });
  }

  return {
    status,
    videos: validated,
  };
}
