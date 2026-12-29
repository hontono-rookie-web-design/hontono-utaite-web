import { bindings, defineConfig } from "cf/config";

// BE3: Configure a separate Worker for remote D1 integration testing.
// BE3: リモート D1 統合テスト専用の Worker を設定する。
export default defineConfig({
  worker: {
    name: "hontono-utaite-be3-integration-test",
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-12-06",

    env: {
      // BE3: Bind only the isolated BE3 test database.
      // BE3: 独立した BE3 テスト DB のみをバインドする。
      DB: bindings.d1({
        id: "5e735a19-9846-4ae1-8dbb-75192d2f916f",
        name: "hontono-utaite-be3-test",
      }),

      // BE3: Authentication secret for integration testing.
      // BE3: 統合テスト用の認証シークレット。
      BE3_TEST_API_TOKEN: bindings.secret(),

      // BE3: Keep Phase 9 remote publication disabled by default.
      // BE3: Phase 9 のリモート公開処理を既定で無効にする。
      BE3_PHASE9_TEST_ENABLED: bindings.text("false"),
    },
  },
});
