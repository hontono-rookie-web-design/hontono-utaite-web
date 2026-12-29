/**
 * BE3: Build a guarded synchronization revision update.
 *
 * A stale revision causes a NOT NULL constraint error.
 *
 * Important:
 * The sync state row must already exist.
 * Missing rows are handled in a later integration step.
 */

import type { D1Statement } from "./video-sql.ts";
import { validateSyncRevision } from "./video-plan.ts";

export function buildRevisionGuard(status: string, expectedRevision: number): D1Statement {
  if (typeof status !== "string" || !status.trim()) {
    throw new Error("Invalid synchronization status");
  }

  validateSyncRevision(expectedRevision);

  if (expectedRevision >= Number.MAX_SAFE_INTEGER) {
    throw new Error("Synchronization revision overflow");
  }

  return {
    sql: `
      UPDATE video_sync_state
      SET revision = CASE
        WHEN revision = ?
          THEN revision + 1
        ELSE NULL
      END,
      last_synced_at = CURRENT_TIMESTAMP
      WHERE status = ?
    `.trim(),
    params: [expectedRevision, status],
  };
}
