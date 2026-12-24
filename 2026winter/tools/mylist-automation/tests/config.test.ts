import assert from "node:assert/strict";
import { test } from "node:test";
import { parseConfig } from "../src/config.js";

test("デフォルトの実行設定を取得する", () => {
  assert.deepEqual(parseConfig([]), {
    inputPath: "data/videos.example.json",
    namePrefix: "DEV12 Test",
    maxVideosPerMylist: 100,
  });
});

test("コマンドライン引数から実行設定を取得する", () => {
  const config = parseConfig([
    "--input",
    "data/custom.json",
    "--prefix",
    "Festival",
    "--limit",
    "50",
  ]);

  assert.deepEqual(config, {
    inputPath: "data/custom.json",
    namePrefix: "Festival",
    maxVideosPerMylist: 50,
  });
});

test("不正な動画数の上限を拒否する", () => {
  for (const limit of ["0", "-1", "1.5", "abc", "Infinity"]) {
    assert.throws(() => parseConfig(["--limit", limit]));
  }
});

test("空のマイリス名接頭辞を拒否する", () => {
  assert.throws(() => parseConfig(["--prefix", ""]));
});

test("空の入力ファイル名を拒否する", () => {
  assert.throws(() => parseConfig(["--input", ""]));
});

test("未定義のオプションを拒否する", () => {
  assert.throws(() => parseConfig(["--unknown"]));
});