import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  // Next.js、React、React Hooksの推奨ルール
  ...nextVitals,

  // TypeScript向けの推奨ルール
  ...nextTs,

  // ビルド時の生成ファイルを解析対象から除外
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".cloudflare/**",
  ]),
]);

export default eslintConfig;