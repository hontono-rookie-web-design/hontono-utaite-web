/**
 * BE3: Internal video sync HTTP handler.
 * BE3: 内部動画同期用 HTTP ハンドラー。
 *
 * Authentication is checked before method validation.
 * HTTP メソッドの検証前に認証を確認する。
 * Database writes are intentionally disabled.
 * データベースへの書き込みは意図的に無効化している。
 */

import { verifyVideoSyncAuthorization } from "./video-sync-auth.ts";

function jsonResponse(status: number, error: string): Response {
  return Response.json(
    { error },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

export async function handleVideoSyncHttpRequest(
  request: Request,
  configuredSecret: string | undefined,
): Promise<Response> {
  const authorization = request.headers.get("authorization");

  const authorized = await verifyVideoSyncAuthorization(authorization, configuredSecret);

  // Never reveal endpoint details to unauthenticated callers.
  // 未認証の呼び出し元にはエンドポイントの詳細を開示しないこと。
  if (!authorized) {
    return jsonResponse(401, "Unauthorized");
  }

  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        Allow: "POST",
      },
    });
  }

  // No request body is read and no D1 operation is performed.
  // リクエスト本文の読み取りも D1 の操作も行わない。
  // The write endpoint will be enabled in a later milestone.
  // 書き込み用エンドポイントは後のマイルストーンで有効化する。
  return jsonResponse(503, "Video synchronization is not enabled");
}
