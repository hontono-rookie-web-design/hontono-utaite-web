
-- BE3: Explicit video ordering within staged chunks.
-- BE3: ステージング済みチャンク内の動画順を明示する。
--
-- Nullable for compatibility with existing staging rows.
-- 既存のステージング行との互換性のため NULL を許可する。
-- New staging writes must always provide video_index.
-- 新規ステージング時は必ず video_index を指定する。
--
-- Legacy rows with NULL video_index cannot pass the updated collection verifier and must be re-staged.
-- video_index が NULL の旧行は新しい検証に通らないため、再ステージングが必要。

ALTER TABLE video_sync_staging_videos
ADD COLUMN video_index INTEGER
CHECK (video_index >= 0);

-- A video position must not be reused in the same chunk.
-- 同一チャンク内で動画の位置を重複させないこと。

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_video_sync_staging_video_position
ON video_sync_staging_videos (
    run_id,
    chunk_index,
    video_index
);
