"""Generate a deterministic Python-to-D1 staging contract fixture.
Python から D1 へのステージング契約を検証するための再現可能なデータを生成する。
"""

import json
from pathlib import Path

from lib.staging_plan import build_staging_upload_plan
from lib.verified_niconico import VerifiedCollection

RUN_ID = "789abcde-1234-4123-8123-123456789abc"
COLLECTED_AT = "2026-12-29T00:00:00.000Z"

OUTPUT = Path(__file__).resolve().parent / "fixtures" / "staging_contract.json"


def generate_fixture() -> dict:
    """Produce a manifest and chunks using production backend functions.
    本番用バックエンド関数を使ってマニフェストとチャンクを生成する。
    """
    videos = [
        {"contentId": "sm100001", "title": "Japanese title 日本語"},
        {"contentId": "sm100002", "title": "Emoji title 🎵"},
        {"contentId": "sm100003", "title": "Third video"},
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
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps(
            generate_fixture(),
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"Generated {OUTPUT}")
