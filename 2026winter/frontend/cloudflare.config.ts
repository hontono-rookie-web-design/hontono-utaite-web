import { bindings, defineConfig, defineWorker } from "cf/config";
import { loadEnv } from "vite";

const BE3_TEST_DATABASE_ID = "5e735a19-9846-4ae1-8dbb-75192d2f916f";
const BE3_TEST_WORKER_NAME = "hontono-utaite-be3-frontend-test";

export default defineConfig(({ mode }) => {
  // BE3: Use a separate, explicitly selected test mode.
  // BE3: 明示的に選択された独立テストモードを使用する。
  const isBe3Test = mode === "be3-test";

  // BE3: Preserve existing production environment loading.
  // BE3: 既存の本番環境変数の読み込みを維持する。
  const env = loadEnv(isBe3Test ? "production" : (mode ?? "production"), process.cwd(), [
    "EVENT_PHASE",
    "SPREADSHEET_ID_VIDEOS",
    "SPREADSHEET_ID_VOTEFORM",
    "SPREADSHEET_ID_VOTECOUNTS",
    "VINEXT_KV_CACHE_ID",
    "VIDEO_DATA_SOURCE",
    "VIDEO_D1_DATABASE_ID",
  ]);

  // BE3: Never share the production cache in isolated test mode.
  // BE3: 独立テストモードでは本番キャッシュを共有しない。
  const kvCacheId = isBe3Test
    ? process.env.BE3_FRONTEND_TEST_KV_ID?.trim()
    : env.VINEXT_KV_CACHE_ID?.trim();

  if (!kvCacheId) {
    throw new Error(
      isBe3Test
        ? "BE3_FRONTEND_TEST_KV_ID is required for isolated testing"
        : "VINEXT_KV_CACHE_ID is required. Set it in Cloudflare Build environment variables.",
    );
  }

  // BE3: Force the isolated preview to use the test D1 database.
  // BE3: 独立プレビューではテスト用 D1 データベースを強制的に使用する。
  const videoDataSource = isBe3Test ? "d1" : env.VIDEO_DATA_SOURCE?.trim() || "sheets";
  const videoD1Id = isBe3Test ? BE3_TEST_DATABASE_ID : env.VIDEO_D1_DATABASE_ID?.trim();

  if (!["sheets", "d1"].includes(videoDataSource)) {
    throw new Error("Unsupported VIDEO_DATA_SOURCE");
  }

  if (videoDataSource === "d1" && !videoD1Id) {
    throw new Error("VIDEO_D1_DATABASE_ID is required for D1 mode");
  }

  return {
    worker: defineWorker({
      // BE3: Never deploy the isolated preview under the production name.
      // BE3: 独立プレビューを本番 Worker 名でデプロイしない。
      name: isBe3Test ? BE3_TEST_WORKER_NAME : "2026winter-utaite",

      entrypoint: "vinext/server/fetch-handler",

      compatibilityDate: "2026-12-02",
      compatibilityFlags: ["global_fetch_strictly_public"],

      previewUrls: true,

      assets: {
        htmlHandling: "none",
        notFoundHandling: "none",
        runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
      },

      env: {
        ASSETS: bindings.assets(),

        VINEXT_KV_CACHE: bindings.kv({
          id: kvCacheId,
        }),

        // BE3: Use the Rookie phase only in the isolated preview.
        // BE3: 独立プレビューでのみルーキー期間を使用する。
        EVENT_PHASE: bindings.text(isBe3Test ? "rookie" : env.EVENT_PHASE || "before"),

        SPREADSHEET_ID_VIDEOS: bindings.text(isBe3Test ? "" : env.SPREADSHEET_ID_VIDEOS || ""),

        SPREADSHEET_ID_VOTEFORM: bindings.text(isBe3Test ? "" : env.SPREADSHEET_ID_VOTEFORM || ""),

        SPREADSHEET_ID_VOTECOUNTS: bindings.text(
          isBe3Test ? "" : env.SPREADSHEET_ID_VOTECOUNTS || "",
        ),

        VINEXT_KV_CACHE_ID: bindings.text(kvCacheId),

        // BE3: The isolated frontend preview is read-only.
        // BE3: 独立フロントエンドプレビューは読み取り専用とする。
        // Do not require the production sync secret in the test Worker.
        // テスト Worker では本番同期シークレットを要求しない。
        ...(isBe3Test
          ? {}
          : {
              VIDEO_SYNC_API_TOKEN: bindings.secret(),
            }),

        VIDEO_DATA_SOURCE: bindings.text(videoDataSource),

        ...(videoDataSource === "d1" && videoD1Id
          ? {
              VIDEO_D1: bindings.d1({
                id: videoD1Id,
                name: "hontono-utaite-be3-test",
              }),
            }
          : {}),
      },

      observability: {
        logs: {
          enabled: true,
          headSamplingRate: 1,
          invocationLogs: true,
          persist: true,
        },
        traces: {
          enabled: true,
          headSamplingRate: 1,
          persist: true,
        },
      },
    }),
  };
});
