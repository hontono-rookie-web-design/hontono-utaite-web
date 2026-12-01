
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  // Next.js、React、React Hooksの推奨ルール
  ...nextVitals,

  // TypeScript向けの推奨ルール
  ...nextTs,

  // 静的解析の対象となるルールをerrorとして扱う。
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "react-hooks/set-state-in-effect": "error",
      "react-hooks/purity": "error",
    },
  },

  // eslint-config-nextのデフォルトignoreを設定
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default eslintConfig;
