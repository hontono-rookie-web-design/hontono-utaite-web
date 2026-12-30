import sqlite3
from pathlib import Path

from lib import d1_client

MIGRATION_PATH = (
    Path(__file__).resolve().parent.parent / "migrations" / "0001_create_videos.sql"
)


def test_fetch_videos():
    """Verify video retrieval and category filtering.
    動画の取得と区分による絞り込みを検証する。
    """
    with sqlite3.connect(":memory:") as connection:
        connection.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

        connection.executemany(
            """
            INSERT INTO videos (video_id, title, status)
            VALUES (?, ?, ?)
            """,
            [
                ("sm002", "Video B", "ルーキー"),
                ("sm001", "Video A", "ルーキー"),
                ("sm003", "Video C", "その他"),
            ],
        )

        all_videos = d1_client.fetch_videos(connection)
        rookie_videos = d1_client.fetch_videos(connection, status="ルーキー")

        assert len(all_videos) == 3
        assert [v["video_id"] for v in all_videos] == ["sm001", "sm002", "sm003"]

        assert len(rookie_videos) == 2
        assert all(v["status"] == "ルーキー" for v in rookie_videos)
        assert isinstance(rookie_videos[0], dict)


def test_upsert_videos():
    """Metadata upserts preserve grouping and restore deleted videos.
    メタデータの UPSERT でグループ分けを保持し、削除済みの動画を復元する。
    """
    with sqlite3.connect(":memory:") as connection:
        connection.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

        connection.execute(
            """
            INSERT INTO videos
                (video_id, title, status, deleted,
                 prelim_group_id, prelim_rank)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            ("sm001", "Old Title", "ルーキー", 1, 5, 2),
        )

        d1_client.upsert_videos(
            connection,
            [
                {
                    "video_id": "sm001",
                    "title": "Updated Title",
                    "view_count": 1000,
                    "status": "ルーキー",
                },
                {
                    "video_id": "sm002",
                    "title": "New Video",
                    "status": "ルーキー",
                },
            ],
        )

        results = d1_client.fetch_videos(connection)

        assert len(results) == 2

        existing = results[0]
        assert existing["title"] == "Updated Title"
        assert existing["view_count"] == 1000
        assert existing["prelim_group_id"] == 5
        assert existing["prelim_rank"] == 2
        assert existing["deleted"] == 0

        new = results[1]
        assert new["video_id"] == "sm002"
        assert new["title"] == "New Video"


def test_mark_missing_videos_deleted():
    """Only missing videos in the specified category are marked deleted.
    指定区分内で取得できなかった動画だけを削除済みにする。
    """
    with sqlite3.connect(":memory:") as connection:
        connection.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

        connection.executemany(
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

        d1_client.mark_missing_videos_deleted(
            connection,
            status="ルーキー",
            fetched_ids=["sm001"],
        )

        results = connection.execute(
            "SELECT video_id, deleted FROM videos ORDER BY video_id"
        ).fetchall()

        assert results == [
            ("sm001", 0),
            ("sm002", 1),
            ("sm003", 0),
        ]


def test_empty_fetch_preserves_videos():
    """An empty fetched list must not delete existing videos.
    取得リストが空でも既存動画を削除しないこと。
    """
    with sqlite3.connect(":memory:") as connection:
        connection.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

        connection.execute(
            """
            INSERT INTO videos (video_id, title, status, deleted)
            VALUES (?, ?, ?, ?)
            """,
            ("sm001", "Video A", "ルーキー", 0),
        )

        d1_client.mark_missing_videos_deleted(
            connection,
            status="ルーキー",
            fetched_ids=[],
        )

        result = connection.execute(
            "SELECT deleted FROM videos WHERE video_id = ?",
            ("sm001",),
        ).fetchone()

        assert result == (0,)


def test_video_sync_rolls_back_on_failure():
    """A failed synchronization must not leave partial updates.
    同期失敗時に部分的な更新が残らないこと。
    """
    with sqlite3.connect(":memory:") as connection:
        connection.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

        connection.execute(
            """
            INSERT INTO videos (video_id, title, status)
            VALUES (?, ?, ?)
            """,
            ("sm001", "Original Title", "ルーキー"),
        )
        connection.commit()

        try:
            with connection:
                d1_client.upsert_videos(
                    connection,
                    [
                        {
                            "video_id": "sm001",
                            "title": "Updated Title",
                            "status": "ルーキー",
                        }
                    ],
                )

                # Simulate an error before synchronization finishes.
                # 同期完了前にエラーが発生する状況を再現する。
                raise RuntimeError("Simulated synchronization failure")

        except RuntimeError:
            pass

        result = connection.execute(
            "SELECT title FROM videos WHERE video_id = ?",
            ("sm001",),
        ).fetchone()

        assert result == ("Original Title",)


import pytest


def test_sync_videos():
    """Synchronize one category while preserving unrelated records.
    無関係なレコードを保持したまま一つの区分を同期する。
    """
    with sqlite3.connect(":memory:") as connection:
        connection.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

        connection.executemany(
            """
            INSERT INTO videos (video_id, title, status, deleted)
            VALUES (?, ?, ?, ?)
            """,
            [
                ("sm001", "Old A", "ルーキー", 0),
                ("sm002", "Old B", "ルーキー", 0),
                ("sm003", "Other", "その他", 0),
            ],
        )
        connection.commit()

        d1_client.sync_videos(
            connection,
            videos=[
                {
                    "video_id": "sm001",
                    "title": "Updated A",
                    "status": "ルーキー",
                },
                {
                    "video_id": "sm004",
                    "title": "New D",
                    "status": "ルーキー",
                },
            ],
            status="ルーキー",
        )

        results = connection.execute(
            "SELECT video_id, title, deleted " "FROM videos ORDER BY video_id"
        ).fetchall()

        assert results == [
            ("sm001", "Updated A", 0),
            ("sm002", "Old B", 1),
            ("sm003", "Other", 0),
            ("sm004", "New D", 0),
        ]


def test_sync_videos_rejects_empty_results():
    """An empty API response must not change the database.
    API 応答が空の場合はデータベースを変更しないこと。
    """
    with sqlite3.connect(":memory:") as connection:
        connection.executescript(MIGRATION_PATH.read_text(encoding="utf-8-sig"))

        with pytest.raises(ValueError, match="empty video list"):
            d1_client.sync_videos(
                connection,
                videos=[],
                status="ルーキー",
            )
