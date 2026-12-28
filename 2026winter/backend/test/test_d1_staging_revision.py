"""BE3: Test staging mutation revisions and immutability.
BE3: ステージング変更時のリビジョンと不変性をテストする。
"""

import sqlite3
from pathlib import Path

import pytest

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"

RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197"


@pytest.fixture
def db():
    connection = sqlite3.connect(":memory:")
    connection.execute("PRAGMA foreign_keys = ON")

    for filename in (
        "0004_create_video_sync_staging.sql",
        "0005_add_staging_video_index.sql",
        "0006_add_staging_revision.sql",
    ):
        sql = (MIGRATIONS / filename).read_text(encoding="utf-8-sig")
        connection.executescript(sql)

    try:
        yield connection
    finally:
        connection.close()


def create_run(db):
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
            "niconico",
            "2026-12-26T12:00:00.000Z",
            2,
            1,
            "a" * 64,
        ),
    )


def insert_chunk(db):
    db.execute(
        """
        INSERT INTO video_sync_staging_chunks
            (run_id, chunk_index, video_count, chunk_sha256)
        VALUES (?, ?, ?, ?)
        """,
        (RUN_ID, 0, 1, "b" * 64),
    )


def insert_video(db):
    db.execute(
        """
        INSERT INTO video_sync_staging_videos
            (
                run_id, chunk_index, video_index,
                video_id, payload_json
            )
        VALUES (?, ?, ?, ?, ?)
        """,
        (RUN_ID, 0, 0, "sm001", '{"contentId":"sm001"}'),
    )


def revision(db):
    return db.execute(
        """
        SELECT staging_revision
        FROM video_sync_staging_runs
        WHERE run_id = ?
        """,
        (RUN_ID,),
    ).fetchone()[0]


def test_new_run_starts_at_revision_zero(db):
    create_run(db)
    assert revision(db) == 0


def test_inserts_increment_revision(db):
    create_run(db)
    insert_chunk(db)
    insert_video(db)

    assert revision(db) == 2


def test_video_update_increments_revision(db):
    create_run(db)
    insert_chunk(db)
    insert_video(db)

    db.execute(
        """
        UPDATE video_sync_staging_videos
        SET payload_json = ?
        WHERE run_id = ? AND video_id = ?
        """,
        ('{"contentId":"sm001","title":"Updated"}', RUN_ID, "sm001"),
    )

    assert revision(db) == 3


def test_chunk_update_increments_revision(db):
    create_run(db)
    insert_chunk(db)

    db.execute(
        """
        UPDATE video_sync_staging_chunks
        SET chunk_sha256 = ?
        WHERE run_id = ? AND chunk_index = 0
        """,
        ("c" * 64, RUN_ID),
    )

    assert revision(db) == 2


def test_video_delete_increments_revision(db):
    create_run(db)
    insert_chunk(db)
    insert_video(db)

    db.execute(
        """
        DELETE FROM video_sync_staging_videos
        WHERE run_id = ? AND video_id = ?
        """,
        (RUN_ID, "sm001"),
    )

    assert revision(db) == 3


def test_chunk_delete_increments_revision(db):
    create_run(db)
    insert_chunk(db)

    db.execute(
        """
        DELETE FROM video_sync_staging_chunks
        WHERE run_id = ? AND chunk_index = 0
        """,
        (RUN_ID,),
    )

    assert revision(db) == 2


def test_rejects_mutations_after_verification(db):
    create_run(db)
    insert_chunk(db)
    insert_video(db)

    db.execute(
        """
        UPDATE video_sync_staging_runs
        SET state = 'verified'
        WHERE run_id = ?
        """,
        (RUN_ID,),
    )

    before = revision(db)

    with pytest.raises(
        sqlite3.IntegrityError,
        match="not pending",
    ):
        db.execute(
            """
            UPDATE video_sync_staging_videos
            SET payload_json = ?
            WHERE run_id = ? AND video_id = ?
            """,
            ('{"contentId":"sm001","title":"Changed"}', RUN_ID, "sm001"),
        )

    assert revision(db) == before


def test_rejects_immutable_manifest_changes(db):
    create_run(db)

    with pytest.raises(
        sqlite3.IntegrityError,
        match="immutable",
    ):
        db.execute(
            """
            UPDATE video_sync_staging_runs
            SET expected_video_count = 999
            WHERE run_id = ?
            """,
            (RUN_ID,),
        )

    assert revision(db) == 0


def test_rejects_moving_video_between_chunks(db):
    create_run(db)
    insert_chunk(db)
    insert_video(db)

    with pytest.raises(
        sqlite3.IntegrityError,
        match="Cannot move",
    ):
        db.execute(
            """
            UPDATE video_sync_staging_videos
            SET video_id = 'sm999'
            WHERE run_id = ? AND video_id = 'sm001'
            """,
            (RUN_ID,),
        )

    assert revision(db) == 2


def test_failed_transaction_rolls_back_revisions(db):
    create_run(db)
    db.commit()

    with pytest.raises(sqlite3.IntegrityError):
        with db:
            insert_chunk(db)
            insert_video(db)
            insert_video(db)

    assert revision(db) == 0
    assert (
        db.execute("SELECT COUNT(*) FROM video_sync_staging_chunks").fetchone()[0] == 0
    )
    assert (
        db.execute("SELECT COUNT(*) FROM video_sync_staging_videos").fetchone()[0] == 0
    )
