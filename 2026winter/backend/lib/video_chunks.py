"""BE3: Split a verified collection into safe transport chunks.
BE3: 検証済みの収集データを安全に転送できるチャンクに分割する。

This module performs no HTTP requests and no database writes.
HTTP リクエストもデータベースへの書き込みも行わない。

Chunks are transport units, NOT independent sync runs.
チャンクは転送単位であり、独立した同期実行ではない。
They must be staged and verified as one collection before any future synchronization is committed.
今後同期をコミットする前に、全チャンクを一つの収集データとしてステージングし、検証すること。
"""

import hashlib
import json
from dataclasses import dataclass

from lib.verified_niconico import VerifiedCollection

MAX_VIDEOS_PER_CHUNK = 1000

# Leave room for the eventual HTTP request envelope.
# 後で HTTP リクエストのエンベロープを追加する余地を残す。
# The existing Worker body limit is 1 MiB.
# 現在の Worker の本文サイズ上限は 1 MiB。
MAX_CHUNK_JSON_BYTES = 900 * 1024

EMPTY_WRAPPER_BYTES = len(b'{"videos":[]}')


class VideoChunkError(ValueError):
    """A verified collection cannot be safely chunked.
    検証済みの収集データを安全にチャンク分割できない。
    """


@dataclass(frozen=True)
class VideoChunk:
    index: int
    videos: tuple[dict, ...]
    json_bytes: int


@dataclass(frozen=True)
class VideoChunkManifest:
    total_videos: int
    chunk_count: int
    video_ids_sha256: str


@dataclass(frozen=True)
class ChunkedVideoCollection:
    manifest: VideoChunkManifest
    chunks: tuple[VideoChunk, ...]


def _encoded_video_size(video: dict) -> int:
    try:
        encoded = json.dumps(
            video,
            ensure_ascii=False,
            separators=(",", ":"),
            allow_nan=False,
        )
    except (TypeError, ValueError) as exc:
        raise VideoChunkError("Video contains invalid JSON data") from exc

    return len(encoded.encode("utf-8"))


def build_video_chunks(
    collection: VerifiedCollection,
) -> ChunkedVideoCollection:
    """Build size-limited chunks from a verified collection.
    検証済みの収集データからサイズ制限内のチャンクを作成する。
    """

    if not isinstance(collection, VerifiedCollection):
        raise VideoChunkError("A VerifiedCollection is required")

    videos = collection.videos

    if (
        not isinstance(videos, list)
        or not videos
        or type(collection.expected_total) is not int
        or collection.expected_total != len(videos)
    ):
        raise VideoChunkError("Collection count mismatch or empty collection")

    seen_ids = set()
    chunks = []
    current = []
    current_bytes = EMPTY_WRAPPER_BYTES

    for video in videos:
        if not isinstance(video, dict):
            raise VideoChunkError("Invalid video record")

        video_id = video.get("contentId")

        if not isinstance(video_id, str) or not video_id or video_id in seen_ids:
            raise VideoChunkError("Missing or duplicate video ID")

        seen_ids.add(video_id)

        video_bytes = _encoded_video_size(video)

        if video_bytes + EMPTY_WRAPPER_BYTES > MAX_CHUNK_JSON_BYTES:
            raise VideoChunkError(f"Video {video_id} exceeds the chunk size limit")

        # Add one byte for the comma between array elements.
        # 配列要素間のカンマ分として 1 バイト加算する。
        additional_bytes = video_bytes + (1 if current else 0)

        if current and (
            len(current) >= MAX_VIDEOS_PER_CHUNK
            or current_bytes + additional_bytes > MAX_CHUNK_JSON_BYTES
        ):
            chunks.append(
                VideoChunk(
                    index=len(chunks),
                    videos=tuple(current),
                    json_bytes=current_bytes,
                )
            )
            current = []
            current_bytes = EMPTY_WRAPPER_BYTES
            additional_bytes = video_bytes

        current.append(video)
        current_bytes += additional_bytes

    if current:
        chunks.append(
            VideoChunk(
                index=len(chunks),
                videos=tuple(current),
                json_bytes=current_bytes,
            )
        )

    # Canonical ID list provides a stable collection fingerprint.
    # 正規化した ID リストから安定した収集データのフィンガープリントを得る。
    canonical_ids = json.dumps(
        sorted(seen_ids),
        ensure_ascii=False,
        separators=(",", ":"),
    )

    digest = hashlib.sha256(canonical_ids.encode("utf-8")).hexdigest()

    return ChunkedVideoCollection(
        manifest=VideoChunkManifest(
            total_videos=len(videos),
            chunk_count=len(chunks),
            video_ids_sha256=digest,
        ),
        chunks=tuple(chunks),
    )
