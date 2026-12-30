/**
 * BE3: Build revision guards for an atomic D1 batch.
 * BE3: アトミックな D1 バッチ用のリビジョンガードを構築する。
 *
 * The first statement rejects a missing sync state row.
 * 最初の文は同期状態の行がない場合に処理を拒否する。
 * The second rejects a stale revision.
 * 次の文はリビジョンが古い場合に処理を拒否する。
 *
 * These statements must execute in the SAME D1 batch as the video synchronization writes.
 * これらの文は必ず動画同期の書き込みと同じ D1 バッチで実行すること。
 */

import type { D1Statement } from "./video-sql.ts";
import { buildRevisionGuard } from "./video-revision.ts";

export function buildRevisionGuards(status: string, expectedRevision: number): D1Statement[] {
  // Validate before preparing any statements.
  // 各文を準備する前に検証する。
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
