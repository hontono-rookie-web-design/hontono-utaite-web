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
