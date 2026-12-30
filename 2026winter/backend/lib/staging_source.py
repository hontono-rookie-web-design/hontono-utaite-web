"""BE3: Connect verified collection to existing enrichment and classification.
BE3: 検証済み収集処理を既存の情報補完・分類処理に接続する。

This module prepares an upload plan without writing to D1 or Google Sheets.
このモジュールは D1 や Google Sheets に書き込まずにアップロード計画を準備する。
"""

from lib import niconico
from lib.staging_plan import StagingUploadPlan
from lib.staging_preparation import prepare_staging_upload_plan
from lib.verified_niconico import fetch_verified_videos
from scripts.fetch_videos import classify_videos


def build_verified_staging_source_plan(
    *,
    tag: str,
    exclusion_list_sheet,
    status: str,
    run_id: str,
    collected_at: str,
    limit: int = 100,
) -> StagingUploadPlan:
    """Prepare a complete staging plan using existing backend processing.
    既存のバックエンド処理を使って完全なステージング計画を準備する。
    """

    # Collect and verify all source pages before any enrichment.
    # 情報補完を開始する前にすべての取得ページを収集・検証する。
    collection = fetch_verified_videos(tag, limit=limit)

    # Reuse existing classification without updating the video_list sheet.
    # video_list シートを更新せずに既存の分類処理を再利用する。
    def classify(videos: list[dict], collection_status: str) -> list[dict]:
        return classify_videos(
            videos,
            exclusion_list_sheet,
            collection_status,
        )

    # Preserve the verified source IDs through enrichment and classification.
    # 情報補完と分類を通して検証済みの動画 ID を保持する。
    return prepare_staging_upload_plan(
        collection,
        enrich=niconico.attach_username_and_thumbnail,
        classify=classify,
        run_id=run_id,
        status=status,
        collected_at=collected_at,
    )
