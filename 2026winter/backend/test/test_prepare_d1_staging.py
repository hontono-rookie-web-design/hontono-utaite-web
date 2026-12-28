"""Tests for the read-only BE3 staging preparation command.
読み取り専用 BE3 ステージング準備コマンドのテスト。
"""

from unittest.mock import patch

from scripts.prepare_d1_staging import prepare_dry_run


def test_dry_run_prepares_summary_without_uploading():
    config = {
        "tag": {"rookie": "test-tag"},
        "status": {"rookie": "ルーキー"},
        "spreadsheets": {
            "excluded_list": {
                "name": "test-spreadsheet",
                "sheet": "excluded",
            }
        },
    }

    class FakePlan:
        run_id = "abcdef12-1234-4123-8123-123456789abc"
        status = "ルーキー"
        source = "niconico"
        collected_at = "2026-12-29T00:00:00.000Z"
        expected_video_count = 3
        expected_chunk_count = 2
        video_ids_sha256 = "a" * 64

        class FakeCollection:
            class Chunk:
                def __init__(self, videos):
                    self.videos = videos

            chunks = [
                Chunk([{"contentId": "sm1"}, {"contentId": "sm2"}]),
                Chunk([{"contentId": "sm3"}]),
            ]

        collection = FakeCollection()

    exclusion_sheet = object()

    with (
        patch(
            "scripts.prepare_d1_staging.utils.load_config",
            return_value=config,
        ),
        patch(
            "scripts.prepare_d1_staging.connect_sheet",
            return_value=exclusion_sheet,
        ) as connect,
        patch(
            "scripts.prepare_d1_staging.build_verified_staging_source_plan",
            return_value=FakePlan(),
        ) as prepare,
    ):
        result = prepare_dry_run(limit=50)

    connect.assert_called_once_with(
        "test-spreadsheet",
        "excluded",
    )

    prepare.assert_called_once()

    kwargs = prepare.call_args.kwargs

    assert kwargs["tag"] == "test-tag"
    assert kwargs["status"] == "ルーキー"
    assert kwargs["limit"] == 50
    assert kwargs["exclusion_list_sheet"] is exclusion_sheet

    assert result["mode"] == "dry-run"
    assert result["expectedVideoCount"] == 3
    assert result["expectedChunkCount"] == 2
    assert result["chunkVideoCounts"] == [2, 1]
    assert result["videoIdsSha256"] == "a" * 64
    assert result["uploaded"] is False
    assert result["committed"] is False

    # The summary must not expose any raw video records.
    # 概要に動画の生データを含めてはならない。
    assert "videos" not in result
    assert "chunks" not in result
