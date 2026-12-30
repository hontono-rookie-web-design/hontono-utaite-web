"""BE3: Safely prepare enriched and classified videos for D1 staging.
BE3: 情報補完・分類済みの動画を D1 ステージング用に安全に準備する。

This module does not perform database writes.
このモジュールはデータベースへの書き込みを行わない。
"""

from collections.abc import Callable

from lib.staging_plan import StagingUploadPlan, build_staging_upload_plan
from lib.verified_niconico import VerifiedCollection


class StagingPreparationError(ValueError):
    """The prepared collection does not match the verified source.
    準備済みの収集データが検証済みの元データと一致しない。
    """


def _require_matching_ids(
    videos: list[dict],
    expected_ids: list[str],
) -> None:
    """Reject missing, duplicated, or reordered video IDs.
    動画 ID の欠落・重複・順序変更を拒否する。
    """
    if not isinstance(videos, list) or len(videos) != len(expected_ids):
        raise StagingPreparationError("Video count changed during preparation")

    if any(not isinstance(video, dict) for video in videos):
        raise StagingPreparationError("Invalid prepared video record")

    actual_ids = [video.get("contentId") for video in videos]

    if actual_ids != expected_ids:
        raise StagingPreparationError("Video IDs changed during preparation")


def prepare_staging_upload_plan(
    collection: VerifiedCollection,
    *,
    enrich: Callable[[list[dict]], list[dict]],
    classify: Callable[[list[dict], str], list[dict]],
    run_id: str,
    status: str,
    collected_at: str,
) -> StagingUploadPlan:
    """Prepare one complete collection using trusted processing functions.
    信頼できる処理関数で完全な収集データを一つ準備する。
    """
    if not isinstance(collection, VerifiedCollection):
        raise StagingPreparationError("VerifiedCollection is required")

    if (
        not isinstance(collection.videos, list)
        or not collection.videos
        or type(collection.expected_total) is not int
        or collection.expected_total != len(collection.videos)
    ):
        raise StagingPreparationError("Invalid verified collection count")

    expected_ids = [video.get("contentId") for video in collection.videos]

    if any(
        not isinstance(video_id, str) or not video_id for video_id in expected_ids
    ) or len(set(expected_ids)) != len(expected_ids):
        raise StagingPreparationError("Invalid verified video IDs")

    # Copy the verified records before the existing enrichment mutates them.
    # 既存の情報補完処理による変更前に、検証済みレコードをコピーする。
    prepared_videos = [dict(video) for video in collection.videos]

    enriched = enrich(prepared_videos)

    _require_matching_ids(enriched, expected_ids)

    classified = classify(enriched, status)

    _require_matching_ids(classified, expected_ids)

    # Every video must have the trusted collection status and a boolean exclusion flag.
    # 各動画には信頼できる収集区分と真偽値の除外フラグが必要。
    for video in classified:
        if video.get("status") != status:
            raise StagingPreparationError("Invalid prepared video status")

        if type(video.get("excluded")) is not bool:
            raise StagingPreparationError("Invalid prepared exclusion classification")

    prepared_collection = VerifiedCollection(
        videos=classified,
        expected_total=collection.expected_total,
        page_count=collection.page_count,
    )

    return build_staging_upload_plan(
        prepared_collection,
        run_id=run_id,
        status=status,
        collected_at=collected_at,
    )
