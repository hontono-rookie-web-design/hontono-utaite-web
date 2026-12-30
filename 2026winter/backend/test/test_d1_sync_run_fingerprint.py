"""BE3: Tests for completed-run fingerprint metadata.
BE3: 完了済み実行のフィンガープリント情報のテスト。
"""

import sqlite3
from pathlib import Path

import pytest

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"

RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197"
OTHER_RUN_ID = "d4976aa3-786f-43d9-a80c-ea1c4050b9a7"
DIGEST = "a" * 64


def insert_run(db, run_id, digest=None, count=None):
    db.execute(
        """
        INSERT INTO video_sync_runs
            (
                run_id,
                status,
                source,
                collected_at,
                video_ids_sha256,
                video_count
            )
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            run_id,
            "ルーキー",
            "niconico",
            "2026-12-26T12:00:00.000Z",
            digest,
            count,
        ),
    )


@pytest.fixture
def db():
    connection = sqlite3.connect(":memory:")

    try:
        migrations = [
            "0003_create_video_sync_runs.sql",
            "0007_add_sync_run_fingerprint.sql",
        ]

        for filename in migrations:
            sql = (MIGRATIONS / filename).read_text(encoding="utf-8-sig")
            connection.executescript(sql)

        yield connection
    finally:
        connection.close()


def test_accepts_completed_run_with_fingerprint(db):
    insert_run(db, RUN_ID, DIGEST, 3200)

    row = db.execute(
        """
        SELECT video_ids_sha256, video_count
        FROM video_sync_runs
        WHERE run_id = ?
        """,
        (RUN_ID,),
    ).fetchone()

    assert row == (DIGEST, 3200)


def test_allows_legacy_run_without_fingerprint(db):
    insert_run(db, RUN_ID)

    row = db.execute(
        """
        SELECT video_ids_sha256, video_count
        FROM video_sync_runs
        WHERE run_id = ?
        """,
        (RUN_ID,),
    ).fetchone()

    assert row == (None, None)


def test_rejects_incomplete_fingerprint_metadata(db):
    with pytest.raises(
        sqlite3.IntegrityError,
        match="Incomplete synchronization fingerprint",
    ):
        insert_run(db, RUN_ID, DIGEST, None)

    with pytest.raises(
        sqlite3.IntegrityError,
        match="Incomplete synchronization fingerprint",
    ):
        insert_run(db, OTHER_RUN_ID, None, 5)


def test_rejects_invalid_fingerprint(db):
    for digest in ("short", "g" * 64, "A" * 64):
        with pytest.raises(sqlite3.IntegrityError):
            insert_run(db, RUN_ID, digest, 1)


def test_rejects_invalid_video_count(db):
    with pytest.raises(sqlite3.IntegrityError):
        insert_run(db, RUN_ID, DIGEST, 0)

    with pytest.raises(sqlite3.IntegrityError):
        insert_run(db, RUN_ID, DIGEST, -1)


def test_rejects_duplicate_run_id(db):
    insert_run(db, RUN_ID, DIGEST, 2)

    with pytest.raises(sqlite3.IntegrityError):
        insert_run(db, RUN_ID, DIGEST, 2)


def test_rejects_partial_metadata_updates(db):
    insert_run(db, RUN_ID, DIGEST, 2)

    with pytest.raises(
        sqlite3.IntegrityError,
        match="Incomplete synchronization fingerprint",
    ):
        db.execute(
            """
            UPDATE video_sync_runs
            SET video_count = NULL
            WHERE run_id = ?
            """,
            (RUN_ID,),
        )

    row = db.execute(
        """
        SELECT video_ids_sha256, video_count
        FROM video_sync_runs
        WHERE run_id = ?
        """,
        (RUN_ID,),
    ).fetchone()

    assert row == (DIGEST, 2)
