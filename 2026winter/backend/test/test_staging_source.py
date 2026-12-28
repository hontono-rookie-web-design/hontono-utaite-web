"""Tests for the BE3 verified backend integration adapter.
BE3 の検証済みバックエンド接続処理のテスト。
"""

from unittest.mock import patch

import pytest

from lib.staging_preparation import StagingPreparationError
from lib.staging_source import build_verified_staging_source_plan
from lib.verified_niconico import VerifiedCollection

RUN_ID = "abcdef12-1234-4123-8123-123456789abc"
COLLECTED_AT = "2026-12-29T00:00:00.000Z"
STATUS = "ルーキー"


def make_collection():
    """Create an already verified source collection.
    検証済みの元データを作成する。
    """
    return VerifiedCollection(
        videos=[
            {"contentId": "sm100001", "title": "First"},
            {"contentId": "sm100002", "title": "Second"},
        ],
        expected_total=2,
        page_count=1,
    )


def enrich(videos):
    """Simulate existing metadata enrichment.
    既存のメタデータ補完処理を再現する。
    """
    for video in videos:
        video["userName"] = "Test Singer"
        video["thumbnailUrl"] = "https://example.com/thumbnail.jpg"

    return videos


def classify(videos, worksheet, status):
    """Simulate existing exclusion-list classification.
    既存の除外リストによる分類処理を再現する。
    """
    assert worksheet is EXCLUSION_SHEET

    return [{**video, "status": status, "excluded": False} for video in videos]


EXCLUSION_SHEET = object()


def run_adapter():
    """Build one staging plan with mocked external operations.
    外部処理をモックしてステージング計画を一つ構築する。
    """
    return build_verified_staging_source_plan(
        tag="test-tag",
        exclusion_list_sheet=EXCLUSION_SHEET,
        status=STATUS,
        run_id=RUN_ID,
        collected_at=COLLECTED_AT,
    )


def test_uses_verified_collection_and_existing_processing():
    collection = make_collection()

    with (
        patch(
            "lib.staging_source.fetch_verified_videos",
            return_value=collection,
        ) as fetch,
        patch(
            "lib.staging_source.niconico.attach_username_and_thumbnail",
            side_effect=enrich,
        ) as enrichment,
        patch(
            "lib.staging_source.classify_videos",
            side_effect=classify,
        ) as classification,
    ):
        plan = run_adapter()

    fetch.assert_called_once_with("test-tag", limit=100)
    enrichment.assert_called_once()
    classification.assert_called_once()

    assert plan.expected_video_count == 2
    assert plan.expected_chunk_count == 1
    assert plan.status == STATUS

    videos = plan.collection.chunks[0].videos

    assert [video["contentId"] for video in videos] == [
        "sm100001",
        "sm100002",
    ]
    assert all(video["excluded"] is False for video in videos)

    # Existing enrichment must not modify the source collection.
    # 既存の情報補完処理によって元の収集データを変更してはならない。
    assert all("userName" not in video for video in collection.videos)


def test_rejects_missing_video_after_enrichment():
    with (
        patch(
            "lib.staging_source.fetch_verified_videos",
            return_value=make_collection(),
        ),
        patch(
            "lib.staging_source.niconico.attach_username_and_thumbnail",
            side_effect=lambda videos: videos[:-1],
        ),
    ):
        with pytest.raises(StagingPreparationError, match="count changed"):
            run_adapter()


def test_stops_when_verified_collection_fails():
    with (
        patch(
            "lib.staging_source.fetch_verified_videos",
            side_effect=RuntimeError("Incomplete source"),
        ),
        patch(
            "lib.staging_source.niconico.attach_username_and_thumbnail",
        ) as enrichment,
        patch(
            "lib.staging_source.classify_videos",
        ) as classification,
    ):
        with pytest.raises(RuntimeError, match="Incomplete source"):
            run_adapter()

    # No downstream processing may occur after collection failure.
    # 収集に失敗した場合、後続の処理を実行してはならない。
    enrichment.assert_not_called()
    classification.assert_not_called()


def test_uses_real_exclusion_list_classification():
    """Apply the existing exclusion rules to a verified collection.
    検証済みの収集データに既存の除外リスト判定を適用する。
    """
    sheet_rows = [
        {"video_id": "sm100001", "move_to": "rookie"},
        {"video_id": "sm100002", "move_to": "除外"},
    ]

    with (
        patch(
            "lib.staging_source.fetch_verified_videos",
            return_value=make_collection(),
        ),
        patch(
            "lib.staging_source.niconico.attach_username_and_thumbnail",
            side_effect=enrich,
        ),
        patch(
            "scripts.fetch_videos.sheet_client.fetch_sheet_data",
            return_value=sheet_rows,
        ) as fetch_sheet,
    ):
        # Do not mock classify_videos: exercise the actual implementation.
        # classify_videos はモックせず、実際の処理を検証する。
        plan = run_adapter()

    fetch_sheet.assert_called_once_with(EXCLUSION_SHEET)

    videos = plan.collection.chunks[0].videos

    assert len(videos) == 2
    assert videos[0]["status"] == STATUS
    assert videos[0]["excluded"] is False
    assert videos[1]["status"] == STATUS
    assert videos[1]["excluded"] is True


def test_preserves_verified_ids_with_real_classification():
    """Ensure the real classification keeps all verified video IDs.
    実際の分類処理が検証済みのすべての動画 ID を保持すること。
    """
    sheet_rows = [
        {"video_id": "sm100001", "move_to": ""},
    ]

    collection = make_collection()

    with (
        patch(
            "lib.staging_source.fetch_verified_videos",
            return_value=collection,
        ),
        patch(
            "lib.staging_source.niconico.attach_username_and_thumbnail",
            side_effect=enrich,
        ),
        patch(
            "scripts.fetch_videos.sheet_client.fetch_sheet_data",
            return_value=sheet_rows,
        ),
    ):
        plan = run_adapter()

    videos = plan.collection.chunks[0].videos

    # An empty destination means excluded under the existing rules.
    # 既存のルールでは移動先が空欄の場合は除外扱いになる。
    assert videos[0]["excluded"] is True
    assert videos[1]["excluded"] is False

    assert [video["contentId"] for video in videos] == [
        "sm100001",
        "sm100002",
    ]

    # The original verified collection must remain unchanged.
    # 元の検証済み収集データは変更されてはならない。
    assert all("excluded" not in video for video in collection.videos)
