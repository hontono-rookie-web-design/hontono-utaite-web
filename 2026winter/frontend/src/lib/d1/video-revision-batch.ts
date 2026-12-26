/**
 * BE3: Build revision guards for an atomic D1 batch.
 *
 * The first statement rejects a missing sync state row.
 * The second rejects a stale revision.
 *
 * These statements must execute in the SAME D1 batch
 * as the video synchronization writes.
 */

import type { D1Statement } from "./video-sql.ts";
import { buildRevisionGuard } from "./video-revision.ts";

export function buildRevisionGuards(status: string, expectedRevision: number): D1Statement[] {
  // Validate before preparing any statements.
  const revisionGuard = buildRevisionGuard(status, expectedRevision);

  const missingStateGuard: D1Statement = {
    sql: `
      INSERT INTO video_sync_state (status, revision)
      SELECT ?, NULL
      WHERE NOT EXISTS (
        SELECT 1
        FROM video_sync_state
        WHERE status = ?
      )
    `.trim(),
    params: [status, status],
  };

  return [missingStateGuard, revisionGuard];
}
