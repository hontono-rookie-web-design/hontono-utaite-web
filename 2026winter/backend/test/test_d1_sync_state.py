"""Tests for BE3 synchronization revision tracking.
BE3 の同期リビジョン追跡のテスト。
"""

import sqlite3
from pathlib import Path

import pytest

MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "migrations"


@pytest.fixture
def db():
    connection = sqlite3.connect(":memory:")

    for filename in (
        "0001_create_videos.sql",
        "0002_create_sync_state.sql",
    ):
        sql = (MIGRATIONS_DIR / filename).read_text(encoding="utf-8-sig")
        connection.executescript(sql)

    try:
        yield connection
    finally:
        connection.close()


def test_sync_state_table_exists(db):
    columns = db.execute("PRAGMA table_info(video_sync_state)").fetchall()

    column_names = [row[1] for row in columns]

    assert column_names == [
        "status",
        "revision",
        "last_synced_at",
    ]


def test_initial_revision(db):
    db.execute(
        "INSERT INTO video_sync_state (status) VALUES (?)",
        ("ルーキー",),
    )

    result = db.execute(
        """
        SELECT revision
        FROM video_sync_state
        WHERE status = ?
        """,
        ("ルーキー",),
    ).fetchone()

    assert result == (0,)


def test_revision_increments_on_match(db):
    db.execute(
        """
        INSERT INTO video_sync_state (status, revision)
        VALUES (?, ?)
        """,
        ("ルーキー", 5),
    )

    result = db.execute(
        """
        UPDATE video_sync_state
        SET revision = revision + 1
        WHERE status = ?
          AND revision = ?
        RETURNING revision
        """,
        ("ルーキー", 5),
    ).fetchone()

    assert result == (6,)


def test_stale_revision_is_rejected(db):
    db.execute(
        """
        INSERT INTO video_sync_state (status, revision)
        VALUES (?, ?)
        """,
        ("ルーキー", 6),
    )

    result = db.execute(
        """
        UPDATE video_sync_state
        SET revision = revision + 1
        WHERE status = ?
          AND revision = ?
        RETURNING revision
        """,
        ("ルーキー", 5),
    ).fetchone()

    assert result is None

    current = db.execute(
        """
        SELECT revision FROM video_sync_state
        WHERE status = ?
        """,
        ("ルーキー",),
    ).fetchone()

    assert current == (6,)


def test_categories_have_independent_revisions(db):
    db.executemany(
        """
        INSERT INTO video_sync_state (status, revision)
        VALUES (?, ?)
        """,
        [
            ("ルーキー", 3),
            ("その他", 7),
        ],
    )

    db.execute(
        """
        UPDATE video_sync_state
        SET revision = revision + 1
        WHERE status = ?
        """,
        ("ルーキー",),
    )

    results = db.execute("""
        SELECT status, revision
        FROM video_sync_state
        ORDER BY status
        """).fetchall()

    assert dict(results) == {
        "その他": 7,
        "ルーキー": 4,
    }
