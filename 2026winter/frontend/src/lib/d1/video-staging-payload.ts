/**
 * BE3: Convert and validate staged Niconico records.
 *
 * Reuses the existing synchronization payload validator.
 *
 * Validation batches are NOT independent sync runs.
 *
 * Does not read or modify D1.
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
 *
 * Nullable optional metadata is omitted rather than
 * passed as null to the existing payload validator.
 *
 * The collection remains one logical synchronization,
 * even when validation requires multiple batches.
 *
 * The caller must separately verify that these records
 * match the verified staging collection.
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

      // The existing sync validator expects optional
      // metadata fields to be absent rather than null.
      //
      // Keep the conversion utility's nullable output
      // unchanged; normalize only at this boundary.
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
