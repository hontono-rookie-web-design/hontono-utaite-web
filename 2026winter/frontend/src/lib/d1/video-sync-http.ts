/**
 * BE3: Internal video sync HTTP handler.
 * BE3: 内部動画同期用 HTTP ハンドラー。
 *
 * Authentication is checked before method validation.
 * HTTP メソッドの検証前に認証を確認する。
 *
 * Database writes are disabled unless a trusted caller
 * explicitly enables execution and supplies an executor.
 * 信頼された呼び出し元が実行を明示的に有効化し、
 * 実行関数を指定しない限り、データベースへの書き込みは無効。
 */

import { verifyVideoSyncAuthorization } from "./video-sync-auth.ts";
import { readVideoSyncJsonBody, VideoSyncBodyError } from "./video-sync-body.ts";
import {
  validateFinalStagingSyncRequest,
  FinalStagingSyncRequestError,
} from "./video-staging-final-request.ts";

import type { FinalSyncResult } from "./video-staging-final-executor.ts";

export interface VideoSyncHttpExecution {
  enabled: boolean;
  execute: (runId: string) => Promise<FinalSyncResult>;
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Handle an authenticated internal synchronization request.
 * 認証済みの内部同期リクエストを処理する。
 *
 * The optional execution dependency is trusted server-side
 * configuration, not a value supplied by the HTTP caller.
 * オプションの実行依存関係は信頼されたサーバー側の設定であり、
 * HTTP 呼び出し元が指定する値ではない。
 *
 * Without an enabled executor, authorized POST requests
 * always return 503 without reading their bodies.
 * 有効な実行関数がない場合、認証済み POST は本文を読み取らず
 * 必ず 503 を返す。
 */
export async function handleVideoSyncHttpRequest(
  request: Request,
  configuredSecret: string | undefined,
  execution?: VideoSyncHttpExecution,
): Promise<Response> {
  const authorization = request.headers.get("authorization");

  const authorized = await verifyVideoSyncAuthorization(authorization, configuredSecret);

  // Never reveal endpoint details to unauthenticated callers.
  // 未認証の呼び出し元にはエンドポイントの詳細を開示しないこと。
  if (!authorized) {
    return jsonResponse(401, {
      error: "Unauthorized",
    });
  }

  if (request.method !== "POST") {
    return new Response(
      JSON.stringify({
        error: "Method not allowed",
      }),
      {
        status: 405,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          Allow: "POST",
        },
      },
    );
  }

  // Fail closed unless execution is explicitly enabled.
  // 実行が明示的に有効化されていなければ安全側で拒否する。
  if (execution?.enabled !== true || typeof execution.execute !== "function") {
    return jsonResponse(503, {
      error: "Video synchronization is not enabled",
    });
  }

  let runId: string;

  try {
    // Read and validate only the requested staging run ID.
    // 対象のステージング実行 ID のみを読み取り、検証する。
    const body = await readVideoSyncJsonBody(request);

    const validated = validateFinalStagingSyncRequest(body);

    runId = validated.runId;
  } catch (error) {
    if (error instanceof VideoSyncBodyError) {
      return jsonResponse(error.status, {
        error: error.message,
      });
    }

    if (error instanceof FinalStagingSyncRequestError) {
      return jsonResponse(400, {
        error: error.message,
      });
    }

    // Do not expose unexpected internal errors.
    // 予期しない内部エラーの詳細は公開しない。
    return jsonResponse(500, {
      error: "Internal synchronization error",
    });
  }

  try {
    // Only the verified run ID is passed to the executor.
    // 検証済みの実行 ID のみを実行関数へ渡す。
    const result = await execution.execute(runId);

    return jsonResponse(200, {
      runId: result.runId,
      outcome: result.outcome,
      videoCount: result.videoCount,
      videoIdsSha256: result.videoIdsSha256,
    });
  } catch {
    // Never expose SQL details or internal exception messages.
    // SQL の詳細や内部例外メッセージを公開しないこと。
    return jsonResponse(500, {
      error: "Video synchronization failed",
    });
  }
}
