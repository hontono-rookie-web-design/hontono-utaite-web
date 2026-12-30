/**
 * BE3: Validate the configured frontend video data source.
 * BE3: フロントエンドの動画データ取得元の設定を検証する。
 *
 * This module does not depend on the Cloudflare runtime.
 * このモジュールは Cloudflare ランタイムに依存しない。
 */

import type { VideoDataSource } from "./video-data-source.ts";

/**
 * Google Sheets remains the default unless D1 is explicitly selected.
 * D1 が明示的に指定されない限り Google Sheets を既定値とする。
 */
export function resolveVideoDataSource(value: unknown): VideoDataSource {
  if (value === undefined || value === "" || value === "sheets") {
    return "sheets";
  }

  if (value === "d1") {
    return "d1";
  }

  throw new Error("Unsupported VIDEO_DATA_SOURCE setting");
}
