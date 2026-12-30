"""BE3: SQLite tests for D1 video staging schema.
BE3: D1 動画ステージングスキーマの SQLite テスト。
"""

import sqlite3
from pathlib import Path

import pytest

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"

RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197"

DIGEST = "a" * 64


@pytest.fixture
def db():
    connection = sqlite3.connect(":memory:")

    # SQLite requires explicit foreign-key enforcement.
    # SQLite では外部キー制約を明示的に有効化する必要がある。
    connection.execute("PRAGMA foreign_keys = ON")
    # Apply the complete schema to catch interactions between migrations.
    # マイグレーション間の相互作用を検出するため、スキーマ全体を適用する。
    for filename in (
        "0001_create_videos.sql",
        "0002_create_sync_state.sql",
        "0003_create_video_sync_runs.sql",
        "0004_create_video_sync_staging.sql",
        "0005_add_staging_video_index.sql",
        "0006_add_staging_revision.sql",
        "0007_add_sync_run_fingerprint.sql",
        "0008_safe_staging_run_cleanup.sql",
    ):
        sql = (MIGRATIONS / filename).read_text(encoding="utf-8-sig")
        connection.executescript(sql)

    try:
        yield connection
    finally:
        connection.close()


def insert_run(db, run_id=RUN_ID, expected_count=2):
    db.execute(
        """
        INSERT INTO video_sync_staging_runs
            (
                run_id,
                status,
                source,
                collected_at,
                expected_video_count,
                expected_chunk_count,
                video_ids_sha256
            )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            run_id,
            "ルーキー",
            "niconico",
            "2026-12-26T12:00:00.000Z",
            expected_count,
            2,
            DIGEST,
        ),
    )


def insert_chunk(db, index=0, run_id=RUN_ID):
    db.execute(
        """
        INSERT INTO video_sync_staging_chunks
            (run_id, chunk_index, video_count, chunk_sha256)
        VALUES (?, ?, ?, ?)
        """,
        (run_id, index, 1, DIGEST),
    )


def insert_video(db, video_id, index=0, run_id=RUN_ID):
    db.execute(
        """
        INSERT INTO video_sync_staging_videos
            (run_id, chunk_index, video_id, payload_json)
        VALUES (?, ?, ?, ?)
        """,
        (
            run_id,
            index,
            video_id,
            '{"contentId":"' + video_id + '"}',
        ),
    )


def test_creates_all_staging_tables(db):
    names = {row[0] for row in db.execute("""
            SELECT name FROM sqlite_master
            WHERE type = 'table'
            """).fetchall()}

    assert {
        "video_sync_staging_runs",
        "video_sync_staging_chunks",
        "video_sync_staging_videos",
    }.issubset(names)


def test_accepts_valid_staged_collection(db):
    insert_run(db)
    insert_chunk(db, 0)
    insert_video(db, "sm1", 0)

    assert (
        db.execute("SELECT COUNT(*) FROM video_sync_staging_videos").fetchone()[0] == 1
    )


def test_rejects_duplicate_chunk_index(db):
    insert_run(db)
    insert_chunk(db, 0)

    with pytest.raises(sqlite3.IntegrityError):
        insert_chunk(db, 0)


def test_rejects_duplicate_video_across_chunks(db):
    insert_run(db)
    insert_chunk(db, 0)
    insert_chunk(db, 1)

    insert_video(db, "sm1", 0)

    with pytest.raises(sqlite3.IntegrityError):
        insert_video(db, "sm1", 1)


def test_rejects_chunk_without_collection(db):
    with pytest.raises(sqlite3.IntegrityError):
        insert_chunk(db, 0)


def test_rejects_video_without_chunk(db):
    insert_run(db)

    with pytest.raises(sqlite3.IntegrityError):
        insert_video(db, "sm1", 0)


def test_rejects_invalid_collection_count(db):
    with pytest.raises(sqlite3.IntegrityError):
        insert_run(db, expected_count=0)


def test_rejects_invalid_chunk_index(db):
    insert_run(db)

    with pytest.raises(sqlite3.IntegrityError):
        insert_chunk(db, -1)


def test_rejects_oversized_chunk_count(db):
    insert_run(db)

    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            """
            INSERT INTO video_sync_staging_chunks
                (run_id, chunk_index, video_count, chunk_sha256)
            VALUES (?, ?, ?, ?)
            """,
            (RUN_ID, 0, 1001, DIGEST),
        )


def test_rejects_invalid_source(db):
    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            """
            INSERT INTO video_sync_staging_runs
                (
                    run_id, status, source, collected_at,
                    expected_video_count, expected_chunk_count,
                    video_ids_sha256
                )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                RUN_ID,
                "ルーキー",
                "unknown",
                "2026-12-26T12:00:00.000Z",
                2,
                2,
                DIGEST,
            ),
        )


def test_cascades_collection_deletion(db):
    insert_run(db)
    insert_chunk(db)
    insert_video(db, "sm1")

    db.execute(
        "DELETE FROM video_sync_staging_runs WHERE run_id = ?",
        (RUN_ID,),
    )

    for table in (
        "video_sync_staging_chunks",
        "video_sync_staging_videos",
    ):
        count = db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]

        assert count == 0


def test_rolls_back_failed_chunk_transaction(db):
    insert_run(db)
    db.commit()

    with pytest.raises(sqlite3.IntegrityError):
        with db:
            insert_chunk(db)
            insert_video(db, "sm1")
            insert_video(db, "sm1")

    assert (
        db.execute("SELECT COUNT(*) FROM video_sync_staging_chunks").fetchone()[0] == 0
    )

    assert (
        db.execute("SELECT COUNT(*) FROM video_sync_staging_videos").fetchone()[0] == 0
    )


@pytest.mark.parametrize("state", ["verified", "committed"])
def test_rejects_deletion_of_non_pending_collection(db, state):
    # Completed or verified collections must not be deleted by cleanup.
    # 検証済みまたはコミット済みの収集データはクリーンアップで削除できない。
    insert_run(db)
    insert_chunk(db)
    insert_video(db, "sm1")

    db.execute(
        "UPDATE video_sync_staging_runs SET state = ? WHERE run_id = ?",
        (state, RUN_ID),
    )

    with pytest.raises(
        sqlite3.IntegrityError,
        match="Cannot delete a non-pending staging collection",
    ):
        db.execute(
            "DELETE FROM video_sync_staging_runs WHERE run_id = ?",
            (RUN_ID,),
        )

    # Rejected cleanup must preserve the entire staging collection.
    # 拒否されたクリーンアップでは収集データ全体が保持されること。
    for table in (
        "video_sync_staging_runs",
        "video_sync_staging_chunks",
        "video_sync_staging_videos",
    ):
        count = db.execute(
            f"SELECT COUNT(*) FROM {table} WHERE run_id = ?",
            (RUN_ID,),
        ).fetchone()[0]

        assert count == 1
