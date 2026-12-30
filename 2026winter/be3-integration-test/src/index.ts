import { verifyVideoSyncAuthorization } from "../../frontend/src/lib/d1/video-sync-auth.ts";
import { uploadStagingCollection } from "../../frontend/src/lib/d1/video-staging-upload-coordinator.ts";
import { markStagedCollectionVerified } from "../../frontend/src/lib/d1/video-staging-transition.ts";
import { executeFinalStagingSync } from "../../frontend/src/lib/d1/video-staging-final-executor.ts";

import type { StagingUploadRequest } from "../../frontend/src/lib/d1/video-staging-upload-coordinator.ts";

interface Env {
  DB: D1Database;
  BE3_TEST_API_TOKEN?: string;
}

const TEST_RUN_ID = "abcdef12-1234-4123-8123-123456789abc";

const TEST_FIXTURE_SHA256 = "fab26a8a272eeac894a865237eda4a220ce89251806e31066a2bc652df871e99";

const MAX_REQUEST_BYTES = 64 * 1024;

// BE3: Accept only the exact Python-generated synthetic fixture.
// BE3: Python が生成した合成テスト用フィクスチャのみを受け付ける。
async function parseApprovedFixture(request: Request): Promise<StagingUploadRequest | null> {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
  ) {
    return null;
  }

  if (request.body === null) {
    return null;
  }

  const declaredLength = request.headers.get("content-length");

  if (
    declaredLength !== null &&
    (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_REQUEST_BYTES)
  ) {
    return null;
  }

  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalBytes += value.byteLength;

      if (totalBytes > MAX_REQUEST_BYTES) {
        await reader.cancel();
        return null;
      }

      parts.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;

  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }

  // BE3: Verify the exact request bytes before parsing or accessing D1.
  // BE3: JSON 解析や D1 アクセスの前にリクエストのバイト列を検証する。
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  const actualHash = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  if (actualHash !== TEST_FIXTURE_SHA256) {
    return null;
  }

  try {
    const input = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    ) as StagingUploadRequest;

    if (
      input?.registration?.runId !== TEST_RUN_ID ||
      input.registration.expectedVideoCount !== 5 ||
      input.registration.expectedChunkCount !== 1 ||
      input.chunks?.length !== 1 ||
      input.chunks[0]?.videos?.length !== 5
    ) {
      return null;
    }

    return input;
  } catch {
    return null;
  }
}

// BE3: Parse requests for the fixed synthetic integration run.
// BE3: 固定された合成データの統合テスト実行用リクエストを解析する。
async function isApprovedRunRequest(request: Request): Promise<boolean> {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
  ) {
    return false;
  }

  const declaredLength = request.headers.get("content-length");

  if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > 1024)) {
    return false;
  }

  let body: unknown;

  try {
    // BE3: Reject oversized request bodies.
    // BE3: サイズ上限を超えるリクエスト本文を拒否する。
    const text = await request.text();

    if (new TextEncoder().encode(text).byteLength > 1024) {
      return false;
    }

    body = JSON.parse(text);
  } catch {
    return false;
  }

  return (
    body !== null &&
    typeof body === "object" &&
    !Array.isArray(body) &&
    "runId" in body &&
    body.runId === TEST_RUN_ID &&
    Object.keys(body).length === 1
  );
}

// BE3: Isolated Worker for the approved synthetic integration test.
// BE3: 許可された合成データの統合テスト専用 Worker。
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // BE3: Check database availability using the application schema.
    // BE3: アプリケーションのスキーマを使用して DB の利用可否を確認する。
    if (request.method === "GET" && url.pathname === "/health") {
      try {
        const row = await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM video_sync_staging_runs",
        ).first<{ count: number }>();

        return Response.json({
          service: "be3-integration-test",
          database: "hontono-utaite-be3-test",
          databaseReady: row !== null,
          stagingRuns: row?.count ?? null,
        });
      } catch {
        return Response.json({ error: "Health check failed" }, { status: 503 });
      }
    }

    // BE3: Expose only the known integration-test routes.
    // BE3: 既知の統合テスト用ルートのみを公開する。
    if (
      url.pathname !== "/test/upload" &&
      url.pathname !== "/test/verify" &&
      url.pathname !== "/test/sync"
    ) {
      return new Response("Not Found", { status: 404 });
    }

    // BE3: Authenticate before handling any test operation.
    // BE3: すべてのテスト操作を処理する前に認証を確認する。
    const authorized = await verifyVideoSyncAuthorization(
      request.headers.get("authorization"),
      env.BE3_TEST_API_TOKEN,
    );

    if (!authorized) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (request.method !== "POST") {
      return Response.json(
        { error: "Method not allowed" },
        { status: 405, headers: { Allow: "POST" } },
      );
    }

    // BE3: Disable remote test writes after successful integration testing.
    // BE3: 統合テストの成功後はリモートテストの書き込みを無効にする。
    return Response.json({ error: "Integration test writes are disabled" }, { status: 503 });

    // BE3: Verify only the approved synthetic staging run.
    // BE3: 許可された合成データのステージング実行のみを検証する。
    if (url.pathname === "/test/verify") {
      if (!(await isApprovedRunRequest(request))) {
        return Response.json({ error: "Invalid test run ID or request" }, { status: 400 });
      }

      try {
        const result = await markStagedCollectionVerified(env.DB, TEST_RUN_ID);

        return Response.json(result);
      } catch {
        // BE3: Do not expose internal verification errors.
        // BE3: 内部検証エラーを公開しない。
        return Response.json({ error: "Test verification failed" }, { status: 500 });
      }
    }

    // BE3: Atomically commit only the fixed verified synthetic test run.
    // BE3: 固定された検証済みの合成テスト実行のみをアトミックにコミットする。
    if (url.pathname === "/test/sync") {
      if (!(await isApprovedRunRequest(request))) {
        return Response.json({ error: "Invalid test run ID or request" }, { status: 400 });
      }

      try {
        const result = await executeFinalStagingSync(env.DB, TEST_RUN_ID);

        return Response.json(result);
      } catch {
        // BE3: Do not expose internal synchronization errors.
        // BE3: 内部同期エラーを公開しない。
        return Response.json({ error: "Test synchronization failed" }, { status: 500 });
      }
    }

    // BE3: Validate the exact approved fixture before uploading.
    // BE3: アップロード前に許可済みフィクスチャを厳密に検証する。
    const fixture = await parseApprovedFixture(request);

    if (!fixture) {
      return Response.json({ error: "Invalid test fixture" }, { status: 400 });
    }

    try {
      const result = await uploadStagingCollection(env.DB, fixture);

      return Response.json(result);
    } catch {
      // BE3: Do not expose internal database errors to HTTP clients.
      // BE3: 内部データベースエラーを HTTP クライアントへ公開しない。
      return Response.json({ error: "Test upload failed" }, { status: 500 });
    }
  },
};
