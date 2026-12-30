/**
 * BE3: Internal video synchronization API route.
 * BE3: 内部動画同期 API ルート。
 *
 * Authentication is handled by video-sync-http.ts.
 * 認証は video-sync-http.ts が担当する。
 * Database writes remain disabled.
 * データベースへの書き込みは引き続き無効。
 *
 * No production secret is configured yet.
 * 本番用シークレットはまだ未設定。
 */

import { env } from "cloudflare:workers";

import { handleVideoSyncHttpRequest } from "../../../../lib/d1/video-sync-http.ts";

export const dynamic = "force-dynamic";

// Read the Worker secret without embedding a value in the frontend bundle or repository.
// フロントエンドのバンドルやリポジトリに値を埋め込まずに Worker のシークレットを読み込む。
function getVideoSyncSecret(): string | undefined {
  const bindings = env as unknown as Record<string, unknown>;

  const secret = bindings.VIDEO_SYNC_API_TOKEN;

  return typeof secret === "string" ? secret : undefined;
}

export async function POST(request: Request): Promise<Response> {
  return handleVideoSyncHttpRequest(request, getVideoSyncSecret());
}

export async function GET(request: Request): Promise<Response> {
  return handleVideoSyncHttpRequest(request, getVideoSyncSecret());
}
