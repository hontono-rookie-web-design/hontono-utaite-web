
-- BE3: Versioned video collections with atomic publication.
-- BE3: 動画コレクションのバージョン管理とアトミックな公開。
--
-- Additive migration: existing videos and sync tables remain unchanged.
-- 追加型マイグレーション：既存の動画テーブルと同期テーブルは変更しない。

CREATE TABLE IF NOT EXISTS video_collection_versions (
    collection_id TEXT PRIMARY KEY NOT NULL,
    event_id TEXT NOT NULL CHECK (length(event_id) > 0),
    status TEXT NOT NULL CHECK (length(status) > 0),
    expected_video_count INTEGER NOT NULL CHECK (expected_video_count > 0),
    state TEXT NOT NULL DEFAULT 'preparing'
        CHECK (state IN ('preparing', 'ready')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    published_at TEXT,
    UNIQUE (collection_id, event_id, status)
);

-- Store independent snapshots without overwriting older versions.
-- 古いバージョンを上書きせず、独立したスナップショットを保存する。

CREATE TABLE IF NOT EXISTS video_collection_items (
    collection_id TEXT NOT NULL,
    video_id TEXT NOT NULL,
    title TEXT NOT NULL,
    user_id TEXT,
    user_name TEXT,
    posted_at TEXT,
    description TEXT,
    duration_time INTEGER,
    view_count INTEGER,
    like_count INTEGER,
    comment_count INTEGER,
    mylist_count INTEGER,
    video_url TEXT,
    thumbnail_url TEXT,
    excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0, 1)),
    deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
    prelim_group_id INTEGER,
    final_group_id INTEGER,
    prelim_rank INTEGER,
    final_rank INTEGER,
    PRIMARY KEY (collection_id, video_id),
    FOREIGN KEY (collection_id)
        REFERENCES video_collection_versions (collection_id)
);

CREATE INDEX IF NOT EXISTS idx_video_collection_items_collection
    ON video_collection_items (collection_id);

-- One active version for each event and participation status.
-- イベントと参加区分ごとに公開中のバージョンを一つだけ保持する。

CREATE TABLE IF NOT EXISTS video_active_collections (
    event_id TEXT NOT NULL,
    status TEXT NOT NULL,
    collection_id TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (event_id, status),
    FOREIGN KEY (collection_id, event_id, status)
        REFERENCES video_collection_versions (collection_id, event_id, status)
);

-- A collection can become ready only after every video is present.
-- すべての動画が揃うまで公開準備完了にできない。

CREATE TRIGGER video_collection_check_ready
BEFORE UPDATE OF state ON video_collection_versions
WHEN NEW.state = 'ready'
BEGIN
    SELECT RAISE(ABORT, 'Incomplete video collection')
    WHERE (
        SELECT COUNT(*)
        FROM video_collection_items
        WHERE collection_id = NEW.collection_id
    ) <> NEW.expected_video_count;
END;

-- Published collections are immutable, including retired versions.
-- 公開済みコレクションは過去のバージョンも含め変更不可とする。

CREATE TRIGGER video_collection_no_insert_after_ready
BEFORE INSERT ON video_collection_items
WHEN (
    SELECT state
    FROM video_collection_versions
    WHERE collection_id = NEW.collection_id
) <> 'preparing'
BEGIN
    SELECT RAISE(ABORT, 'Collection is not preparing');
END;

CREATE TRIGGER video_collection_no_update_after_ready
BEFORE UPDATE ON video_collection_items
WHEN (
    SELECT state
    FROM video_collection_versions
    WHERE collection_id = OLD.collection_id
) <> 'preparing'
BEGIN
    SELECT RAISE(ABORT, 'Collection is not preparing');
END;

CREATE TRIGGER video_collection_no_delete_after_ready
BEFORE DELETE ON video_collection_items
WHEN (
    SELECT state
    FROM video_collection_versions
    WHERE collection_id = OLD.collection_id
) <> 'preparing'
BEGIN
    SELECT RAISE(ABORT, 'Collection is not preparing');
END;

-- Prevent reopening or changing an already published collection.
-- 公開済みコレクションの再編集や状態変更を禁止する。

CREATE TRIGGER video_collection_no_reopen
BEFORE UPDATE OF state ON video_collection_versions
WHEN OLD.state = 'ready' AND NEW.state <> 'ready'
BEGIN
    SELECT RAISE(ABORT, 'Ready collection cannot be reopened');
END;

-- Only ready and complete collections may become active.
-- 準備完了かつ件数が一致するコレクションのみ公開可能とする。

CREATE TRIGGER video_collection_validate_activation_insert
BEFORE INSERT ON video_active_collections
BEGIN
    SELECT RAISE(ABORT, 'Collection is not ready or complete')
    WHERE NOT EXISTS (
        SELECT 1
        FROM video_collection_versions AS c
        WHERE c.collection_id = NEW.collection_id
          AND c.event_id = NEW.event_id
          AND c.status = NEW.status
          AND c.state = 'ready'
          AND c.expected_video_count = (
              SELECT COUNT(*)
              FROM video_collection_items AS v
              WHERE v.collection_id = c.collection_id
          )
    );
END;

CREATE TRIGGER video_collection_validate_activation_update
BEFORE UPDATE ON video_active_collections
BEGIN
    SELECT RAISE(ABORT, 'Invalid publication revision')
    WHERE NEW.revision <> OLD.revision + 1;

    SELECT RAISE(ABORT, 'Collection is not ready or complete')
    WHERE NOT EXISTS (
        SELECT 1
        FROM video_collection_versions AS c
        WHERE c.collection_id = NEW.collection_id
          AND c.event_id = NEW.event_id
          AND c.status = NEW.status
          AND c.state = 'ready'
          AND c.expected_video_count = (
              SELECT COUNT(*)
              FROM video_collection_items AS v
              WHERE v.collection_id = c.collection_id
          )
    );
END;

-- Record that a collection has been published at least once.
-- コレクションが一度でも公開されたことを記録する。

CREATE TRIGGER video_collection_mark_published_insert
AFTER INSERT ON video_active_collections
BEGIN
    UPDATE video_collection_versions
    SET published_at = COALESCE(published_at, CURRENT_TIMESTAMP)
    WHERE collection_id = NEW.collection_id;
END;

CREATE TRIGGER video_collection_mark_published_update
AFTER UPDATE ON video_active_collections
BEGIN
    UPDATE video_collection_versions
    SET published_at = COALESCE(published_at, CURRENT_TIMESTAMP)
    WHERE collection_id = NEW.collection_id;
END;

-- BE3: Collection identity and expected size must remain immutable.
-- BE3: コレクションの識別情報と予定件数の変更を禁止する。

CREATE TRIGGER video_collection_immutable_metadata
BEFORE UPDATE OF collection_id, event_id, status, expected_video_count
ON video_collection_versions
BEGIN
    SELECT RAISE(ABORT, 'Collection metadata is immutable');
END;

-- BE3: Reject moving an item into an already finalized collection.
-- BE3: 確定済みコレクションへの動画の移動を禁止する。

CREATE TRIGGER video_collection_validate_item_destination
BEFORE UPDATE OF collection_id ON video_collection_items
WHEN NOT EXISTS (
    SELECT 1
    FROM video_collection_versions
    WHERE collection_id = NEW.collection_id
      AND state = 'preparing'
)
BEGIN
    SELECT RAISE(ABORT, 'Destination collection is not preparing');
END;

-- BE3: Preserve finalized collections for rollback.
-- BE3: ロールバックに備えて確定済みコレクションを保護する。

CREATE TRIGGER video_collection_prevent_ready_delete
BEFORE DELETE ON video_collection_versions
WHEN OLD.state = 'ready'
BEGIN
    SELECT RAISE(ABORT, 'Ready collection cannot be deleted');
END;

-- BE3: Prevent accidental removal of the active publication pointer.
-- BE3: 公開中コレクションへの参照の誤削除を禁止する。

CREATE TRIGGER video_collection_prevent_active_delete
BEFORE DELETE ON video_active_collections
BEGIN
    SELECT RAISE(ABORT, 'Active collection cannot be deleted');
END;

-- BE3: Reject conflicting retries inside the insertion transaction.
-- BE3: 挿入トランザクション内で内容の異なる再試行を拒否する。
--
-- Identical retries remain allowed through ON CONFLICT DO NOTHING.
-- 同一データの再試行は ON CONFLICT DO NOTHING により許可する。
--
-- IS NOT provides null-safe comparisons in SQLite.
-- IS NOT を使用して SQLite で NULL を含む値を安全に比較する。
--
-- Compare all stored fields, including voting results and deletion flags.
-- 投票結果や削除フラグを含む保存済みの全フィールドを比較する。

CREATE TRIGGER video_collection_reject_conflicting_insert
BEFORE INSERT ON video_collection_items
WHEN EXISTS (
    SELECT 1
    FROM video_collection_items AS existing
    WHERE existing.collection_id = NEW.collection_id
      AND existing.video_id = NEW.video_id
      AND (
          existing.title IS NOT NEW.title
          OR existing.user_id IS NOT NEW.user_id
          OR existing.user_name IS NOT NEW.user_name
          OR existing.posted_at IS NOT NEW.posted_at
          OR existing.description IS NOT NEW.description
          OR existing.duration_time IS NOT NEW.duration_time
          OR existing.view_count IS NOT NEW.view_count
          OR existing.like_count IS NOT NEW.like_count
          OR existing.comment_count IS NOT NEW.comment_count
          OR existing.mylist_count IS NOT NEW.mylist_count
          OR existing.video_url IS NOT NEW.video_url
          OR existing.thumbnail_url IS NOT NEW.thumbnail_url
          OR existing.excluded IS NOT NEW.excluded
          OR existing.deleted IS NOT NEW.deleted
          OR existing.prelim_group_id IS NOT NEW.prelim_group_id
          OR existing.final_group_id IS NOT NEW.final_group_id
          OR existing.prelim_rank IS NOT NEW.prelim_rank
          OR existing.final_rank IS NOT NEW.final_rank
      )
)
BEGIN
    SELECT RAISE(ABORT, 'Conflicting video collection record');
END;

-- BE3: Prevent inserting more videos than the registered collection size.
-- BE3: 登録された予定件数を超える動画の挿入を禁止する。
--
-- Identical retries do not increase the record count.
-- 同一データの再試行ではレコード数を増加させない。

CREATE TRIGGER video_collection_prevent_overflow
BEFORE INSERT ON video_collection_items
WHEN NOT EXISTS (
    SELECT 1
    FROM video_collection_items
    WHERE collection_id = NEW.collection_id
      AND video_id = NEW.video_id
)
BEGIN
    SELECT RAISE(ABORT, 'Collection exceeds expected video count')
    WHERE (
        SELECT COUNT(*)
        FROM video_collection_items
        WHERE collection_id = NEW.collection_id
    ) >= (
        SELECT expected_video_count
        FROM video_collection_versions
        WHERE collection_id = NEW.collection_id
    );
END;

-- BE3: Persist the verified staging identity of each finalized collection.
-- BE3: 確定済みコレクションの検証済みステージング識別情報を保存する。

ALTER TABLE video_collection_versions
ADD COLUMN staging_run_id TEXT;

ALTER TABLE video_collection_versions
ADD COLUMN staging_revision INTEGER;

ALTER TABLE video_collection_versions
ADD COLUMN staging_video_ids_sha256 TEXT;

-- BE3: Require verified provenance and exact video metadata at finalization.
-- BE3: 確定時に検証済みの出所と全動画メタデータの一致を必須とする。
--
-- This trigger runs inside the same SQL statement as the ready transition.
-- ready への遷移と同じ SQL 文の中でこのトリガーを実行する。

CREATE TRIGGER video_collection_require_verified_provenance
BEFORE UPDATE OF state ON video_collection_versions
WHEN OLD.state = 'preparing' AND NEW.state = 'ready'
BEGIN
    SELECT RAISE(ABORT, 'Verified staging provenance required')
    WHERE NOT EXISTS (
        SELECT 1
        FROM video_sync_staging_runs AS r
        WHERE r.run_id = NEW.staging_run_id
          AND r.source = 'niconico'
          AND r.state = 'verified'
          AND r.status = NEW.status
          AND r.staging_revision = NEW.staging_revision
          AND r.video_ids_sha256 = NEW.staging_video_ids_sha256
          AND r.expected_video_count = NEW.expected_video_count
    );

    SELECT RAISE(ABORT, 'Collection count mismatch')
    WHERE (
        SELECT COUNT(*)
        FROM video_collection_items
        WHERE collection_id = NEW.collection_id
    ) <> NEW.expected_video_count;

    SELECT RAISE(ABORT, 'Staging count mismatch')
    WHERE (
        SELECT COUNT(*)
        FROM video_sync_staging_videos
        WHERE run_id = NEW.staging_run_id
    ) <> NEW.expected_video_count;

    -- BE3: Reject missing or mismatched prepared records.
    -- BE3: 準備済みレコードの欠落または不一致を拒否する。
    SELECT RAISE(ABORT, 'Prepared records differ from staging')
    WHERE EXISTS (
        SELECT 1
        FROM video_sync_staging_videos AS s
        LEFT JOIN video_collection_items AS i
          ON i.collection_id = NEW.collection_id
         AND i.video_id = s.video_id
        WHERE s.run_id = NEW.staging_run_id
          AND (
              i.video_id IS NULL
              OR i.video_id IS NOT json_extract(s.payload_json, '$.contentId')
              OR i.title IS NOT json_extract(s.payload_json, '$.title')
              OR i.user_id IS NOT CAST(
                  json_extract(s.payload_json, '$.userId') AS TEXT
              )
              OR i.user_name IS NOT json_extract(s.payload_json, '$.userName')
              OR i.posted_at IS NOT json_extract(s.payload_json, '$.startTime')
              OR i.description IS NOT COALESCE(
                  json_extract(s.payload_json, '$.description'), ''
              )
              OR i.duration_time IS NOT json_extract(
                  s.payload_json, '$.lengthSeconds'
              )
              OR i.view_count IS NOT json_extract(
                  s.payload_json, '$.viewCounter'
              )
              OR i.like_count IS NOT COALESCE(
                  json_extract(s.payload_json, '$.likeCounter'), 0
              )
              OR i.comment_count IS NOT json_extract(
                  s.payload_json, '$.commentCounter'
              )
              OR i.mylist_count IS NOT json_extract(
                  s.payload_json, '$.mylistCounter'
              )
              OR i.video_url IS NOT (
                  'https://www.nicovideo.jp/watch/' || s.video_id
              )
              OR i.thumbnail_url IS NOT json_extract(
                  s.payload_json, '$.thumbnailUrl'
              )
              OR i.excluded IS NOT json_extract(
                  s.payload_json, '$.excluded'
              )
              OR i.deleted IS NOT 0
          )
    );

    -- BE3: Reject records not belonging to the verified staging run.
    -- BE3: 検証済みステージングに存在しない動画を拒否する。
    SELECT RAISE(ABORT, 'Unexpected prepared video')
    WHERE EXISTS (
        SELECT 1
        FROM video_collection_items AS i
        LEFT JOIN video_sync_staging_videos AS s
          ON s.run_id = NEW.staging_run_id
         AND s.video_id = i.video_id
        WHERE i.collection_id = NEW.collection_id
          AND s.video_id IS NULL
    );
END;

-- BE3: Freeze provenance once the collection is ready.
-- BE3: 準備完了後はステージングの出所情報を変更不可にする。

CREATE TRIGGER video_collection_immutable_provenance
BEFORE UPDATE OF
    staging_run_id,
    staging_revision,
    staging_video_ids_sha256
ON video_collection_versions
WHEN OLD.state = 'ready'
BEGIN
    SELECT RAISE(ABORT, 'Finalized provenance is immutable');
END;
