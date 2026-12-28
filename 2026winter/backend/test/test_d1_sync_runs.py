
"""BE3: Tests for synchronization run replay protection.
BE3: 同期実行のリプレイ防止のテスト。
"""

import sqlite3
from pathlib import Path

import pytest


MIGRATIONS_DIR = (
    Path(__file__).resolve().parent.parent / "migrations"
)

RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197"


@pytest.fixture
def db():
    connection = sqlite3.connect(":memory:")

    for filename in (
        "0001_create_videos.sql",
        "0002_create_sync_state.sql",
        "0003_create_video_sync_runs.sql",
    ):
        sql = (MIGRATIONS_DIR / filename).read_text(
            encoding="utf-8-sig"
        )
        connection.executescript(sql)

    try:
        yield connection
    finally:
        connection.close()


def insert_run(db, run_id=RUN_ID, status="ルーキー"):
    db.execute(
        """
        INSERT INTO video_sync_runs
            (run_id, status, source, collected_at)
        VALUES (?, ?, ?, ?)
        """,
        (
            run_id,
            status,
            "niconico",
            "2026-12-26T12:00:00.000Z",
        ),
    )


def test_run_registry_exists(db):
    columns = db.execute(
        "PRAGMA table_info(video_sync_runs)"
    ).fetchall()

    assert [column[1] for column in columns] == [
        "run_id",
        "status",
        "source",
        "collected_at",
        "created_at",
    ]


def test_accepts_first_run(db):
    insert_run(db)

    result = db.execute(
        "SELECT status FROM video_sync_runs WHERE run_id = ?",
        (RUN_ID,),
    ).fetchone()

    assert result == ("ルーキー",)


def test_rejects_duplicate_run_id(db):
    insert_run(db)

    with pytest.raises(sqlite3.IntegrityError):
        insert_run(db)

    count = db.execute(
        "SELECT COUNT(*) FROM video_sync_runs"
    ).fetchone()[0]

    assert count == 1


def test_rejects_run_id_reused_for_another_category(db):
    insert_run(db)

    with pytest.raises(sqlite3.IntegrityError):
        insert_run(db, status="その他")


def test_accepts_different_run_ids(db):
    insert_run(db)

    insert_run(
        db,
        run_id="d4976aa3-786f-43d9-a80c-ea1c4050b9a7",
    )

    count = db.execute(
        "SELECT COUNT(*) FROM video_sync_runs"
    ).fetchone()[0]

    assert count == 2


def test_rejects_unsupported_source(db):
    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            """
            INSERT INTO video_sync_runs
                (run_id, status, source, collected_at)
            VALUES (?, ?, ?, ?)
            """,
            (
                RUN_ID,
                "ルーキー",
                "unknown",
                "2026-12-26T12:00:00.000Z",
            ),
        )


def test_rolls_back_run_registration_on_failure(db):
    db.commit()

    with pytest.raises(sqlite3.IntegrityError):
        with db:
            insert_run(db)

            # Simulate a later statement failing.
            # 後続の文が失敗する状況を再現する。
            db.execute(
                """
                INSERT INTO video_sync_runs
                    (run_id, status, source, collected_at)
                VALUES (?, ?, ?, ?)
                """,
                (
                    RUN_ID,
                    "ルーキー",
                    "niconico",
                    "2026-12-26T12:00:00.000Z",
                ),
            )

    count = db.execute(
        "SELECT COUNT(*) FROM video_sync_runs"
    ).fetchone()[0]

    assert count == 0
