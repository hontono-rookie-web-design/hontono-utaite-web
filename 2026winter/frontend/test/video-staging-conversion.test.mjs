import assert from "node:assert/strict";
import test from "node:test";

import {
  StagingConversionError,
  convertStagedNiconicoVideo,
  convertStagedNiconicoVideos,
} from "../src/lib/d1/video-staging-conversion.ts";

const STATUS = "ルーキー";

function createVideo(overrides = {}) {
  return {
    contentId: "sm12345678",
    title: "Test Video",
    userId: 12345,
    userName: "Test Singer",
    startTime: "2026-12-01T12:00:00Z",
    description: "Test description",
    lengthSeconds: 180,
    viewCounter: 1000,
    likeCounter: 50,
    commentCounter: 20,
    mylistCounter: 10,
    thumbnailUrl: "https://example.com/thumb.jpg",
    status: STATUS,
    excluded: false,
    ...overrides,
  };
}

test("converts a complete Niconico record", () => {
  const result = convertStagedNiconicoVideo(createVideo(), STATUS);

  assert.deepEqual(result, {
    video_id: "sm12345678",
    title: "Test Video",
    user_id: "12345",
    user_name: "Test Singer",
    posted_at: "2026-12-01T12:00:00Z",
    description: "Test description",
    duration_time: 180,
    view_count: 1000,
    like_count: 50,
    comment_count: 20,
    mylist_count: 10,
    video_url: "https://www.nicovideo.jp/watch/sm12345678",
    thumbnail_url: "https://example.com/thumb.jpg",
    status: STATUS,
    excluded: false,
  });
});

test("preserves excluded classification", () => {
  const result = convertStagedNiconicoVideo(createVideo({ excluded: true }), STATUS);

  assert.equal(result.excluded, true);
});

test("allows missing optional enrichment", () => {
  const result = convertStagedNiconicoVideo(
    createVideo({
      userName: null,
      thumbnailUrl: null,
      likeCounter: undefined,
    }),
    STATUS,
  );

  assert.equal(result.user_name, null);
  assert.equal(result.thumbnail_url, null);
  assert.equal(result.like_count, 0);
});

test("rejects missing exclusion classification", () => {
  const video = createVideo();
  delete video.excluded;

  assert.throws(() => convertStagedNiconicoVideo(video, STATUS), /exclusion classification/);
});

test("rejects mismatched collection status", () => {
  assert.throws(
    () => convertStagedNiconicoVideo(createVideo({ status: "その他" }), STATUS),
    /status does not match/,
  );
});

test("rejects invalid video IDs", () => {
  assert.throws(
    () => convertStagedNiconicoVideo(createVideo({ contentId: "invalid" }), STATUS),
    /video ID format/,
  );
});

test("rejects invalid numeric metadata", () => {
  for (const count of [-1, 1.5, "100"]) {
    assert.throws(
      () => convertStagedNiconicoVideo(createVideo({ viewCounter: count }), STATUS),
      /view count/,
    );
  }
});

test("rejects invalid posting timestamps", () => {
  assert.throws(
    () => convertStagedNiconicoVideo(createVideo({ startTime: "invalid" }), STATUS),
    /posting timestamp/,
  );
});

test("converts a collection without losing records", () => {
  const result = convertStagedNiconicoVideos(
    [createVideo(), createVideo({ contentId: "sm87654321" })],
    STATUS,
  );

  assert.equal(result.length, 2);
  assert.deepEqual(
    result.map((video) => video.video_id),
    ["sm12345678", "sm87654321"],
  );
});

test("rejects duplicate video IDs", () => {
  assert.throws(
    () => convertStagedNiconicoVideos([createVideo(), createVideo()], STATUS),
    /Duplicate staged video ID/,
  );
});

test("rejects empty collections", () => {
  assert.throws(() => convertStagedNiconicoVideos([], STATUS), StagingConversionError);
});

test("does not introduce grouping or deletion fields", () => {
  const result = convertStagedNiconicoVideo(createVideo(), STATUS);

  assert.equal("deleted" in result, false);
  assert.equal("prelim_group_id" in result, false);
  assert.equal("final_group_id" in result, false);
  assert.equal("prelim_rank" in result, false);
  assert.equal("final_rank" in result, false);
});
