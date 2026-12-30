/**
 * BE3: Convert and validate staged Niconico records.
 * BE3: ステージング済みのニコニコのレコードを変換・検証する。
 *
 * Reuses the existing synchronization payload validator.
 * 既存の同期ペイロード検証処理を再利用する。
 *
 * Validation batches are NOT independent sync runs.
 * 検証バッチは独立した同期実行ではない。
 *
 * Does not read or modify D1.
 * D1 の読み取りや変更は行わない。
 */

import { convertStagedNiconicoVideo } from "./video-staging-conversion.ts";

import { validateVideoSyncPayload } from "./video-sync.ts";

export type ValidatedStagingPayload = ReturnType<typeof validateVideoSyncPayload>;

const VALIDATION_BATCH_SIZE = 1000;

export interface ValidatedStagingCollection {
  status: string;
  videoCount: number;
  batches: ValidatedStagingPayload[];
}

/**
 * Convert and validate all staged video records.
 * ステージング済みの全動画レコードを変換・検証する。
 *
 * Nullable optional metadata is omitted rather than passed as null to the existing payload validator.
 * 任意のメタデータが null の場合は既存のペイロード検証処理に渡さず省略する。
 *
 * The collection remains one logical synchronization, even when validation requires multiple batches.
 * 検証が複数バッチに分かれても収集データ全体を論理的に一つの同期として扱う。
 *
 * The caller must separately verify that these records match the verified staging collection.
 * 呼び出し元はこれらのレコードが検証済みのステージングデータと一致することを別途確認すること。
 */
export function buildValidatedStagingPayloads(
  inputs: unknown[],
  status: string,
): ValidatedStagingCollection {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new Error("Staged video collection is empty");
  }

  if (typeof status !== "string" || !status) {
    throw new Error("Invalid staging collection status");
  }

  const seenIds = new Set<string>();
  const batches: ValidatedStagingPayload[] = [];

  for (let offset = 0; offset < inputs.length; offset += VALIDATION_BATCH_SIZE) {
    const slice = inputs.slice(offset, offset + VALIDATION_BATCH_SIZE);

    const converted = slice.map((input) => {
      const video = convertStagedNiconicoVideo(input, status);

      // The existing sync validator expects optional metadata fields to be absent rather than null.
      // 既存の同期検証処理では任意のメタデータ項目が null の場合は省略する必要がある。
      //
      // Keep the conversion utility's nullable output unchanged; normalize only at this boundary.
      // 変換処理の NULL 許容の出力は維持し、この境界でのみ正規化する。
      const normalized = { ...video };

      for (const key of ["user_id", "user_name", "thumbnail_url"] as const) {
        if (normalized[key] === null) {
          delete (normalized as Partial<typeof normalized>)[key];
        }
      }

      return normalized;
    });

    for (const video of converted) {
      if (seenIds.has(video.video_id)) {
        throw new Error("Duplicate staged video ID across validation batches");
      }

      seenIds.add(video.video_id);
    }

    const validated = validateVideoSyncPayload({
      status,
      videos: converted,
    });

    batches.push(validated);
  }

  return {
    status,
    videoCount: seenIds.size,
    batches,
  };
}
