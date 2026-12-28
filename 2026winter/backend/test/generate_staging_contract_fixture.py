"""Generate a deterministic Python-to-D1 staging contract fixture.
Python から D1 へのステージング契約を検証するための再現可能なデータを生成する。

Output JSON directly to stdout without creating files.
ファイルを作成せず、JSON を標準出力へ直接出力する。
"""

import json
import sys

from lib.staging_plan import build_staging_upload_plan
from lib.verified_niconico import VerifiedCollection

RUN_ID = "789abcde-1234-4123-8123-123456789abc"
COLLECTED_AT = "2026-12-29T00:00:00.000Z"


def generate_fixture() -> dict:
    """Produce a manifest and chunks using production backend functions.
    本番用バックエンド関数を使ってマニフェストとチャンクを生成する。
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

    collection = VerifiedCollection(
        videos=videos,
        expected_total=len(videos),
        page_count=1,
    )

    plan = build_staging_upload_plan(
        collection,
        run_id=RUN_ID,
        status="ルーキー",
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


if __name__ == "__main__":
    # Configure UTF-8 output for Windows and other environments.
    # Windows などの環境でも UTF-8 で出力できるようにする。
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    # Emit one JSON object for the Node.js integration test.
    # Node.js の統合テスト用に JSON オブジェクトを一つ出力する。
    print(
        json.dumps(
            generate_fixture(),
            ensure_ascii=False,
            separators=(",", ":"),
        )
    )
