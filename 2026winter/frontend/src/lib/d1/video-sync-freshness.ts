/**
 * BE3: Validate the freshness of a video sync request.
 *
 * This module does not perform replay detection,
 * authenticate callers, or modify D1.
 */

import type { VideoSyncRequest } from "./video-sync-contract.ts";

export const MAX_SYNC_REQUEST_AGE_MS = 15 * 60 * 1000;
export const MAX_SYNC_FUTURE_SKEW_MS = 2 * 60 * 1000;

export function validateVideoSyncFreshness(
  request: VideoSyncRequest,
  now: number = Date.now(),
): void {
  if (!Number.isSafeInteger(now) || now < 0) {
    throw new Error("Invalid current timestamp");
  }

  const collectedAt = Date.parse(request.collectedAt);

  if (!Number.isFinite(collectedAt)) {
    throw new Error("Invalid collection timestamp");
  }

  const age = now - collectedAt;

  if (age > MAX_SYNC_REQUEST_AGE_MS) {
    throw new Error("Synchronization request expired");
  }

  if (age < -MAX_SYNC_FUTURE_SKEW_MS) {
    throw new Error("Synchronization request timestamp is in the future");
  }
}
