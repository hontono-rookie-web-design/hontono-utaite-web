import sqlite3
from pathlib import Path

import pytest

from lib.video_sync import (
    build_video_upserts,
    build_scoped_deletion,
    validate_sync_safety,
    build_video_sync_plan,
)

MIGRATION_PATH = (
    Path(__file__).resolve().parent.parent / "migrations" / "0001_create_videos.sql"
)


def test_build_video_upserts():
    statements = build_video_upserts(
        [
            {
                "video_id": "sm001",
                "title": "Updated Video",
                "view_count": 1000,
                "status": "ルーキー",
            },
        ]
    )

    assert len(statements) == 1
    assert "ON CONFLICT(video_id)" in statements[0]["sql"]
    assert statements[0]["params"] == [
        "sm001",
        "Updated Video",
        1000,
        "ルーキー",
    ]


def test_upsert_preserves_grouping():
    with sqlite3.connect(":memory:") as db:
        db.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

        db.execute(
            """
            INSERT INTO videos
                (video_id, title, prelim_group_id, prelim_rank, deleted)
            VALUES (?, ?, ?, ?, ?)
            """,
            ("sm001", "Original Video", 5, 2, 1),
        )

        statements = build_video_upserts(
            [
                {
                    "video_id": "sm001",
                    "title": "Updated Video",
                    "view_count": 1000,
                },
            ]
        )

        for statement in statements:
            db.execute(statement["sql"], statement["params"])

        result = db.execute(
            """
            SELECT title, view_count,
                   prelim_group_id, prelim_rank, deleted
            FROM videos
            WHERE video_id = ?
            """,
            ("sm001",),
        ).fetchone()

        assert result == ("Updated Video", 1000, 5, 2, 0)


def test_duplicate_video_ids():
    with pytest.raises(ValueError, match="Duplicate video_id"):
        build_video_upserts(
            [
                {"video_id": "sm001", "title": "Video A"},
                {"video_id": "sm001", "title": "Video B"},
            ]
        )


def test_missing_video_id():
    with pytest.raises(ValueError, match="video_id is required"):
        build_video_upserts(
            [
                {"title": "Video A"},
            ]
        )


def test_missing_title():
    with pytest.raises(ValueError, match="title is required"):
        build_video_upserts(
            [
                {"video_id": "sm001"},
            ]
        )


def test_scoped_deletion():
    with sqlite3.connect(":memory:") as db:
        db.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

        db.executemany(
            """
            INSERT INTO videos (video_id, title, status)
            VALUES (?, ?, ?)
            """,
            [
                ("sm001", "Video A", "ルーキー"),
                ("sm002", "Video B", "ルーキー"),
                ("sm003", "Video C", "その他"),
            ],
        )

        statement = build_scoped_deletion(
            status="ルーキー",
            fetched_ids=["sm001"],
        )

        db.execute(statement["sql"], statement["params"])

        result = db.execute(
            "SELECT video_id, deleted FROM videos ORDER BY video_id"
        ).fetchall()

        assert result == [
            ("sm001", 0),
            ("sm002", 1),
            ("sm003", 0),
        ]


def test_scoped_deletion_rejects_empty_fetch():
    with pytest.raises(ValueError, match="empty fetch"):
        build_scoped_deletion("ルーキー", [])


def test_scoped_deletion_rejects_invalid_status():
    with pytest.raises(ValueError, match="status is required"):
        build_scoped_deletion("", ["sm001"])


def test_scoped_deletion_rejects_duplicate_ids():
    with pytest.raises(ValueError, match="Duplicate video_id"):
        build_scoped_deletion(
            "ルーキー",
            ["sm001", "sm001"],
        )


def test_safe_sync_validation():
    validate_sync_safety(
        fetched_ids=["sm001", "sm002", "sm003"],
        existing_ids=["sm001", "sm002", "sm003"],
        fetch_complete=True,
    )


def test_incomplete_fetch_rejected():
    with pytest.raises(ValueError, match="incomplete"):
        validate_sync_safety(
            fetched_ids=["sm001"],
            existing_ids=["sm001", "sm002"],
            fetch_complete=False,
        )


def test_large_deletion_rejected():
    with pytest.raises(ValueError, match="Too many missing videos"):
        validate_sync_safety(
            fetched_ids=["sm001"],
            existing_ids=["sm001", "sm002", "sm003", "sm004", "sm005"],
            fetch_complete=True,
        )


def test_small_deletion_allowed():
    validate_sync_safety(
        fetched_ids=["sm001", "sm002", "sm003", "sm004"],
        existing_ids=["sm001", "sm002", "sm003", "sm004", "sm005"],
        fetch_complete=True,
    )


def test_build_video_sync_plan():
    videos = [
        {
            "video_id": "sm001",
            "title": "Updated Video A",
            "status": "ルーキー",
        },
        {
            "video_id": "sm002",
            "title": "New Video B",
            "status": "ルーキー",
        },
    ]

    statements = build_video_sync_plan(
        videos,
        existing_ids=["sm001", "sm002"],
        status="ルーキー",
        fetch_complete=True,
    )

    assert len(statements) == 3
    assert all("sql" in statement for statement in statements)
    assert all("params" in statement for statement in statements)
    assert "ON CONFLICT(video_id)" in statements[0]["sql"]
    assert "SET deleted = 1" in statements[-1]["sql"]


def test_sync_plan_rejects_incomplete_fetch():
    with pytest.raises(ValueError, match="incomplete"):
        build_video_sync_plan(
            [
                {
                    "video_id": "sm001",
                    "title": "Video A",
                    "status": "ルーキー",
                }
            ],
            existing_ids=["sm001"],
            status="ルーキー",
            fetch_complete=False,
        )


def test_sync_plan_rejects_wrong_status():
    with pytest.raises(ValueError, match="sync scope"):
        build_video_sync_plan(
            [
                {
                    "video_id": "sm001",
                    "title": "Video A",
                    "status": "その他",
                }
            ],
            existing_ids=["sm001"],
            status="ルーキー",
            fetch_complete=True,
        )


def test_sync_plan_preserves_other_categories():
    with sqlite3.connect(":memory:") as db:
        db.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

        db.executemany(
            """
            INSERT INTO videos (video_id, title, status)
            VALUES (?, ?, ?)
            """,
            [
                ("sm001", "Old A", "ルーキー"),
                ("sm003", "Other", "その他"),
            ],
        )

        statements = build_video_sync_plan(
            [
                {
                    "video_id": "sm002",
                    "title": "New B",
                    "status": "ルーキー",
                }
            ],
            existing_ids=["sm001"],
            status="ルーキー",
            fetch_complete=True,
            max_deletion_ratio=1.0,
        )

        with db:
            for statement in statements:
                db.execute(
                    statement["sql"],
                    statement["params"],
                )

        result = db.execute("""
            SELECT video_id, deleted
            FROM videos
            ORDER BY video_id
            """).fetchall()

        assert result == [
            ("sm001", 1),
            ("sm002", 0),
            ("sm003", 0),
        ]


def test_sync_plan_rolls_back_when_a_statement_fails():
    """A failed SQL batch must not leave partial video updates.
    SQL バッチ失敗時に動画の部分的な更新が残らないこと。
    """
    with sqlite3.connect(":memory:") as db:
        db.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

        db.execute(
            """
            INSERT INTO videos (video_id, title, status)
            VALUES (?, ?, ?)
            """,
            ("sm001", "Original Title", "ルーキー"),
        )
        db.commit()

        statements = build_video_sync_plan(
            videos=[
                {
                    "video_id": "sm001",
                    "title": "Updated Title",
                    "status": "ルーキー",
                },
                {
                    "video_id": "sm002",
                    "title": "New Video",
                    "status": "ルーキー",
                },
            ],
            existing_ids=["sm001"],
            status="ルーキー",
            fetch_complete=True,
        )

        # Simulate a failure in the final batch statement.
        # バッチの最後の文が失敗する状況を再現する。
        statements[-1] = {
            "sql": "INSERT INTO nonexistent_table VALUES (?)",
            "params": ["test"],
        }

        with pytest.raises(sqlite3.OperationalError):
            with db:
                for statement in statements:
                    db.execute(
                        statement["sql"],
                        statement["params"],
                    )

        results = db.execute(
            "SELECT video_id, title FROM videos ORDER BY video_id"
        ).fetchall()

        assert results == [
            ("sm001", "Original Title"),
        ]
