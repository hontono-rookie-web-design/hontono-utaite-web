import sqlite3
from pathlib import Path

import pytest

from lib.video_sync import build_video_upserts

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
