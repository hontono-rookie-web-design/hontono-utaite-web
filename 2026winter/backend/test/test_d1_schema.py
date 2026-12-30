import sqlite3
from pathlib import Path

import pytest

MIGRATION_PATH = (
    Path(__file__).resolve().parent.parent / "migrations" / "0001_create_videos.sql"
)


@pytest.fixture
def db():
    """Create an isolated SQLite database for each test.
    テストごとに独立した SQLite データベースを作成する。
    """
    connection = sqlite3.connect(":memory:")
    connection.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

    try:
        yield connection
    finally:
        connection.close()


def test_schema(db):
    """Verify the initial videos table and indexes.
    初期の videos テーブルとインデックスを検証する。
    """
    columns = db.execute("PRAGMA table_info(videos)").fetchall()
    indexes = db.execute("PRAGMA index_list(videos)").fetchall()

    assert len(columns) == 20

    index_names = {row[1] for row in indexes}
    assert {
        "idx_videos_status",
        "idx_videos_prelim_group",
        "idx_videos_final_group",
    } <= index_names


def test_metadata_upsert_preserves_grouping(db):
    """Updating video metadata must preserve group assignments.
    動画メタデータの更新時にグループ割り当てを保持すること。
    """
    db.execute(
        """
        INSERT INTO videos
            (video_id, title, status, prelim_group_id, prelim_rank)
        VALUES (?, ?, ?, ?, ?)
        """,
        ("sm12345", "Original Title", "ルーキー", 5, 2),
    )

    db.execute(
        """
        INSERT INTO videos (video_id, title, view_count)
        VALUES (?, ?, ?)
        ON CONFLICT(video_id) DO UPDATE SET
            title = excluded.title,
            view_count = excluded.view_count
        """,
        ("sm12345", "Updated Title", 1000),
    )

    result = db.execute(
        """
        SELECT title, view_count, prelim_group_id, prelim_rank
        FROM videos
        WHERE video_id = ?
        """,
        ("sm12345",),
    ).fetchone()

    assert result == ("Updated Title", 1000, 5, 2)


def test_deletion_scope(db):
    """Deleting missing rookie videos must not affect other categories.
    取得できなかったルーキー動画を削除しても他の区分に影響しないこと。
    """
    db.executemany(
        """
        INSERT INTO videos (video_id, title, status, deleted)
        VALUES (?, ?, ?, ?)
        """,
        [
            ("sm001", "Video A", "ルーキー", 0),
            ("sm002", "Video B", "ルーキー", 0),
            ("sm003", "Video C", "その他", 0),
        ],
    )

    fetched_ids = ["sm001"]

    placeholders = ", ".join("?" for _ in fetched_ids)

    db.execute(
        f"""
        UPDATE videos
        SET deleted = 1
        WHERE status = ?
          AND video_id NOT IN ({placeholders})
        """,
        ("ルーキー", *fetched_ids),
    )

    results = db.execute(
        "SELECT video_id, deleted FROM videos ORDER BY video_id"
    ).fetchall()

    assert results == [
        ("sm001", 0),
        ("sm002", 1),
        ("sm003", 0),
    ]


def test_deleted_video_can_reappear(db):
    """A previously deleted video should be restorable.
    削除済みの動画を復元できること。
    """
    db.execute(
        """
        INSERT INTO videos (video_id, title, status, deleted)
        VALUES (?, ?, ?, ?)
        """,
        ("sm001", "Old Title", "ルーキー", 1),
    )

    db.execute(
        """
        INSERT INTO videos (video_id, title, status, deleted)
        VALUES (?, ?, ?, 0)
        ON CONFLICT(video_id) DO UPDATE SET
            title = excluded.title,
            status = excluded.status,
            deleted = 0
        """,
        ("sm001", "Restored Title", "ルーキー"),
    )

    result = db.execute(
        "SELECT title, deleted FROM videos WHERE video_id = ?",
        ("sm001",),
    ).fetchone()

    assert result == ("Restored Title", 0)


def test_empty_fetch_does_not_delete_everything(db):
    """An empty fetch must not accidentally delete all records.
    取得結果が空でも誤って全レコードを削除しないこと。
    """
    db.execute(
        """
        INSERT INTO videos (video_id, title, status, deleted)
        VALUES (?, ?, ?, ?)
        """,
        ("sm001", "Video A", "ルーキー", 0),
    )

    fetched_ids = []

    # Safety rule: do not run scoped deletion for an empty fetch.
    # 安全のため、取得結果が空の場合は範囲を限定した削除を実行しない。
    if fetched_ids:
        placeholders = ", ".join("?" for _ in fetched_ids)
        db.execute(
            f"""
            UPDATE videos
            SET deleted = 1
            WHERE status = ?
              AND video_id NOT IN ({placeholders})
            """,
            ("ルーキー", *fetched_ids),
        )

    result = db.execute(
        "SELECT deleted FROM videos WHERE video_id = ?",
        ("sm001",),
    ).fetchone()

    assert result == (0,)
