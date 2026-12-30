
-- BE3: Track completed video synchronization runs.
-- BE3: 完了した動画同期の実行履歴を記録する。
--
-- run_id is globally unique to prevent reusing a synchronization request for another category.
-- 別の参加区分での同期リクエストの再利用を防ぐため、run_id は全体で一意とする。
--
-- Rows must be written in the same transaction as video synchronization changes.
-- 動画同期の変更と同じトランザクションで行を書き込むこと。

CREATE TABLE IF NOT EXISTS video_sync_runs (
    run_id TEXT PRIMARY KEY NOT NULL,
    status TEXT NOT NULL,
    source TEXT NOT NULL
        CHECK (source = 'niconico'),
    collected_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_video_sync_runs_status
    ON video_sync_runs (status);
