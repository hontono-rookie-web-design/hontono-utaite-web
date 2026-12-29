
/**
 * BE3: Type declaration for the Cloudflare Worker environment.
 * BE3: Cloudflare Worker 環境の型宣言。
 *
 * The runtime provides this module during Worker execution.
 * Worker 実行時にはランタイムがこのモジュールを提供する。
 *
 * This declaration allows TypeScript checks to run without
 * generating Cloudflare types beforehand.
 * Cloudflare の型生成を事前に実行せずに型チェックできるようにする。
 */

declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
}
