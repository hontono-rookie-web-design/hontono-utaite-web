"""Prepare safe SQL statements for D1 video synchronization."""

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

    Existing grouping and ranking fields are preserved.
    Previously deleted videos are restored when fetched again.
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
