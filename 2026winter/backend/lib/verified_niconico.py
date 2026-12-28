"""BE3: Verified Niconico Snapshot Search collection.
BE3: ニコニコのスナップショット検索結果を検証しながら収集する。

This collector checks pagination consistency and video IDs.
ページ間の整合性と動画 ID を確認する。
It does not authorize deletion of missing videos.
取得できなかった動画の削除は許可しない。
"""

from dataclasses import dataclass
from html import unescape

import requests

SEARCH_URL = (
    "https://snapshot.search.nicovideo.jp" "/api/v2/snapshot/video/contents/search"
)

FIELDS = [
    "contentId",
    "title",
    "userId",
    "description",
    "startTime",
    "viewCounter",
    "likeCounter",
    "commentCounter",
    "mylistCounter",
    "tags",
    "lengthSeconds",
]


class IncompleteCollectionError(RuntimeError):
    """The search result could not be verified as complete.
    検索結果が完全であることを確認できなかった。
    """


@dataclass
class VerifiedCollection:
    videos: list[dict]
    expected_total: int
    page_count: int


def fetch_verified_videos(
    tag: str,
    limit: int = 100,
) -> VerifiedCollection:
    """Collect all pages and verify their consistency.
    全ページを収集し、整合性を検証する。

    HTTP and JSON errors propagate to the caller.
    HTTP と JSON のエラーは呼び出し元に伝播する。
    """
    if not isinstance(tag, str) or not tag.strip():
        raise ValueError("Tag must not be empty")

    if type(limit) is not int or not 1 <= limit <= 100:
        raise ValueError("Limit must be between 1 and 100")

    videos = []
    seen_ids = set()
    offset = 0
    expected_total = None
    page_count = 0

    while True:
        if offset > 100000:
            raise IncompleteCollectionError("Niconico pagination offset limit exceeded")

        params = {
            "q": tag,
            "targets": "tagsExact",
            "fields": ",".join(FIELDS),
            "_limit": limit,
            "_offset": offset,
            "_sort": "+startTime",
        }

        response = requests.get(
            SEARCH_URL,
            params=params,
            timeout=30,
        )
        response.raise_for_status()

        result = response.json()

        if not isinstance(result, dict):
            raise IncompleteCollectionError("Invalid Niconico response")

        meta = result.get("meta")
        page = result.get("data")

        if not isinstance(meta, dict):
            raise IncompleteCollectionError("Missing Niconico metadata")

        total = meta.get("totalCount")

        if (
            meta.get("status") != 200
            or type(total) is not int
            or total < 0
            or not isinstance(page, list)
        ):
            raise IncompleteCollectionError("Invalid Niconico search metadata")

        if expected_total is None:
            expected_total = total
        elif total != expected_total:
            raise IncompleteCollectionError(
                "Niconico total count changed during collection"
            )

        remaining = expected_total - len(videos)

        if remaining < 0:
            raise IncompleteCollectionError("Collected more videos than expected")

        expected_page_size = min(limit, remaining)

        if len(page) != expected_page_size:
            raise IncompleteCollectionError(
                "Niconico pagination returned an unexpected " "number of videos"
            )

        for video in page:
            if not isinstance(video, dict):
                raise IncompleteCollectionError("Invalid Niconico video record")

            video_id = video.get("contentId")

            if not isinstance(video_id, str) or not video_id or video_id in seen_ids:
                raise IncompleteCollectionError(
                    "Missing or duplicate Niconico video ID"
                )

            seen_ids.add(video_id)

            for field in ("title", "description"):
                if isinstance(video.get(field), str):
                    video[field] = unescape(video[field])

            videos.append(video)

        page_count += 1

        if len(videos) == expected_total:
            break

        offset += limit

    return VerifiedCollection(
        videos=videos,
        expected_total=expected_total,
        page_count=page_count,
    )
