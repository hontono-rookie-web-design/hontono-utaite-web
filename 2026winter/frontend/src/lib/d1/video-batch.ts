/**
 * BE3: Execute validated video metadata upserts through D1.
 *
 * This module does not expose an HTTP endpoint.
 * Category-scoped deletion is not enabled yet.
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
  const payload = validateVideoSyncPayload(input);
  const statements = buildVideoUpserts(payload.videos);

  const prepared = statements.map(({ sql, params }) => database.prepare(sql).bind(...params));

  await database.batch(prepared);
}
