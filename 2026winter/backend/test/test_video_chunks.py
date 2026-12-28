"""BE3: Tests for verified collection chunking.
BE3: 検証済み収集データのチャンク分割のテスト。
"""

import json

import pytest

from lib.verified_niconico import VerifiedCollection
from lib.video_chunks import (
    MAX_CHUNK_JSON_BYTES,
    MAX_VIDEOS_PER_CHUNK,
    VideoChunkError,
    build_video_chunks,
)


def video(index, description="Test"):
    return {
        "contentId": f"sm{index}",
        "title": f"Video {index}",
        "description": description,
    }


def collection(videos, expected_total=None):
    return VerifiedCollection(
        videos=videos,
        expected_total=(len(videos) if expected_total is None else expected_total),
        page_count=1,
    )


def test_single_chunk():
    result = build_video_chunks(collection([video(1), video(2)]))

    assert result.manifest.total_videos == 2
    assert result.manifest.chunk_count == 1
    assert len(result.chunks[0].videos) == 2


def test_splits_more_than_1000_videos():
    result = build_video_chunks(collection([video(i) for i in range(2300)]))

    assert [len(chunk.videos) for chunk in result.chunks] == [
        1000,
        1000,
        300,
    ]


def test_respects_byte_limit():
    result = build_video_chunks(
        collection([video(i, description="あ" * 150000) for i in range(5)])
    )

    assert len(result.chunks) > 1

    for chunk in result.chunks:
        encoded = json.dumps(
            {"videos": chunk.videos},
            ensure_ascii=False,
            separators=(",", ":"),
            allow_nan=False,
        ).encode("utf-8")

        assert len(encoded) == chunk.json_bytes
        assert chunk.json_bytes <= MAX_CHUNK_JSON_BYTES


def test_preserves_every_video():
    originals = [video(i) for i in range(1200)]

    result = build_video_chunks(collection(originals))

    collected_ids = [
        item["contentId"] for chunk in result.chunks for item in chunk.videos
    ]

    assert collected_ids == [item["contentId"] for item in originals]


def test_rejects_duplicate_ids():
    with pytest.raises(
        VideoChunkError,
        match="duplicate",
    ):
        build_video_chunks(collection([video(1), video(1)]))


def test_rejects_count_mismatch():
    with pytest.raises(
        VideoChunkError,
        match="count mismatch",
    ):
        build_video_chunks(collection([video(1)], expected_total=10))


def test_rejects_empty_collection():
    with pytest.raises(
        VideoChunkError,
        match="empty collection",
    ):
        build_video_chunks(collection([]))


def test_rejects_oversized_video():
    huge = video(1, description="x" * MAX_CHUNK_JSON_BYTES)

    with pytest.raises(
        VideoChunkError,
        match="exceeds the chunk size limit",
    ):
        build_video_chunks(collection([huge]))


def test_generates_stable_fingerprint():
    first = build_video_chunks(collection([video(1), video(2)]))
    second = build_video_chunks(collection([video(2), video(1)]))

    assert first.manifest.video_ids_sha256 == second.manifest.video_ids_sha256


def test_each_chunk_respects_video_limit():
    result = build_video_chunks(collection([video(i) for i in range(2500)]))

    assert all(0 < len(chunk.videos) <= MAX_VIDEOS_PER_CHUNK for chunk in result.chunks)
