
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
  ]);

  // KV名前空間IDが未設定の場合はデプロイを中断する。
  const kvCacheId = env.VINEXT_KV_CACHE_ID?.trim();
  if (!kvCacheId) {
    throw new Error(
      "VINEXT_KV_CACHE_ID is required. Set it in Cloudflare Build environment variables.",
    );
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
        SPREADSHEET_ID_VIDEOS: bindings.text(
          env.SPREADSHEET_ID_VIDEOS || "",
        ),
        SPREADSHEET_ID_VOTEFORM: bindings.text(
          env.SPREADSHEET_ID_VOTEFORM || "",
        ),
        SPREADSHEET_ID_VOTECOUNTS: bindings.text(
          env.SPREADSHEET_ID_VOTECOUNTS || "",
        ),
        VINEXT_KV_CACHE_ID: bindings.text(kvCacheId),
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
