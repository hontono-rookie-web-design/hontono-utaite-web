
-- BE3: Safely delete pending staging runs before foreign-key cascades.
-- BE3: 外部キーのカスケード削除より前に pending のステージング実行を安全に削除する。
--
-- Child revision triggers require the parent run to exist and remain pending.
-- 子レコードのリビジョントリガーは、親実行が存在し pending であることを必要とする。
-- Delete children first while the parent is still available.
-- 親実行が存在する間に子レコードを先に削除する。

CREATE TRIGGER staging_run_safe_cleanup
BEFORE DELETE ON video_sync_staging_runs
BEGIN
    -- Preserve verified and committed collections.
    -- verified と committed の収集データを保護する。
    SELECT RAISE(
        ABORT,
        'Cannot delete a non-pending staging collection'
    )
    WHERE OLD.state <> 'pending';

    -- Delete videos before chunks to satisfy their foreign keys.
    -- 外部キー制約を満たすため、チャンクより先に動画を削除する。
    DELETE FROM video_sync_staging_videos
    WHERE run_id = OLD.run_id;

    DELETE FROM video_sync_staging_chunks
    WHERE run_id = OLD.run_id;
END;
