import { bindings, defineConfig, defineWorker } from "cf/config";
import { loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  // Workerで使用する環境変数のみを読み込む。
  const env = loadEnv(mode ?? "production", process.cwd(), [
    "EVENT_PHASE",
    "SPREADSHEET_ID_VIDEOS",
    "SPREADSHEET_ID_VOTEFORM",
    "SPREADSHEET_ID_VOTECOUNTS",
    "VINEXT_KV_CACHE_ID",
    "VIDEO_DATA_SOURCE",
    "VIDEO_D1_DATABASE_ID",
  ]);

  // KV名前空間IDが未設定の場合はデプロイを中断する。
  const kvCacheId = env.VINEXT_KV_CACHE_ID?.trim();
  if (!kvCacheId) {
    throw new Error(
      "VINEXT_KV_CACHE_ID is required. Set it in Cloudflare Build environment variables.",
    );
  }

  // BE3: Enable D1 only when explicitly configured.
  // BE3: 明示的に設定された場合のみ D1 を有効化する。
  const videoDataSource = env.VIDEO_DATA_SOURCE?.trim() || "sheets";
  const videoD1Id = env.VIDEO_D1_DATABASE_ID?.trim();

  if (!["sheets", "d1"].includes(videoDataSource)) {
    throw new Error("Unsupported VIDEO_DATA_SOURCE");
  }

  if (videoDataSource === "d1" && !videoD1Id) {
    throw new Error("VIDEO_D1_DATABASE_ID is required for D1 mode");
  }

  return {
    worker: defineWorker({
      name: "2026winter-utaite",

      entrypoint: "vinext/server/fetch-handler",

      compatibilityDate: "2026-12-02",
      compatibilityFlags: ["global_fetch_strictly_public"],

      // プレビューURLを有効化
      previewUrls: true,

      // 静的アセットの配信設定
      assets: {
        htmlHandling: "none",
        notFoundHandling: "none",
        runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
      },

      // サーバー側で使用する環境変数をWorkerに渡す。
      env: {
        ASSETS: bindings.assets(),

        VINEXT_KV_CACHE: bindings.kv({
          id: kvCacheId,
        }),

        EVENT_PHASE: bindings.text(env.EVENT_PHASE || "before"),

        SPREADSHEET_ID_VIDEOS: bindings.text(env.SPREADSHEET_ID_VIDEOS || ""),

        SPREADSHEET_ID_VOTEFORM: bindings.text(env.SPREADSHEET_ID_VOTEFORM || ""),

        SPREADSHEET_ID_VOTECOUNTS: bindings.text(env.SPREADSHEET_ID_VOTECOUNTS || ""),

        VINEXT_KV_CACHE_ID: bindings.text(kvCacheId),

        // BE3: Authentication secret for the internal video sync API.
        // BE3: 内部動画同期API用の認証シークレット。
        // Keep the value out of source code and load it from .dev.vars locally.
        // 値はソースコードに記載せず、ローカルでは.dev.varsから読み込む。
        VIDEO_SYNC_API_TOKEN: bindings.secret(),

        // BE3: Google Sheets remains the default video source.
        // BE3: 動画取得元の既定値は Google Sheets とする。
        VIDEO_DATA_SOURCE: bindings.text(videoDataSource),

        // BE3: Register D1 only with an explicitly supplied database ID.
        // BE3: DB ID が明示された場合にのみ D1 を登録する。
        ...(videoDataSource === "d1" && videoD1Id
          ? {
              VIDEO_D1: bindings.d1({
                id: videoD1Id,
                name: "hontono-utaite-be3-test",
              }),
            }
          : {}),
      },

      // Workerのログおよびトレースを有効化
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
