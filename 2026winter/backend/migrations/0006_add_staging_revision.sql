
-- BE3: Track staged collection mutations.
--
-- The staging revision increases whenever chunk metadata
-- or video records are inserted, updated, or deleted.
--
-- Mutations are rejected after the run leaves 'pending'.
-- The future verified-state transition will compare the
-- current revision with the revision that was verified.

ALTER TABLE video_sync_staging_runs
ADD COLUMN staging_revision INTEGER NOT NULL DEFAULT 0
CHECK (staging_revision >= 0);

-- Collection identity and declared totals must remain
-- immutable after registration.

CREATE TRIGGER staging_run_metadata_immutable
BEFORE UPDATE OF
    run_id,
    status,
    source,
    collected_at,
    expected_video_count,
    expected_chunk_count,
    video_ids_sha256
ON video_sync_staging_runs
BEGIN
    SELECT RAISE(
        ABORT,
        'Staging collection metadata is immutable'
    );
END;

-- Chunk metadata mutations.

CREATE TRIGGER staging_chunk_insert_revision
AFTER INSERT ON video_sync_staging_chunks
BEGIN
    UPDATE video_sync_staging_runs
    SET staging_revision = staging_revision + 1
    WHERE run_id = NEW.run_id
      AND state = 'pending';

    SELECT RAISE(ABORT, 'Staging collection is not pending')
    WHERE changes() <> 1;
END;

CREATE TRIGGER staging_chunk_update_revision
AFTER UPDATE ON video_sync_staging_chunks
BEGIN
    SELECT RAISE(ABORT, 'Cannot move a staging chunk')
    WHERE NEW.run_id <> OLD.run_id
       OR NEW.chunk_index <> OLD.chunk_index;

    UPDATE video_sync_staging_runs
    SET staging_revision = staging_revision + 1
    WHERE run_id = NEW.run_id
      AND state = 'pending';

    SELECT RAISE(ABORT, 'Staging collection is not pending')
    WHERE changes() <> 1;
END;

CREATE TRIGGER staging_chunk_delete_revision
AFTER DELETE ON video_sync_staging_chunks
BEGIN
    UPDATE video_sync_staging_runs
    SET staging_revision = staging_revision + 1
    WHERE run_id = OLD.run_id
      AND state = 'pending';

    SELECT RAISE(ABORT, 'Staging collection is not pending')
    WHERE changes() <> 1;
END;

-- Individual video mutations.

CREATE TRIGGER staging_video_insert_revision
AFTER INSERT ON video_sync_staging_videos
BEGIN
    UPDATE video_sync_staging_runs
    SET staging_revision = staging_revision + 1
    WHERE run_id = NEW.run_id
      AND state = 'pending';

    SELECT RAISE(ABORT, 'Staging collection is not pending')
    WHERE changes() <> 1;
END;

CREATE TRIGGER staging_video_update_revision
AFTER UPDATE ON video_sync_staging_videos
BEGIN
    SELECT RAISE(ABORT, 'Cannot move a staged video')
    WHERE NEW.run_id <> OLD.run_id
       OR NEW.chunk_index <> OLD.chunk_index
       OR NEW.video_id <> OLD.video_id;

    UPDATE video_sync_staging_runs
    SET staging_revision = staging_revision + 1
    WHERE run_id = NEW.run_id
      AND state = 'pending';

    SELECT RAISE(ABORT, 'Staging collection is not pending')
    WHERE changes() <> 1;
END;

CREATE TRIGGER staging_video_delete_revision
AFTER DELETE ON video_sync_staging_videos
BEGIN
    UPDATE video_sync_staging_runs
    SET staging_revision = staging_revision + 1
    WHERE run_id = OLD.run_id
      AND state = 'pending';

    SELECT RAISE(ABORT, 'Staging collection is not pending')
    WHERE changes() <> 1;
END;
