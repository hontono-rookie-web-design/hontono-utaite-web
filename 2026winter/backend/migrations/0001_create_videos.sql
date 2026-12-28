
-- BE3: Initial video table for Cloudflare D1.
-- BE3: Cloudflare D1 の初期動画テーブル。
-- This schema preserves the existing 2026winter video_list columns.
-- 既存の 2026winter の video_list の列を維持する。
-- This is an initial proof of concept, not the finalized multi-event schema.
-- 初期の概念実証であり、複数イベント対応の最終スキーマではない。

CREATE TABLE IF NOT EXISTS videos (
    video_id TEXT PRIMARY KEY,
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
    status TEXT,
    excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0, 1)),
    deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
    prelim_group_id INTEGER,
    final_group_id INTEGER,
    prelim_rank INTEGER,
    final_rank INTEGER
);

CREATE INDEX IF NOT EXISTS idx_videos_status
    ON videos(status);

CREATE INDEX IF NOT EXISTS idx_videos_prelim_group
    ON videos(prelim_group_id);

CREATE INDEX IF NOT EXISTS idx_videos_final_group
    ON videos(final_group_id);
