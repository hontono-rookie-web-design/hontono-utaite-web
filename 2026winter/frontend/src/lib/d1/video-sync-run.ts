/**
 * BE3: Register a unique video synchronization run.
 *
 * This generates parameterized SQL only.
 * It does not perform database writes.
 *
 * The registration must later execute inside the
 * same D1 batch as revision guards and video writes.
 */

import type { VideoSyncRequest } from "./video-sync-contract.ts";
import type { D1Statement } from "./video-sql.ts";

export function buildVideoSyncRunRegistration(request: VideoSyncRequest): D1Statement {
  return {
    sql: `
      INSERT INTO video_sync_runs
        (run_id, status, source, collected_at)
      VALUES (?, ?, ?, ?)
    `.trim(),
    params: [request.runId, request.payload.status, request.source, request.collectedAt],
  };
}
