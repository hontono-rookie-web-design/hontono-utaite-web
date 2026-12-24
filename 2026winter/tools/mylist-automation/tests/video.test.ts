import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isValidVideoId,
  loadVideos,
  removeDuplicateVideos,
} from "../src/videos.js";
/**
 * 動画IDの形式検証
 */
test("有効な動画IDを受け付ける", () => {
  assert.equal(isValidVideoId("sm12345678"), true);
  assert.equal(isValidVideoId("nm12345678"), true);
  assert.equal(isValidVideoId("so12345678"), true);
});

test("無効な動画IDを拒否する", () => {
  assert.equal(isValidVideoId(""), false);
  assert.equal(isValidVideoId("abc12345678"), false);
  assert.equal(isValidVideoId("sm"), false);
  assert.equal(isValidVideoId("smabcdef"), false);
  assert.equal(isValidVideoId("sm123abc"), false);
  assert.equal(isValidVideoId(" sm12345678"), false);
});

/**
 * JSONファイルの読み込み
 */
test("JSONファイルから動画情報を読み込む", async () => {
  const videos = await loadVideos("data/videos.example.json");

  assert.equal(videos.length, 4);

  assert.deepEqual(videos[0], {
    videoId: "sm12345678",
    group: "A",
  });
});

test("存在しないファイルの読み込みに失敗する", async () => {
  await assert.rejects(
    loadVideos("data/nonexistent.json"),
  );
});

test("同一グループ内の重複動画を除外する", () => {
  const videos = [
    { videoId: "sm12345678", group: "A" },
    { videoId: "sm12345678", group: "A" },
  ];

  assert.equal(removeDuplicateVideos(videos).length, 1);
});

test("異なるグループの同一動画は保持する", () => {
  const videos = [
    { videoId: "sm12345678", group: "A" },
    { videoId: "sm12345678", group: "B" },
  ];

  assert.equal(removeDuplicateVideos(videos).length, 2);
});