"""
BE3: Verify versioned video collections and atomic publication.
BE3: 動画コレクションのバージョン管理とアトミックな公開を検証する。

Apply the complete migration chain and use verified staging fixtures
for authorized publication tests.
全マイグレーションを適用し、正規の公開テストには検証済み
ステージングデータを使用する。
"""

import hashlib
import json
import sqlite3
import uuid
from pathlib import Path

import pytest

MIGRATIONS_DIR = Path(__file__).resolve().parents[1] / "migrations"
STATUS = "ルーキー"
EVENT_ID = "2026winter"
COLLECTED_AT = "2026-12-01T12:00:00Z"


@pytest.fixture
def db():
    """
    Apply migrations 0001 through 0009 in order.
    マイグレーション 0001 から 0009 を順番に適用する。
    """
    connection = sqlite3.connect(":memory:")
    connection.execute("PRAGMA foreign_keys = ON")

    try:
        migrations = sorted(MIGRATIONS_DIR.glob("[0-9][0-9][0-9][0-9]_*.sql"))

        # BE3: Include all dependencies of versioned collections.
        # BE3: バージョン付きコレクションの依存テーブルも作成する。
        for migration in migrations:
            if int(migration.name[:4]) > 9:
                continue

            connection.executescript(migration.read_text(encoding="utf-8"))

        yield connection
    finally:
        connection.close()


def sha256(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def json_text(value):
    """
    Use compact UTF-8-compatible JSON for staging checksums.
    ステージングのチェックサム用にコンパクトな JSON を使用する。
    """
    return json.dumps(
        value,
        ensure_ascii=False,
        separators=(",", ":"),
    )


def create_collection(db, collection_id, event_id=EVENT_ID, count=2):
    db.execute(
        """
        INSERT INTO video_collection_versions
            (collection_id, event_id, status, expected_video_count)
        VALUES (?, ?, ?, ?)
        """,
        (collection_id, event_id, STATUS, count),
    )


def add_video(db, collection_id, video_id):
    """
    Insert a complete video record matching the staging contract.
    ステージング規約と一致する完全な動画レコードを登録する。
    """
    db.execute(
        """
        INSERT INTO video_collection_items (
            collection_id,
            video_id,
            title,
            user_id,
            user_name,
            posted_at,
            description,
            duration_time,
            view_count,
            like_count,
            comment_count,
            mylist_count,
            video_url,
            thumbnail_url,
            excluded,
            deleted
        )
        VALUES (
            ?, ?, ?, NULL, NULL, ?, '',
            0, 0, 0, 0, 0, ?, NULL, 0, 0
        )
        """,
        (
            collection_id,
            video_id,
            f"Test {video_id}",
            COLLECTED_AT,
            f"https://www.nicovideo.jp/watch/{video_id}",
        ),
    )


def make_staging_payload(video_id, title):
    """
    Produce a staged Niconico record matching the collection item.
    コレクション内の動画と一致するニコニコのステージングデータを作成する。
    """
    return {
        "contentId": video_id,
        "title": title,
        "userId": None,
        "userName": None,
        "startTime": COLLECTED_AT,
        "description": "",
        "lengthSeconds": 0,
        "viewCounter": 0,
        "likeCounter": 0,
        "commentCounter": 0,
        "mylistCounter": 0,
        "thumbnailUrl": None,
        "status": STATUS,
        "excluded": False,
    }


def create_verified_staging(db, collection_id):
    """
    Create verified staging records for a complete prepared collection.
    完全な準備済みコレクションに対応する検証済みステージングを作成する。

    The source run is unique to the test collection.
    テストコレクションごとに一意の実行 ID を使用する。
    """
    collection = db.execute(
        """
        SELECT expected_video_count, status
        FROM video_collection_versions
        WHERE collection_id = ?
        """,
        (collection_id,),
    ).fetchone()

    assert collection is not None

    expected_count, status = collection

    rows = db.execute(
        """
        SELECT video_id, title
        FROM video_collection_items
        WHERE collection_id = ?
        ORDER BY video_id
        """,
        (collection_id,),
    ).fetchall()

    # BE3: Test fixtures must not authorize incomplete collections.
    # BE3: 不完全なコレクションには検証済みデータを発行しない。
    if len(rows) != expected_count:
        raise sqlite3.IntegrityError("Cannot verify an incomplete test collection")

    videos = [make_staging_payload(video_id, title) for video_id, title in rows]

    run_id = str(
        uuid.uuid5(
            uuid.NAMESPACE_URL,
            f"be3-versioned-test:{collection_id}",
        )
    )

    video_ids = sorted(video["contentId"] for video in videos)
    fingerprint = sha256(json_text(video_ids))
    chunk_hash = sha256(json_text(videos))

    db.execute(
        """
        INSERT INTO video_sync_staging_runs (
            run_id,
            status,
            source,
            collected_at,
            expected_video_count,
            expected_chunk_count,
            video_ids_sha256
        )
        VALUES (?, ?, 'niconico', ?, ?, 1, ?)
        """,
        (
            run_id,
            status,
            COLLECTED_AT,
            expected_count,
            fingerprint,
        ),
    )

    db.execute(
        """
        INSERT INTO video_sync_staging_chunks (
            run_id,
            chunk_index,
            video_count,
            chunk_sha256
        )
        VALUES (?, 0, ?, ?)
        """,
        (run_id, expected_count, chunk_hash),
    )

    for index, video in enumerate(videos):
        db.execute(
            """
            INSERT INTO video_sync_staging_videos (
                run_id,
                chunk_index,
                video_index,
                video_id,
                payload_json
            )
            VALUES (?, 0, ?, ?, ?)
            """,
            (
                run_id,
                index,
                video["contentId"],
                json_text(video),
            ),
        )

    db.execute(
        """
        UPDATE video_sync_staging_runs
        SET state = 'verified'
        WHERE run_id = ?
          AND state = 'pending'
        """,
        (run_id,),
    )

    run = db.execute(
        """
        SELECT staging_revision, video_ids_sha256, state
        FROM video_sync_staging_runs
        WHERE run_id = ?
        """,
        (run_id,),
    ).fetchone()

    assert run is not None
    assert run[2] == "verified"

    return run_id, run[0], run[1]


def mark_ready(db, collection_id):
    """
    Finalize through verified staging provenance.
    検証済みステージングの出所情報を指定して確定する。
    """
    run_id, staging_revision, fingerprint = create_verified_staging(
        db,
        collection_id,
    )

    # BE3: Provenance and readiness are written in one SQL statement.
    # BE3: 出所情報と準備完了状態を一つの SQL 文で更新する。
    db.execute(
        """
        UPDATE video_collection_versions
        SET
            state = 'ready',
            staging_run_id = ?,
            staging_revision = ?,
            staging_video_ids_sha256 = ?
        WHERE collection_id = ?
          AND state = 'preparing'
        """,
        (
            run_id,
            staging_revision,
            fingerprint,
            collection_id,
        ),
    )


def publish(db, collection_id, revision=None):
    if revision is None:
        db.execute(
            """
            INSERT INTO video_active_collections
                (event_id, status, collection_id)
            VALUES (?, ?, ?)
            """,
            (EVENT_ID, STATUS, collection_id),
        )
    else:
        db.execute(
            """
            UPDATE video_active_collections
            SET collection_id = ?, revision = ?
            WHERE event_id = ?
              AND status = ?
            """,
            (collection_id, revision, EVENT_ID, STATUS),
        )


def test_incomplete_collection_cannot_be_published(db):
    create_collection(db, "version-a")
    add_video(db, "version-a", "sm100")

    with pytest.raises(sqlite3.IntegrityError):
        mark_ready(db, "version-a")

    with pytest.raises(sqlite3.IntegrityError):
        publish(db, "version-a")

    count = db.execute("SELECT COUNT(*) FROM video_active_collections").fetchone()[0]

    assert count == 0


def test_complete_collection_can_be_published(db):
    create_collection(db, "version-a")
    add_video(db, "version-a", "sm100")
    add_video(db, "version-a", "sm101")

    mark_ready(db, "version-a")
    publish(db, "version-a")

    active = db.execute(
        """
        SELECT collection_id, revision
        FROM video_active_collections
        WHERE event_id = ?
          AND status = ?
        """,
        (EVENT_ID, STATUS),
    ).fetchone()

    assert active == ("version-a", 1)

    published_at = db.execute("""
        SELECT published_at
        FROM video_collection_versions
        WHERE collection_id = 'version-a'
        """).fetchone()[0]

    assert published_at is not None


def test_atomic_switch_and_rollback(db):
    for collection_id in ("version-a", "version-b"):
        create_collection(db, collection_id)
        add_video(db, collection_id, "sm100")
        add_video(db, collection_id, "sm101")
        mark_ready(db, collection_id)

    publish(db, "version-a")
    publish(db, "version-b", revision=2)

    active = db.execute(
        "SELECT collection_id FROM video_active_collections"
    ).fetchone()[0]

    assert active == "version-b"

    # BE3: Roll back by switching the active pointer.
    # BE3: 公開先の参照を戻すことでロールバックする。
    publish(db, "version-a", revision=3)

    active, revision = db.execute("""
        SELECT collection_id, revision
        FROM video_active_collections
        """).fetchone()

    assert (active, revision) == ("version-a", 3)


def test_invalid_revision_is_rejected(db):
    for collection_id in ("version-a", "version-b"):
        create_collection(db, collection_id)
        add_video(db, collection_id, "sm100")
        add_video(db, collection_id, "sm101")
        mark_ready(db, collection_id)

    publish(db, "version-a")

    with pytest.raises(sqlite3.IntegrityError):
        publish(db, "version-b", revision=1)

    active = db.execute(
        "SELECT collection_id FROM video_active_collections"
    ).fetchone()[0]

    assert active == "version-a"


def test_ready_collection_is_immutable(db):
    create_collection(db, "version-a")
    add_video(db, "version-a", "sm100")
    add_video(db, "version-a", "sm101")
    mark_ready(db, "version-a")
    publish(db, "version-a")

    with pytest.raises(sqlite3.IntegrityError):
        add_video(db, "version-a", "sm102")

    with pytest.raises(sqlite3.IntegrityError):
        db.execute("""
            UPDATE video_collection_items
            SET title = 'Changed'
            WHERE collection_id = 'version-a'
            """)

    with pytest.raises(sqlite3.IntegrityError):
        db.execute("""
            DELETE FROM video_collection_items
            WHERE collection_id = 'version-a'
            """)


def test_event_isolation(db):
    create_collection(db, "winter-version", "2026winter", 1)
    create_collection(db, "summer-version", "2026summer", 1)

    add_video(db, "winter-version", "sm100")
    add_video(db, "summer-version", "sm100")

    mark_ready(db, "winter-version")
    mark_ready(db, "summer-version")

    publish(db, "winter-version")

    with pytest.raises(sqlite3.IntegrityError):
        publish(db, "summer-version")

    assert db.execute("SELECT COUNT(*) FROM video_collection_items").fetchone()[0] == 2


def test_collection_metadata_is_immutable(db):
    create_collection(db, "version-a")

    for column, value in (
        ("event_id", "2026summer"),
        ("status", "その他"),
        ("expected_video_count", 3),
    ):
        with pytest.raises(sqlite3.IntegrityError):
            db.execute(
                f"""
                UPDATE video_collection_versions
                SET {column} = ?
                WHERE collection_id = ?
                """,
                (value, "version-a"),
            )


def test_cannot_move_video_into_ready_collection(db):
    create_collection(db, "version-a", count=1)
    create_collection(db, "version-b", count=1)

    add_video(db, "version-a", "sm100")
    add_video(db, "version-b", "sm101")

    mark_ready(db, "version-a")

    with pytest.raises(sqlite3.IntegrityError):
        db.execute("""
            UPDATE video_collection_items
            SET collection_id = 'version-a'
            WHERE collection_id = 'version-b'
              AND video_id = 'sm101'
            """)

    assert db.execute("""
        SELECT COUNT(*)
        FROM video_collection_items
        WHERE collection_id = 'version-a'
        """).fetchone()[0] == 1


def test_ready_collection_cannot_be_deleted(db):
    create_collection(db, "version-a", count=1)
    add_video(db, "version-a", "sm100")
    mark_ready(db, "version-a")

    with pytest.raises(sqlite3.IntegrityError):
        db.execute("""
            DELETE FROM video_collection_versions
            WHERE collection_id = 'version-a'
            """)


def test_active_publication_cannot_be_deleted(db):
    create_collection(db, "version-a", count=1)
    add_video(db, "version-a", "sm100")
    mark_ready(db, "version-a")
    publish(db, "version-a")

    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            """
            DELETE FROM video_active_collections
            WHERE event_id = ?
              AND status = ?
            """,
            (EVENT_ID, STATUS),
        )

    assert (
        db.execute("SELECT collection_id FROM video_active_collections").fetchone()[0]
        == "version-a"
    )


def test_collection_cannot_exceed_expected_count(db):
    create_collection(db, "version-overflow", count=2)

    add_video(db, "version-overflow", "sm100")
    add_video(db, "version-overflow", "sm101")

    # BE3: A third video must be rejected.
    # BE3: 予定件数を超える 3 件目の動画を拒否する。
    with pytest.raises(sqlite3.IntegrityError):
        add_video(db, "version-overflow", "sm102")

    assert db.execute("""
        SELECT COUNT(*)
        FROM video_collection_items
        WHERE collection_id = 'version-overflow'
        """).fetchone()[0] == 2

    # BE3: Identical retries must not increase the count.
    # BE3: 同一データの再試行で件数が増えないことを確認する。
    db.execute(
        """
        INSERT INTO video_collection_items (
            collection_id,
            video_id,
            title,
            posted_at,
            description,
            duration_time,
            view_count,
            like_count,
            comment_count,
            mylist_count,
            video_url,
            excluded,
            deleted
        )
        VALUES (?, ?, ?, ?, '', 0, 0, 0, 0, 0, ?, 0, 0)
        ON CONFLICT(collection_id, video_id) DO NOTHING
        """,
        (
            "version-overflow",
            "sm100",
            "Test sm100",
            COLLECTED_AT,
            "https://www.nicovideo.jp/watch/sm100",
        ),
    )

    assert db.execute("""
        SELECT COUNT(*)
        FROM video_collection_items
        WHERE collection_id = 'version-overflow'
        """).fetchone()[0] == 2


def test_direct_ready_transition_requires_verified_source(db):
    create_collection(db, "unverified-collection", count=2)
    add_video(db, "unverified-collection", "sm100")
    add_video(db, "unverified-collection", "sm101")

    # BE3: Matching the expected count must not authorize finalization.
    # BE3: 件数が一致するだけでは確定処理を許可しない。
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("""
            UPDATE video_collection_versions
            SET state = 'ready'
            WHERE collection_id = 'unverified-collection'
            """)

    # BE3: A rejected transition must leave the collection unpublished.
    # BE3: 拒否された遷移ではコレクションを未公開のまま維持する。
    state = db.execute("""
        SELECT state
        FROM video_collection_versions
        WHERE collection_id = 'unverified-collection'
        """).fetchone()[0]

    assert state == "preparing"


def test_finalized_staging_provenance_cannot_be_changed(db):
    create_collection(db, "version-provenance", count=1)
    add_video(db, "version-provenance", "sm100")
    mark_ready(db, "version-provenance")

    original = db.execute("""
        SELECT staging_run_id, staging_revision,
               staging_video_ids_sha256
        FROM video_collection_versions
        WHERE collection_id = 'version-provenance'
        """).fetchone()

    assert original[0] is not None

    # BE3: Finalized provenance must not be replaceable.
    # BE3: 確定済みの出所情報を差し替えられないことを確認する。
    for column, value in (
        ("staging_run_id", None),
        ("staging_revision", 999),
        ("staging_video_ids_sha256", "0" * 64),
    ):
        with pytest.raises(sqlite3.IntegrityError):
            db.execute(
                f"""
                UPDATE video_collection_versions
                SET {column} = ?
                WHERE collection_id = ?
                """,
                (value, "version-provenance"),
            )

    current = db.execute("""
        SELECT staging_run_id, staging_revision,
               staging_video_ids_sha256
        FROM video_collection_versions
        WHERE collection_id = 'version-provenance'
        """).fetchone()

    assert current == original


def test_preparing_collection_cannot_fake_ready_provenance(db):
    create_collection(db, "version-unverified", count=1)
    add_video(db, "version-unverified", "sm100")

    # BE3: Invented provenance cannot authorize finalization.
    # BE3: 架空の出所情報では確定を許可しない。
    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            """
            UPDATE video_collection_versions
            SET state = 'ready',
                staging_run_id = ?,
                staging_revision = 0,
                staging_video_ids_sha256 = ?
            WHERE collection_id = 'version-unverified'
            """,
            (
                "abcdef12-1234-4123-8123-123456789abc",
                "0" * 64,
            ),
        )

    state = db.execute("""
        SELECT state
        FROM video_collection_versions
        WHERE collection_id = 'version-unverified'
        """).fetchone()[0]

    assert state == "preparing"


def test_verified_staging_records_remain_immutable(db):
    create_collection(db, "version-frozen", count=1)
    add_video(db, "version-frozen", "sm100")
    mark_ready(db, "version-frozen")

    run_id = db.execute("""
        SELECT staging_run_id
        FROM video_collection_versions
        WHERE collection_id = 'version-frozen'
        """).fetchone()[0]

    # BE3: A finalized collection must keep its verified source.
    # BE3: 確定済みコレクションの検証元データを保持する。
    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            """
            UPDATE video_sync_staging_videos
            SET payload_json = '{}'
            WHERE run_id = ?
            """,
            (run_id,),
        )

    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            """
            DELETE FROM video_sync_staging_videos
            WHERE run_id = ?
            """,
            (run_id,),
        )
