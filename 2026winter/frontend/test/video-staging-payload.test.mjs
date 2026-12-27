import assert from "node:assert/strict";
import test from "node:test";

import { buildValidatedStagingPayloads } from "../src/lib/d1/video-staging-payload.ts";

const STATUS = "ルーキー";

function createVideo(index, overrides = {}) {
  return {
    contentId: `sm${10000000 + index}`,
    title: `Video ${index}`,
    userId: 12345,
    userName: "Test Singer",
    startTime: "2026-12-01T12:00:00Z",
    description: "Test description",
    lengthSeconds: 180,
    viewCounter: 100,
    likeCounter: 10,
    commentCounter: 5,
    mylistCounter: 2,
    thumbnailUrl: null,
    status: STATUS,
    excluded: false,
    ...overrides,
  };
}

test("converts and validates a staged collection", () => {
  const result = buildValidatedStagingPayloads([createVideo(1), createVideo(2)], STATUS);

  assert.equal(result.status, STATUS);
  assert.equal(result.videoCount, 2);
  assert.equal(result.batches.length, 1);
  assert.equal(result.batches[0].videos.length, 2);

  assert.deepEqual(
    result.batches[0].videos.map((video) => video.video_id),
    ["sm10000001", "sm10000002"],
  );
});

test("validates collections exceeding 1000 videos", () => {
  const videos = Array.from({ length: 2300 }, (_, index) => createVideo(index));

  const result = buildValidatedStagingPayloads(videos, STATUS);

  assert.equal(result.videoCount, 2300);

  assert.deepEqual(
    result.batches.map((batch) => batch.videos.length),
    [1000, 1000, 300],
  );
});

test("detects duplicate IDs across validation batches", () => {
  const videos = Array.from({ length: 1001 }, (_, index) => createVideo(index));

  videos[1000] = createVideo(0);

  assert.throws(
    () => buildValidatedStagingPayloads(videos, STATUS),
    /Duplicate staged video ID across validation batches/,
  );
});

test("rejects missing exclusion classifications", () => {
  const video = createVideo(1);
  delete video.excluded;

  assert.throws(() => buildValidatedStagingPayloads([video], STATUS), /exclusion classification/);
});

test("rejects mismatched collection statuses", () => {
  assert.throws(
    () => buildValidatedStagingPayloads([createVideo(1, { status: "その他" })], STATUS),
    /status does not match/,
  );
});

test("rejects an empty collection", () => {
  assert.throws(
    () => buildValidatedStagingPayloads([], STATUS),
    /Staged video collection is empty/,
  );
});

test("accepts missing optional enrichment metadata", () => {
  const result = buildValidatedStagingPayloads(
    [
      createVideo(1, {
        userId: null,
        userName: null,
        thumbnailUrl: null,
      }),
    ],
    STATUS,
  );

  assert.equal(result.videoCount, 1);

  const video = result.batches[0].videos[0];

  assert.equal("user_id" in video, false);
  assert.equal("user_name" in video, false);
  assert.equal("thumbnail_url" in video, false);
});
