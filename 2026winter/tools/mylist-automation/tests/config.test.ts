import assert from "node:assert/strict";
import { test } from "node:test";
import { parseConfig } from "../src/config.js";

test("デフォルトの実行設定を取得する", () => {
  assert.deepEqual(parseConfig([]), {
    inputPath: "data/videos.example.json",
    namePrefix: "DEV12 Test",
    maxVideosPerMylist: 100,
    mock: false,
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
    mock: false,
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

test("モック実行モードを有効にする", () => {
  const config = parseConfig(["--mock"]);

  assert.equal(config.mock, true);
});

test("モック実行と他のオプションを併用できる", () => {
  const config = parseConfig([
    "--mock",
    "--prefix",
    "Festival",
    "--limit",
    "2",
  ]);

  assert.equal(config.mock, true);
  assert.equal(config.namePrefix, "Festival");
  assert.equal(config.maxVideosPerMylist, 2);
});