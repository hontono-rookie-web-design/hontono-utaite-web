/**
 * BE3: Execute validated video metadata upserts through D1.
 * BE3: 検証済みの動画メタデータを D1 で UPSERT する。
 *
 * This module does not expose an HTTP endpoint.
 * このモジュールは HTTP エンドポイントを公開しない。
 * Category-scoped deletion is not enabled yet.
 * 区分別の削除はまだ無効。
 */

import { buildVideoUpserts } from "./video-sql.ts";
import { validateVideoSyncPayload } from "./video-sync.ts";

type D1Value = string | number | null;

interface PreparedStatement {
  bind(...values: D1Value[]): PreparedStatement;
}

interface BatchDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<unknown>;
}

export async function executeVideoUpsertBatch(
  database: BatchDatabase,
  input: unknown,
): Promise<void> {
  // Validate before preparing or executing any SQL.
  // SQL の準備や実行の前に検証する。
  const payload = validateVideoSyncPayload(input);
  const statements = buildVideoUpserts(payload.videos);

  const prepared = statements.map(({ sql, params }) => database.prepare(sql).bind(...params));

  await database.batch(prepared);
}
