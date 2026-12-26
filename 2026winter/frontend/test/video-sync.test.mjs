import assert from "node:assert/strict";
import test from "node:test";

import { validateVideoSyncPayload } from "../src/lib/d1/video-sync.ts";

const validVideo = {
  video_id: "sm001",
  title: "Test Video",
  status: "ルーキー",
};

test("accepts a valid synchronization payload", () => {
  const result = validateVideoSyncPayload({
    status: "ルーキー",
    videos: [validVideo],
  });

  assert.equal(result.status, "ルーキー");
  assert.deepEqual(result.videos, [validVideo]);
});

test("rejects invalid payloads", () => {
  assert.throws(() => validateVideoSyncPayload(null), /Invalid sync payload/);
});

test("rejects unsupported categories", () => {
  assert.throws(
    () =>
      validateVideoSyncPayload({
        status: "その他",
        videos: [validVideo],
      }),
    /Unsupported sync status/,
  );
});

test("rejects empty video lists", () => {
  assert.throws(
    () =>
      validateVideoSyncPayload({
        status: "ルーキー",
        videos: [],
      }),
    /Invalid video count/,
  );
});

test("rejects duplicate video IDs", () => {
  assert.throws(
    () =>
      validateVideoSyncPayload({
        status: "ルーキー",
        videos: [validVideo, { ...validVideo }],
      }),
    /Duplicate video_id/,
  );
});

test("rejects missing video titles", () => {
  assert.throws(
    () =>
      validateVideoSyncPayload({
        status: "ルーキー",
        videos: [{ ...validVideo, title: "" }],
      }),
    /Invalid video title/,
  );
});

test("rejects mismatched participation status", () => {
  assert.throws(
    () =>
      validateVideoSyncPayload({
        status: "ルーキー",
        videos: [{ ...validVideo, status: "その他" }],
      }),
    /Video status does not match sync scope/,
  );
});

test("trims video IDs", () => {
  const result = validateVideoSyncPayload({
    status: "ルーキー",
    videos: [{ ...validVideo, video_id: " sm001 " }],
  });

  assert.equal(result.videos[0].video_id, "sm001");
});

test("preserves valid video metadata", () => {
  const result = validateVideoSyncPayload({
    status: "ルーキー",
    videos: [
      {
        ...validVideo,
        view_count: 1000,
        duration_time: 180,
        excluded: false,
        user_name: "Test User",
      },
    ],
  });

  assert.equal(result.videos[0].view_count, 1000);
  assert.equal(result.videos[0].duration_time, 180);
  assert.equal(result.videos[0].excluded, false);
  assert.equal(result.videos[0].user_name, "Test User");
});

test("rejects invalid video counts", () => {
  assert.throws(
    () =>
      validateVideoSyncPayload({
        status: "ルーキー",
        videos: [{ ...validVideo, view_count: -1 }],
      }),
    /Invalid view_count/,
  );
});

test("does not accept grouping assignments from metadata", () => {
  const result = validateVideoSyncPayload({
    status: "ルーキー",
    videos: [
      {
        ...validVideo,
        prelim_group_id: 999,
        final_rank: 1,
      },
    ],
  });

  assert.equal("prelim_group_id" in result.videos[0], false);
  assert.equal("final_rank" in result.videos[0], false);
});
