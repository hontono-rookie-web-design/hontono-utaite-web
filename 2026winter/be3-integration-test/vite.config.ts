import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

// BE3: Build only the isolated D1 integration test Worker.
// BE3: 独立した D1 統合テスト用 Worker のみをビルドする。
export default defineConfig({
  plugins: [cloudflare()],
});
