import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    // 移行テスト用のWorker名
    name: "2026winter-utaite-vinext",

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

    env: {
      ASSETS: bindings.assets(),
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
});