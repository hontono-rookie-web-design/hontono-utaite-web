"""Test UTF-8 byte limits for BE3 staging chunks.
BE3 のステージングチャンクの UTF-8 バイト数制限をテストする。
"""

import json

import pytest

from lib.verified_niconico import VerifiedCollection
from lib.video_chunks import (
    EMPTY_WRAPPER_BYTES,
    MAX_CHUNK_JSON_BYTES,
    VideoChunkError,
    build_video_chunks,
)


def make_collection(videos):
    return VerifiedCollection(
        videos=videos,
        expected_total=len(videos),
        page_count=1,
    )


def encoded_video_size(video):
    return len(
        json.dumps(
            video,
            ensure_ascii=False,
            separators=(",", ":"),
            allow_nan=False,
        ).encode("utf-8")
    )


def test_accepts_multibyte_video_at_exact_byte_limit():
    """Accept a Japanese payload at the permitted byte boundary.
    許容されるバイト数の境界にある日本語データを受け付ける。
    """
    video = {"contentId": "sm900001", "description": ""}
    available_bytes = (
        MAX_CHUNK_JSON_BYTES - EMPTY_WRAPPER_BYTES - encoded_video_size(video)
    )

    # Each Japanese character occupies three UTF-8 bytes.
    # 日本語の各文字は UTF-8 で 3 バイトを使用する。
    assert available_bytes % 3 == 0
    video["description"] = "あ" * (available_bytes // 3)

    result = build_video_chunks(make_collection([video]))

    assert result.manifest.total_videos == 1
    assert result.manifest.chunk_count == 1
    assert result.chunks[0].json_bytes == MAX_CHUNK_JSON_BYTES


def test_rejects_video_exceeding_byte_limit():
    """Reject an oversized video before staging.
    ステージング前にサイズ超過の動画を拒否する。
    """
    video = {
        "contentId": "sm900002",
        "description": "あ" * (MAX_CHUNK_JSON_BYTES // 3),
    }

    with pytest.raises(VideoChunkError, match="size limit"):
        build_video_chunks(make_collection([video]))


def test_splits_large_multibyte_records_into_separate_chunks():
    """Split records before their combined payload exceeds the limit.
    合計サイズが上限を超える前にレコードを分割する。
    """
    videos = [
        {
            "contentId": f"sm90000{index}",
            "description": "🎵" * 150_000,
        }
        for index in range(2)
    ]

    result = build_video_chunks(make_collection(videos))

    assert result.manifest.chunk_count == 2
    assert [len(chunk.videos) for chunk in result.chunks] == [1, 1]

    for chunk in result.chunks:
        assert chunk.json_bytes <= MAX_CHUNK_JSON_BYTES
