"""Tests for safe BE3 staging preparation.
BE3 の安全なステージング準備処理のテスト。
"""

import pytest

from lib.staging_preparation import (
    StagingPreparationError,
    prepare_staging_upload_plan,
)
from lib.verified_niconico import VerifiedCollection

RUN_ID = "abcdef12-1234-4123-8123-123456789abc"
STATUS = "ルーキー"
COLLECTED_AT = "2026-12-29T00:00:00.000Z"


def make_collection() -> VerifiedCollection:
    """Create a verified two-video source collection.
    検証済みの動画 2 件の収集データを作成する。
    """
    return VerifiedCollection(
        videos=[
            {"contentId": "sm100001", "title": "First"},
            {"contentId": "sm100002", "title": "Second"},
        ],
        expected_total=2,
        page_count=1,
    )


def enrich(videos: list[dict]) -> list[dict]:
    """Simulate the existing in-place enrichment process.
    既存のデータを直接変更する情報補完処理を再現する。
    """
    for video in videos:
        video["userName"] = "Test Singer"
        video["thumbnailUrl"] = "https://example.com/thumb.jpg"

    return videos


def classify(videos: list[dict], status: str) -> list[dict]:
    """Simulate trusted status and exclusion classification.
    信頼された区分と除外判定を再現する。
    """
    return [{**video, "status": status, "excluded": False} for video in videos]


def prepare(collection, *, enrich_fn=enrich, classify_fn=classify):
    """Run the production preparation function with test dependencies.
    テスト用の依存処理を渡して本番の準備関数を実行する。
    """
    return prepare_staging_upload_plan(
        collection,
        enrich=enrich_fn,
        classify=classify_fn,
        run_id=RUN_ID,
        status=STATUS,
        collected_at=COLLECTED_AT,
    )


def test_prepares_complete_staging_plan():
    collection = make_collection()

    plan = prepare(collection)

    assert plan.run_id == RUN_ID
    assert plan.status == STATUS
    assert plan.expected_video_count == 2
    assert plan.expected_chunk_count == 1
    assert len(plan.video_ids_sha256) == 64

    videos = plan.collection.chunks[0].videos

    assert [video["contentId"] for video in videos] == [
        "sm100001",
        "sm100002",
    ]

    assert all(video["status"] == STATUS for video in videos)
    assert all(video["excluded"] is False for video in videos)
    assert all(video["userName"] == "Test Singer" for video in videos)


def test_preserves_original_verified_collection():
    collection = make_collection()
    original = [dict(video) for video in collection.videos]

    prepare(collection)

    # In-place enrichment must not mutate the verified source.
    # 情報補完処理によって検証済みの元データを変更してはならない。
    assert collection.videos == original


def test_rejects_missing_video_after_enrichment():
    collection = make_collection()

    with pytest.raises(StagingPreparationError, match="count changed"):
        prepare(collection, enrich_fn=lambda videos: videos[:-1])


def test_rejects_reordered_video_ids():
    collection = make_collection()

    with pytest.raises(StagingPreparationError, match="IDs changed"):
        prepare(collection, enrich_fn=lambda videos: list(reversed(videos)))


def test_rejects_modified_video_id():
    collection = make_collection()

    def modify_id(videos):
        videos[0]["contentId"] = "sm999999"
        return videos

    with pytest.raises(StagingPreparationError, match="IDs changed"):
        prepare(collection, enrich_fn=modify_id)


def test_rejects_duplicate_ids_after_classification():
    collection = make_collection()

    def duplicate_ids(videos, status):
        result = classify(videos, status)
        result[1]["contentId"] = result[0]["contentId"]
        return result

    with pytest.raises(StagingPreparationError, match="IDs changed"):
        prepare(collection, classify_fn=duplicate_ids)


def test_rejects_wrong_classification_status():
    collection = make_collection()

    def wrong_status(videos, status):
        result = classify(videos, status)
        result[0]["status"] = "予選"
        return result

    with pytest.raises(StagingPreparationError, match="status"):
        prepare(collection, classify_fn=wrong_status)


@pytest.mark.parametrize("invalid_value", [None, 0, "false"])
def test_rejects_invalid_exclusion_classification(invalid_value):
    collection = make_collection()

    def invalid_classification(videos, status):
        result = classify(videos, status)
        result[0]["excluded"] = invalid_value
        return result

    with pytest.raises(StagingPreparationError, match="exclusion"):
        prepare(collection, classify_fn=invalid_classification)


def test_rejects_inconsistent_verified_collection():
    collection = make_collection()
    collection.expected_total = 3

    with pytest.raises(StagingPreparationError, match="count"):
        prepare(collection)
