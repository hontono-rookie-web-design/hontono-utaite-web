"""Prepare an upload plan for a verified Niconico collection.
検証済みニコニコ収集データのアップロード計画を準備する。

No HTTP requests or database writes are performed.
HTTP リクエストやデータベースへの書き込みは行わない。
"""

from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID

from lib.verified_niconico import VerifiedCollection
from lib.video_chunks import ChunkedVideoCollection, build_video_chunks


@dataclass(frozen=True)
class StagingUploadPlan:
    run_id: str
    status: str
    source: str
    collected_at: str
    collection: ChunkedVideoCollection

    @property
    def expected_video_count(self) -> int:
        return self.collection.manifest.total_videos

    @property
    def expected_chunk_count(self) -> int:
        return self.collection.manifest.chunk_count

    @property
    def video_ids_sha256(self) -> str:
        return self.collection.manifest.video_ids_sha256


def build_staging_upload_plan(
    collection: VerifiedCollection,
    *,
    run_id: str,
    status: str,
    collected_at: str,
) -> StagingUploadPlan:
    """Validate collection metadata and prepare an immutable upload plan.
    収集データのメタデータを検証し、変更不可のアップロード計画を準備する。
    """

    if not isinstance(run_id, str):
        raise ValueError("Invalid staging run ID")

    try:
        parsed_run_id = UUID(run_id)
    except (ValueError, AttributeError) as exc:
        raise ValueError("Invalid staging run ID") from exc

    if (
        parsed_run_id.version not in range(1, 9)
        or parsed_run_id.variant != "specified in RFC 4122"
    ):
        raise ValueError("Invalid staging run ID")

    if not isinstance(status, str) or not status.strip():
        raise ValueError("Invalid staging status")

    if not isinstance(collected_at, str):
        raise ValueError("Invalid collection timestamp")

    try:
        collected_time = datetime.fromisoformat(collected_at.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("Invalid collection timestamp") from exc

    if (
        collected_time.tzinfo is None
        or collected_time.utcoffset() != timezone.utc.utcoffset(None)
        or collected_time.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        != collected_at
    ):
        raise ValueError("Invalid collection timestamp")

    chunked = build_video_chunks(collection)

    return StagingUploadPlan(
        run_id=str(parsed_run_id),
        status=status,
        source="niconico",
        collected_at=collected_at,
        collection=chunked,
    )
