import { bindings, defineConfig } from "cf/config";

// BE3: Configure a separate Worker for remote D1 integration testing.
// BE3: リモート D1 統合テスト専用の Worker を設定する。
export default defineConfig({
  worker: {
    name: "hontono-utaite-be3-integration-test",
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-12-06",
    env: {
      DB: bindings.d1({
        id: "5e735a19-9846-4ae1-8dbb-75192d2f916f",
        name: "hontono-utaite-be3-test",
      }),

      // BE3: Authentication secret dedicated to the isolated integration Worker.
      // BE3: 独立した統合テスト用 Worker 専用の認証シークレット。
      BE3_TEST_API_TOKEN: bindings.secret(),
    },
  },
});
