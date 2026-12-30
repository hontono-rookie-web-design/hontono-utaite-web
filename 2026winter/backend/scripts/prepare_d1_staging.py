"""BE3: Prepare a verified D1 staging plan without uploading.
BE3: アップロードせずに検証済みの D1 ステージング計画を準備する。

Read Niconico and the existing exclusion list only.
ニコニコと既存の除外リストの読み取りのみを行う。
Never write to Google Sheets or D1.
Google Sheets や D1 への書き込みは一切行わない。
"""

import argparse
import json
from datetime import datetime, timezone
from uuid import uuid4

from lib import utils
from lib.staging_source import build_verified_staging_source_plan
from scripts.fetch_videos import connect_sheet


def prepare_dry_run(*, limit: int = 100) -> dict:
    """Build a staging plan and return a metadata-only summary.
    ステージング計画を作成し、メタデータのみの概要を返す。
    """
    config = utils.load_config()

    tag = config["tag"]["rookie"]
    status = config["status"]["rookie"]
    exclusion_config = config["spreadsheets"]["excluded_list"]

    # Reuse the existing worksheet connection for read-only classification.
    # 読み取り専用の分類処理で既存のシート接続を再利用する。
    exclusion_sheet = connect_sheet(
        exclusion_config["name"],
        exclusion_config["sheet"],
    )

    run_id = str(uuid4())
    collected_at = (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )

    # Prepare only: this function performs no D1 uploads or commits.
    # 準備のみを行い、D1 のアップロードやコミットは実施しない。
    plan = build_verified_staging_source_plan(
        tag=tag,
        exclusion_list_sheet=exclusion_sheet,
        status=status,
        run_id=run_id,
        collected_at=collected_at,
        limit=limit,
    )

    return {
        "mode": "dry-run",
        "runId": plan.run_id,
        "status": plan.status,
        "source": plan.source,
        "collectedAt": plan.collected_at,
        "expectedVideoCount": plan.expected_video_count,
        "expectedChunkCount": plan.expected_chunk_count,
        "videoIdsSha256": plan.video_ids_sha256,
        "chunkVideoCounts": [len(chunk.videos) for chunk in plan.collection.chunks],
        "uploaded": False,
        "committed": False,
    }


def main() -> None:
    """Run a read-only BE3 staging preparation.
    読み取り専用の BE3 ステージング準備を実行する。
    """
    parser = argparse.ArgumentParser(
        description="Prepare BE3 D1 staging without uploading",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=100,
        help="Niconico Snapshot API page size (1-100)",
    )
    args = parser.parse_args()

    if not 1 <= args.limit <= 100:
        parser.error("--limit must be between 1 and 100")

    summary = prepare_dry_run(limit=args.limit)

    # Print metadata only; do not expose the full video collection.
    # 動画データ全体は出力せず、メタデータのみ表示する。
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
