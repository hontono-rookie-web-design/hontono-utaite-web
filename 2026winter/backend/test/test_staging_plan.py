"""Test backend staging upload plan preparation.
バックエンドのステージングアップロード計画をテストする。
"""

import pytest

from lib.staging_plan import build_staging_upload_plan
from lib.verified_niconico import VerifiedCollection

RUN_ID = "12345678-1234-4123-8123-123456789abc"
COLLECTED_AT = "2026-12-29T00:00:00.000Z"


def make_collection(count=2):
    return VerifiedCollection(
        videos=[
            {
                "contentId": f"sm{10000000 + i}",
                "title": f"Video {i}",
            }
            for i in range(count)
        ],
        expected_total=count,
        page_count=1,
    )


def test_builds_valid_staging_plan():
    plan = build_staging_upload_plan(
        make_collection(),
        run_id=RUN_ID,
        status="ルーキー",
        collected_at=COLLECTED_AT,
    )

    assert plan.run_id == RUN_ID
    assert plan.status == "ルーキー"
    assert plan.source == "niconico"
    assert plan.expected_video_count == 2
    assert plan.expected_chunk_count == 1
    assert len(plan.video_ids_sha256) == 64


def test_reuses_run_id_for_retries():
    first = build_staging_upload_plan(
        make_collection(),
        run_id=RUN_ID,
        status="ルーキー",
        collected_at=COLLECTED_AT,
    )
    second = build_staging_upload_plan(
        make_collection(),
        run_id=RUN_ID,
        status="ルーキー",
        collected_at=COLLECTED_AT,
    )

    assert first.run_id == second.run_id
    assert first.video_ids_sha256 == second.video_ids_sha256


def test_rejects_invalid_run_id():
    with pytest.raises(ValueError, match="run ID"):
        build_staging_upload_plan(
            make_collection(),
            run_id="invalid",
            status="ルーキー",
            collected_at=COLLECTED_AT,
        )


def test_rejects_invalid_timestamp():
    with pytest.raises(ValueError, match="timestamp"):
        build_staging_upload_plan(
            make_collection(),
            run_id=RUN_ID,
            status="ルーキー",
            collected_at="yesterday",
        )


def test_rejects_empty_collection():
    with pytest.raises(ValueError):
        build_staging_upload_plan(
            make_collection(0),
            run_id=RUN_ID,
            status="ルーキー",
            collected_at=COLLECTED_AT,
        )


def test_rejects_duplicate_ids():
    collection = make_collection()
    collection.videos[1]["contentId"] = collection.videos[0]["contentId"]

    with pytest.raises(ValueError):
        build_staging_upload_plan(
            collection,
            run_id=RUN_ID,
            status="ルーキー",
            collected_at=COLLECTED_AT,
        )
