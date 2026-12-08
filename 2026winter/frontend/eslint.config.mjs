import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  // Next.js、React、React Hooksの推奨ルール
  ...nextVitals,

  // TypeScript向けの推奨ルール
  ...nextTs,

  // Next.jsおよびvinextのビルド成果物・自動生成ファイルを
  // ESLintの検査対象から除外する。
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "dist/**",
    ".vinext/**",
    ".cloudflare/**",
  ]),
]);

export default eslintConfig;