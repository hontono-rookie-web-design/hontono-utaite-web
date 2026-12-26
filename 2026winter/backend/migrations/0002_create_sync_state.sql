
-- BE3: Track video synchronization revisions.
-- Each participation category has its own revision.

CREATE TABLE IF NOT EXISTS video_sync_state (
    status TEXT PRIMARY KEY,
    revision INTEGER NOT NULL DEFAULT 0
        CHECK (revision >= 0),
    last_synced_at TEXT
);
