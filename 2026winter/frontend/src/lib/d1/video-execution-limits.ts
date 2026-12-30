/**
 * BE3: Validate D1 synchronization batch limits.
 * BE3: D1 同期バッチの上限を検証する。
 *
 * These checks run before preparing or executing SQL.
 * SQL の準備や実行の前にこれらのチェックを行う。
 */

import type { D1Statement } from "./video-sql.ts";

// Application-level safety limit, not a Cloudflare platform limit.
// Cloudflare の制限とは別にアプリケーションで設けた安全上限。
export const MAX_SYNC_STATEMENTS = 1500;

// Cloudflare D1 maximum bound parameters per query.
// Cloudflare D1 のクエリごとのバインドパラメータ数の上限。
export const MAX_D1_BOUND_PARAMETERS = 100;

export function validateVideoExecutionLimits(statements: D1Statement[]): void {
  if (statements.length === 0 || statements.length > MAX_SYNC_STATEMENTS) {
    throw new Error(`Invalid synchronization batch size: ${statements.length}`);
  }

  for (const statement of statements) {
    if (typeof statement.sql !== "string" || statement.sql.trim().length === 0) {
      throw new Error("Empty SQL statement");
    }

    if (!Array.isArray(statement.params) || statement.params.length > MAX_D1_BOUND_PARAMETERS) {
      throw new Error("Invalid D1 bound parameter count");
    }
  }
}
