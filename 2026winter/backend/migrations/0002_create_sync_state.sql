
-- BE3: Track video synchronization revisions.
-- BE3: 動画同期のリビジョンを追跡する。
-- Each participation category has its own revision.
-- 参加区分ごとにリビジョンを管理する。

CREATE TABLE IF NOT EXISTS video_sync_state (
    status TEXT PRIMARY KEY,
    revision INTEGER NOT NULL DEFAULT 0
        CHECK (revision >= 0),
    last_synced_at TEXT
);
