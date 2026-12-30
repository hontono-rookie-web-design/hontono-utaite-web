"""Generate deterministic Python-to-D1 staging contract test data.
Python から D1 へのステージング契約を検証するための再現可能なデータを生成する。

Output JSON directly to stdout without creating files.
ファイルを作成せず、JSON を標準出力へ直接出力する。
"""

import json
import sys

from lib.staging_plan import build_staging_upload_plan
from lib.verified_niconico import VerifiedCollection

RUN_ID = "789abcde-1234-4123-8123-123456789abc"
FINAL_SYNC_RUN_ID = "abcdef12-1234-4123-8123-123456789abc"
COLLECTED_AT = "2026-12-29T00:00:00.000Z"
STATUS = "ルーキー"


def build_fixture(videos: list[dict], run_id: str) -> dict:
    """Build the transport contract through production backend functions.
    本番用バックエンド関数を使用して転送用データを構築する。
    """
    collection = VerifiedCollection(
        videos=videos,
        expected_total=len(videos),
        page_count=1,
    )

    plan = build_staging_upload_plan(
        collection,
        run_id=run_id,
        status=STATUS,
        collected_at=COLLECTED_AT,
    )

    return {
        "registration": {
            "runId": plan.run_id,
            "status": plan.status,
            "source": plan.source,
            "collectedAt": plan.collected_at,
            "expectedVideoCount": plan.expected_video_count,
            "expectedChunkCount": plan.expected_chunk_count,
            "videoIdsSha256": plan.video_ids_sha256,
        },
        "chunks": [
            {
                "runId": plan.run_id,
                "chunkIndex": chunk.index,
                "videos": list(chunk.videos),
            }
            for chunk in plan.collection.chunks
        ],
    }


def generate_fixture() -> dict:
    """Generate the existing Unicode compatibility test collection.
    既存の Unicode 互換性テスト用収集データを生成する。
    """
    videos = [
        {"contentId": "sm100001", "title": "Japanese title 日本語"},
        {"contentId": "sm100002", "title": "Emoji title 🎵"},
        {"contentId": "sm100003", "title": "Third video"},
        # Exercise different Unicode code-point and UTF-16 ordering.
        # Unicode コードポイント順と UTF-16 順の違いを検証する。
        {"contentId": "\ue000", "title": "Private-use test ID"},
        {"contentId": "🎵", "title": "Supplementary-plane test ID"},
    ]

    return build_fixture(videos, RUN_ID)


def generate_final_sync_fixture() -> dict:
    """Generate classified Niconico records for a local final sync test.
    ローカル最終同期テスト用に分類済みのニコニコ動画データを生成する。
    """
    videos = []

    for index in range(5):
        videos.append(
            {
                # Include a Niconico Shorts ID to verify cross-language final synchronization.
                # ニコニコショートの ID を含め、言語間の最終同期の互換性を検証する。
                "contentId": ("ss91000003" if index == 2 else f"sm{91000001 + index}"),
                "title": f"BE3 Integration Test 日本語 {index + 1}",
                "userId": 12345 + index,
                "userName": f"Test Singer {index + 1}",
                "description": "Python-generated test video 🎵",
                "startTime": "2026-12-01T12:00:00.000Z",
                "lengthSeconds": 180,
                "viewCounter": 1000 + index,
                "likeCounter": 20 + index,
                "commentCounter": 10 + index,
                "mylistCounter": 5 + index,
                "thumbnailUrl": "https://example.com/thumbnail.jpg",
                # Simulate trusted backend classification and enrichment.
                # 信頼できるバックエンドによる分類・情報補完を再現する。
                "status": STATUS,
                "excluded": False,
            }
        )

    return build_fixture(videos, FINAL_SYNC_RUN_ID)


if __name__ == "__main__":
    # Configure UTF-8 output for Windows and other environments.
    # Windows などの環境でも UTF-8 で出力できるようにする。
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    # Select an explicit test dataset without writing fixture files.
    # フィクスチャファイルを書き込まず、指定されたテストデータを選択する。
    if len(sys.argv) == 1:
        fixture = generate_fixture()
    elif sys.argv[1:] == ["--final-sync"]:
        fixture = generate_final_sync_fixture()
    else:
        raise SystemExit("Usage: generator.py [--final-sync]")

    print(
        json.dumps(
            fixture,
            ensure_ascii=False,
            separators=(",", ":"),
        )
    )
