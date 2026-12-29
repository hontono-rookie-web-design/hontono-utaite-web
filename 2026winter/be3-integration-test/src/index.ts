/**
 * BE3: Isolated Cloudflare D1 integration test Worker.
 * BE3: Cloudflare D1 の独立統合テスト用 Worker。
 *
 * Legacy write endpoints remain disabled.
 * 以前の書き込みエンドポイントは無効のままにする。
 */

import { verifyVideoSyncAuthorization } from "../../frontend/src/lib/d1/video-sync-auth.ts";
import {
  fetchVideosFromSource,
  VideoDataSourceError,
} from "../../frontend/src/lib/video-data-source.ts";

import {
  publishPhase9TestCollection,
  Phase9PublicationError,
  PHASE9_EVENT_ID,
  PHASE9_STATUS,
} from "./phase9-publication.ts";

interface Env {
  DB: D1Database;
  BE3_TEST_API_TOKEN?: string;
  BE3_PHASE9_TEST_ENABLED?: string;
}

const LEGACY_TEST_PATHS = new Set(["/test/upload", "/test/verify", "/test/sync"]);

const PHASE9_PUBLISH_PATH = "/test/phase9/publish";
const PHASE9_READ_PATH = "/test/phase9/videos";

// BE3: Isolated Worker for synthetic integration testing.
// BE3: 合成データを使用する独立統合テスト用 Worker。
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // BE3: Provide the existing read-only database health check.
    // BE3: 既存の読み取り専用 DB ヘルスチェックを提供する。
    if (url.pathname === "/health" && request.method === "GET") {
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

    const isLegacy = LEGACY_TEST_PATHS.has(url.pathname);
    const isPublish = url.pathname === PHASE9_PUBLISH_PATH;
    const isRead = url.pathname === PHASE9_READ_PATH;

    // BE3: Reject unrecognized endpoints.
    // BE3: 未登録のエンドポイントを拒否する。
    if (!isLegacy && !isPublish && !isRead) {
      return new Response("Not Found", { status: 404 });
    }

    // BE3: Use GET for reads and POST for existing test operations.
    // BE3: 読み取りには GET、既存テスト操作には POST を使用する。
    const expectedMethod = isRead ? "GET" : "POST";

    if (request.method !== expectedMethod) {
      return Response.json(
        { error: "Method not allowed" },
        {
          status: 405,
          headers: { Allow: expectedMethod },
        },
      );
    }

    // BE3: Require authentication for every recognized test endpoint.
    // BE3: すべての既知のテストエンドポイントで認証を必須とする。
    const authorized = await verifyVideoSyncAuthorization(
      request.headers.get("authorization"),
      env.BE3_TEST_API_TOKEN,
    );

    if (!authorized) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // BE3: Read through the actual frontend source-selection layer.
    // BE3: 実際のフロントエンド取得元選択処理を通して読み取る。
    if (isRead) {
      try {
        const videos = await fetchVideosFromSource({
          source: "d1",
          eventId: PHASE9_EVENT_ID,
          status: PHASE9_STATUS,
          database: env.DB,
        });

        // BE3: Return only identifiers and counts for the test.
        // BE3: テスト用に ID と件数のみ返す。
        return Response.json({
          eventId: PHASE9_EVENT_ID,
          status: PHASE9_STATUS,
          count: videos.length,
          videoIds: videos.map((video) => video.videoId),
        });
      } catch (error) {
        if (
          error instanceof VideoDataSourceError &&
          error.message === "No active D1 collection for the requested event and status"
        ) {
          return Response.json({ error: "No published collection" }, { status: 404 });
        }

        // BE3: Do not expose database errors to HTTP clients.
        // BE3: HTTP クライアントへ DB エラーを公開しない。
        return Response.json({ error: "Phase 9 read failed" }, { status: 500 });
      }
    }

    // BE3: Keep all legacy write endpoints disabled.
    // BE3: 以前の書き込みエンドポイントを無効のまま維持する。
    if (isLegacy) {
      return Response.json({ error: "Integration test writes are disabled" }, { status: 503 });
    }

    // BE3: Publication requires separate explicit enablement.
    // BE3: 公開操作には別途明示的な有効化を必須とする。
    if (env.BE3_PHASE9_TEST_ENABLED !== "true") {
      return Response.json({ error: "Phase 9 test disabled" }, { status: 503 });
    }

    try {
      // BE3: Never replace an existing active collection.
      // BE3: 既存のアクティブコレクションを置き換えない。
      const existing = await env.DB.prepare(
        `SELECT collection_id
         FROM video_active_collections
         WHERE event_id = ?
           AND status = ?`,
      )
        .bind(PHASE9_EVENT_ID, PHASE9_STATUS)
        .first<{ collection_id: string }>();

      if (existing) {
        return Response.json({ error: "Active collection already exists" }, { status: 409 });
      }

      // BE3: Retain the existing fixed synthetic publication workflow.
      // BE3: 既存の固定合成データ公開処理を維持する。
      const result = await publishPhase9TestCollection(env.DB);

      return Response.json(result);
    } catch (error) {
      if (
        error instanceof Phase9PublicationError &&
        error.message === "Active collection already exists"
      ) {
        return Response.json({ error: "Active collection already exists" }, { status: 409 });
      }

      return Response.json({ error: "Phase 9 publication failed" }, { status: 500 });
    }
  },
};
