/**
 * BE3: Select the video data source without changing page contracts.
 * BE3: ページ側のデータ形式を変更せずに動画取得元を切り替える。
 *
 * Google Sheets remains the default.
 * Google Sheets を既定の取得元として維持する。
 *
 * Load the Sheets implementation only when needed.
 * 必要な場合にのみ Sheets の実装を読み込む。
 */

import type { VideoSheetItem, VideoStage } from "./fetchSheet.ts";
import { fetchActiveVideosD1 } from "./d1/video-active-reader.ts";

export type VideoDataSource = "sheets" | "d1";

interface PreparedStatement {
  bind(...values: string[]): PreparedStatement;
  all(): Promise<{ results: Record<string, unknown>[] }>;
}

export interface VideoSourceDatabase {
  prepare(sql: string): PreparedStatement;
}

type SheetFetcher = (status: string, stage?: VideoStage) => Promise<VideoSheetItem[]>;

export interface VideoSourceRequest {
  source?: VideoDataSource;
  eventId: string;
  status: string;
  stage?: VideoStage;
  database?: VideoSourceDatabase;
}

export class VideoDataSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoDataSourceError";
  }
}

/**
 * Fetch videos from the explicitly selected source.
 * 明示的に指定された取得元から動画データを取得する。
 *
 * Does not automatically fall back after a D1 failure.
 * D1 読み取り失敗時に自動フォールバックしない。
 */
export async function fetchVideosFromSource(
  request: VideoSourceRequest,
  sheetFetcher?: SheetFetcher,
): Promise<VideoSheetItem[]> {
  if (
    !request ||
    typeof request.status !== "string" ||
    !request.status.trim() ||
    typeof request.eventId !== "string" ||
    !request.eventId.trim()
  ) {
    throw new VideoDataSourceError("Invalid video source request");
  }

  const source = request.source ?? "sheets";

  if (source === "sheets") {
    // BE3: Avoid loading Next.js aliases during isolated D1 tests.
    // BE3: D1 の独立テストでは Next.js のエイリアスを読み込まない。
    const fetcher = sheetFetcher ?? (await import("./fetchSheet.ts")).fetchVideosSheet;

    return fetcher(request.status, request.stage);
  }

  if (source !== "d1") {
    throw new VideoDataSourceError("Unsupported video data source");
  }

  if (!request.database) {
    throw new VideoDataSourceError("D1 database binding is missing");
  }

  // BE3: Require a ready active collection for this event and status.
  // BE3: 対象イベントと参加区分に公開済みコレクションが必要。
  const active = await request.database
    .prepare(
      `SELECT a.collection_id
       FROM video_active_collections AS a
       JOIN video_collection_versions AS v
         ON v.collection_id = a.collection_id
        AND v.event_id = a.event_id
        AND v.status = a.status
       WHERE a.event_id = ?
         AND a.status = ?
         AND v.state = 'ready'`,
    )
    .bind(request.eventId, request.status)
    .all();

  if (!active || !Array.isArray(active.results) || active.results.length !== 1) {
    throw new VideoDataSourceError("No active D1 collection for the requested event and status");
  }

  return fetchActiveVideosD1(request.database, request.eventId, request.status, request.stage);
}
