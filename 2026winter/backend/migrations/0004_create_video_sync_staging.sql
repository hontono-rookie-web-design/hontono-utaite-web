
-- BE3: Temporary staging for verified Niconico collections.
--
-- Staging never modifies the production videos table.
-- A staged collection is not automatically authorized
-- for synchronization or deletion.
--
-- run_id identifies one complete collection.
-- chunk_index is zero-based.

CREATE TABLE IF NOT EXISTS video_sync_staging_runs (
    run_id TEXT PRIMARY KEY NOT NULL,
    status TEXT NOT NULL,
    source TEXT NOT NULL
        CHECK (source = 'niconico'),
    collected_at TEXT NOT NULL,
    expected_video_count INTEGER NOT NULL
        CHECK (expected_video_count > 0),
    expected_chunk_count INTEGER NOT NULL
        CHECK (expected_chunk_count > 0),
    video_ids_sha256 TEXT NOT NULL
        CHECK (length(video_ids_sha256) = 64),
    state TEXT NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'verified', 'committed')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Each chunk has a unique index within its collection.
-- Its checksum and count will be checked against the
-- uploaded video records by a later verification step.

CREATE TABLE IF NOT EXISTS video_sync_staging_chunks (
    run_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL
        CHECK (chunk_index >= 0),
    video_count INTEGER NOT NULL
        CHECK (video_count > 0 AND video_count <= 1000),
    chunk_sha256 TEXT NOT NULL
        CHECK (length(chunk_sha256) = 64),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (run_id, chunk_index),

    FOREIGN KEY (run_id)
        REFERENCES video_sync_staging_runs (run_id)
        ON DELETE CASCADE
);

-- Store each video separately so the database can reject
-- duplicate video IDs across different chunks of one run.
--
-- payload_json will contain the individual video metadata.
-- Schema validation is handled by the application.

CREATE TABLE IF NOT EXISTS video_sync_staging_videos (
    run_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    video_id TEXT NOT NULL
        CHECK (length(video_id) > 0),
    payload_json TEXT NOT NULL
        CHECK (length(payload_json) > 0),

    PRIMARY KEY (run_id, video_id),

    FOREIGN KEY (run_id, chunk_index)
        REFERENCES video_sync_staging_chunks (run_id, chunk_index)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_video_sync_staging_runs_state
    ON video_sync_staging_runs (state);

CREATE INDEX IF NOT EXISTS idx_video_sync_staging_videos_chunk
    ON video_sync_staging_videos (run_id, chunk_index);
