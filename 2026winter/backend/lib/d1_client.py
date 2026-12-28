"""Database access helpers for the BE3 D1 migration.
BE3 の D1 移行用データベースアクセスヘルパー。

The initial implementation uses SQLite for local testing.
初期実装ではローカルテストに SQLite を使用する。
Remote Cloudflare D1 access will be implemented separately.
リモートの Cloudflare D1 へのアクセスは別途実装する。
"""

import sqlite3


def fetch_videos(
    connection: sqlite3.Connection,
    status: str | None = None,
) -> list[dict]:
    """Fetch video records, optionally filtered by participation status.
    必要に応じて参加ステータスで絞り込み、動画レコードを取得する。
    """
    connection.row_factory = sqlite3.Row

    if status is None:
        cursor = connection.execute("SELECT * FROM videos ORDER BY video_id")
    else:
        cursor = connection.execute(
            "SELECT * FROM videos WHERE status = ? ORDER BY video_id",
            (status,),
        )

    return [dict(row) for row in cursor.fetchall()]


def upsert_videos(
    connection: sqlite3.Connection,
    videos: list[dict],
) -> None:
    """Insert or update video metadata without overwriting grouping results.
    グループ分けの結果を保持して動画メタデータを挿入または更新する。
    """
    if not videos:
        return

    allowed_columns = {
        "title",
        "user_id",
        "user_name",
        "posted_at",
        "description",
        "duration_time",
        "view_count",
        "like_count",
        "comment_count",
        "mylist_count",
        "video_url",
        "thumbnail_url",
        "status",
        "excluded",
    }

    for video in videos:
        video_id = video["video_id"]
        columns = [key for key in video if key in allowed_columns]

        if "title" not in video:
            raise ValueError("Each video must include a title")

        if not columns:
            continue

        column_names = ["video_id", *columns]
        placeholders = ", ".join("?" for _ in column_names)
        update_clause = ", ".join(f"{column} = excluded.{column}" for column in columns)

        sql = f"""
            INSERT INTO videos ({", ".join(column_names)})
            VALUES ({placeholders})
            ON CONFLICT(video_id) DO UPDATE SET
                {update_clause},
                deleted = 0
        """

        values = [video_id, *(video[key] for key in columns)]
        connection.execute(sql, values)


def mark_missing_videos_deleted(
    connection: sqlite3.Connection,
    status: str,
    fetched_ids: list[str],
) -> None:
    """Mark missing videos as deleted within the specified category.
    指定区分内で取得できなかった動画を削除済みにする。

    An empty fetched list is treated as a potentially failed fetch, so no deletion takes place.
    取得リストが空の場合は取得失敗の可能性があるため削除しない。
    """
    if not fetched_ids:
        return

    placeholders = ", ".join("?" for _ in fetched_ids)

    connection.execute(
        f"""
        UPDATE videos
        SET deleted = 1
        WHERE status = ?
          AND video_id NOT IN ({placeholders})
        """,
        (status, *fetched_ids),
    )


def sync_videos(
    connection: sqlite3.Connection,
    videos: list[dict],
    status: str,
) -> None:
    """Synchronize one participation category atomically.
    一つの参加区分をアトミックに同期する。

    Empty results are rejected to avoid accidental mass deletion.
    誤った大量削除を防ぐため空の結果を拒否する。
    """
    if not videos:
        raise ValueError("Cannot synchronize an empty video list")

    video_ids = [str(video["video_id"]) for video in videos]

    if len(video_ids) != len(set(video_ids)):
        raise ValueError("Duplicate video_id found")

    if any(video.get("status") != status for video in videos):
        raise ValueError("Video status does not match synchronization scope")

    with connection:
        upsert_videos(connection, videos)
        mark_missing_videos_deleted(
            connection,
            status=status,
            fetched_ids=video_ids,
        )
