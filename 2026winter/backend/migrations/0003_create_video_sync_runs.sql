
-- BE3: Track completed video synchronization runs.
--
-- run_id is globally unique to prevent reusing a
-- synchronization request for another category.
--
-- Rows must be written in the same transaction as
-- video synchronization changes.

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
