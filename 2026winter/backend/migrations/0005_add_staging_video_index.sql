
-- BE3: Explicit video ordering within staged chunks.
--
-- Nullable for compatibility with existing staging rows.
-- New staging writes must always provide video_index.
--
-- Legacy rows with NULL video_index cannot pass the
-- updated collection verifier and must be re-staged.

ALTER TABLE video_sync_staging_videos
ADD COLUMN video_index INTEGER
CHECK (video_index >= 0);

-- A video position must not be reused in the same chunk.

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_video_sync_staging_video_position
ON video_sync_staging_videos (
    run_id,
    chunk_index,
    video_index
);
