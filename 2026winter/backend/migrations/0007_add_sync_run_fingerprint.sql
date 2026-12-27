
-- BE3: Associate completed synchronization runs
-- with their verified collection identity.
--
-- Nullable for compatibility with legacy run records.
-- New staged synchronization execution will be required
-- to provide both fields.
--
-- An ID fingerprint is not a full payload checksum.

ALTER TABLE video_sync_runs
ADD COLUMN video_ids_sha256 TEXT
CHECK (
    video_ids_sha256 IS NULL
    OR (
        length(video_ids_sha256) = 64
        AND video_ids_sha256 NOT GLOB '*[^0-9a-f]*'
    )
);

ALTER TABLE video_sync_runs
ADD COLUMN video_count INTEGER
CHECK (
    video_count IS NULL
    OR video_count > 0
);

-- Require the two new metadata fields to appear together.
-- Existing legacy rows with both fields NULL remain valid.

CREATE TRIGGER sync_run_fingerprint_insert_pair
BEFORE INSERT ON video_sync_runs
WHEN
    (NEW.video_ids_sha256 IS NULL)
    <>
    (NEW.video_count IS NULL)
BEGIN
    SELECT RAISE(
        ABORT,
        'Incomplete synchronization fingerprint metadata'
    );
END;

CREATE TRIGGER sync_run_fingerprint_update_pair
BEFORE UPDATE OF video_ids_sha256, video_count
ON video_sync_runs
WHEN
    (NEW.video_ids_sha256 IS NULL)
    <>
    (NEW.video_count IS NULL)
BEGIN
    SELECT RAISE(
        ABORT,
        'Incomplete synchronization fingerprint metadata'
    );
END;
