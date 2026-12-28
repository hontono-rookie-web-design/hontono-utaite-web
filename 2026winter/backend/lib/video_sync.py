"""Prepare safe SQL statements for D1 video synchronization.
D1 の動画同期用に安全な SQL 文を準備する。
"""

METADATA_COLUMNS = (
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
)


def build_video_upserts(videos: list[dict]) -> list[dict]:
    """Build parameterized SQL statements without executing them.
    パラメータ化した SQL 文を生成し、実行はしない。

    Existing grouping and ranking fields are preserved.
    既存のグループ分けと順位のフィールドを保持する。
    Previously deleted videos are restored when fetched again.
    削除済みの動画は再取得時に復元する。
    """
    statements = []
    seen_ids = set()

    for video in videos:
        video_id = str(video.get("video_id", "")).strip()

        if not video_id:
            raise ValueError("video_id is required")

        if video_id in seen_ids:
            raise ValueError(f"Duplicate video_id: {video_id}")

        seen_ids.add(video_id)

        if not isinstance(video.get("title"), str) or not video["title"]:
            raise ValueError(f"title is required for {video_id}")

        columns = [column for column in METADATA_COLUMNS if column in video]

        insert_columns = ["video_id", *columns]
        placeholders = ", ".join("?" for _ in insert_columns)

        update_columns = ", ".join(
            f"{column} = excluded.{column}" for column in columns
        )

        sql = f"""
            INSERT INTO videos ({", ".join(insert_columns)})
            VALUES ({placeholders})
            ON CONFLICT(video_id) DO UPDATE SET
                {update_columns},
                deleted = 0
        """

        params = [video_id, *(video[column] for column in columns)]

        statements.append(
            {
                "sql": sql,
                "params": params,
            }
        )

    return statements


def build_scoped_deletion(
    status: str,
    fetched_ids: list[str],
) -> dict:
    """Prepare a scoped deletion statement without executing it.
    対象範囲を限定した削除文を準備し、実行はしない。

    Empty results are rejected to avoid accidental mass deletion.
    誤った大量削除を防ぐため空の結果を拒否する。
    """
    if not status or not status.strip():
        raise ValueError("status is required")

    if not fetched_ids:
        raise ValueError("Cannot delete based on empty fetch results")

    if any(
        not isinstance(video_id, str) or not video_id.strip()
        for video_id in fetched_ids
    ):
        raise ValueError("Invalid video_id")

    if len(fetched_ids) != len(set(fetched_ids)):
        raise ValueError("Duplicate video_id found")

    placeholders = ", ".join("?" for _ in fetched_ids)

    return {
        "sql": f"""
            UPDATE videos
            SET deleted = 1
            WHERE status = ?
              AND video_id NOT IN ({placeholders})
        """,
        "params": [status, *fetched_ids],
    }


def validate_sync_safety(
    fetched_ids: list[str],
    existing_ids: list[str],
    *,
    fetch_complete: bool,
    max_deletion_ratio: float = 0.2,
) -> None:
    """Validate a video fetch before generating deletion statements.
    削除文を生成する前に動画の取得結果を検証する。
    """
    if not fetch_complete:
        raise ValueError("Video fetch is incomplete")

    if not fetched_ids:
        raise ValueError("Cannot synchronize empty fetch results")

    if (
        not isinstance(max_deletion_ratio, (int, float))
        or isinstance(max_deletion_ratio, bool)
        or not 0 <= max_deletion_ratio <= 1
    ):
        raise ValueError("Invalid max_deletion_ratio")

    if len(fetched_ids) != len(set(fetched_ids)):
        raise ValueError("Duplicate fetched video_id")

    if len(existing_ids) != len(set(existing_ids)):
        raise ValueError("Duplicate existing video_id")

    existing = set(existing_ids)
    fetched = set(fetched_ids)

    missing = existing - fetched

    if existing:
        deletion_ratio = len(missing) / len(existing)

        if deletion_ratio > max_deletion_ratio:
            raise ValueError(
                f"Too many missing videos: "
                f"{len(missing)}/{len(existing)} "
                f"({deletion_ratio:.1%})"
            )


def build_video_sync_plan(
    videos: list[dict],
    existing_ids: list[str],
    status: str,
    *,
    fetch_complete: bool,
    max_deletion_ratio: float = 0.2,
) -> list[dict]:
    """Prepare a validated video synchronization batch.
    検証済みの動画同期バッチを準備する。

    All validation must succeed before returning SQL statements.
    すべての検証に成功した場合のみ SQL 文を返す。
    The caller must execute the complete batch atomically.
    呼び出し元はバッチ全体をアトミックに実行すること。
    """
    if not isinstance(status, str) or not status.strip():
        raise ValueError("status is required")

    if not videos:
        raise ValueError("Cannot synchronize empty fetch results")

    fetched_ids = [str(video.get("video_id", "")).strip() for video in videos]

    if any(video.get("status") != status for video in videos):
        raise ValueError("Video status does not match sync scope")

    # Validate metadata and reject invalid or duplicate video IDs.
    # メタデータを検証し、不正または重複した動画 ID を拒否する。
    upserts = build_video_upserts(videos)

    # Reject incomplete fetches and excessive deletions.
    # 不完全な取得結果と過剰な削除を拒否する。
    validate_sync_safety(
        fetched_ids,
        existing_ids,
        fetch_complete=fetch_complete,
        max_deletion_ratio=max_deletion_ratio,
    )

    deletion = build_scoped_deletion(status, fetched_ids)

    return [*upserts, deletion]
