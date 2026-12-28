/**
 * BE3: Register a unique video synchronization run.
 * BE3: 一意の動画同期実行を登録する。
 *
 * This generates parameterized SQL only.
 * パラメータ化した SQL の生成のみを行う。
 * It does not perform database writes.
 * データベースには書き込まない。
 *
 * The registration must later execute inside the same D1 batch as revision guards and video writes.
 * 登録はリビジョンチェックと動画書き込みと同じ D1 バッチ内で実行すること。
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
