/**
 * BE3: Select the video source for server-rendered pages.
 * BE3: サーバー描画ページ用の動画取得元を選択する。
 *
 * Google Sheets remains the default.
 * Google Sheets を既定の取得元として維持する。
 */

import { env } from "cloudflare:workers";

import type { VideoStage } from "./fetchSheet.ts";
import { fetchVideosFromSource, type VideoSourceDatabase } from "./video-data-source.ts";
import { resolveVideoDataSource } from "./video-source-config.ts";

const EVENT_ID = "2026winter";

interface VideoWorkerBindings {
  VIDEO_DATA_SOURCE?: string;
  VIDEO_D1?: VideoSourceDatabase;
}

/**
 * Fetch videos using the configured server-side data source.
 * サーバー側で設定された取得元から動画データを取得する。
 */
export async function fetchWebsiteVideos(status: string, stage?: VideoStage) {
  const bindings = env as unknown as VideoWorkerBindings;
  const source = resolveVideoDataSource(bindings.VIDEO_DATA_SOURCE);

  return fetchVideosFromSource({
    source,
    eventId: EVENT_ID,
    status,
    stage,
    database: source === "d1" ? bindings.VIDEO_D1 : undefined,
  });
}
