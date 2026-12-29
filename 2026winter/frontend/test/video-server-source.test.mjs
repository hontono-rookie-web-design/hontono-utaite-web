/**
 * BE3: Verify the safe video source configuration.
 * BE3: 動画取得元の安全な設定を検証する。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { resolveVideoDataSource } from "../src/lib/video-source-config.ts";

test("defaults to Google Sheets", () => {
  assert.equal(resolveVideoDataSource(undefined), "sheets");
  assert.equal(resolveVideoDataSource(""), "sheets");
  assert.equal(resolveVideoDataSource("sheets"), "sheets");
});

test("allows explicit D1 selection", () => {
  assert.equal(resolveVideoDataSource("d1"), "d1");
});

test("rejects unsupported settings", () => {
  assert.throws(() => resolveVideoDataSource("automatic"), /Unsupported VIDEO_DATA_SOURCE/);
});
