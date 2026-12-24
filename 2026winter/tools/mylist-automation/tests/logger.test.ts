import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdtemp,
  readFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  saveExecutionReport,
  type ExecutionReport,
} from "../src/logger.js";

test("実行結果をJSONファイルに保存する", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "dev12-"),
  );

  const report: ExecutionReport = {
    mode: "mock",
    startedAt: "2026-12-25T00:00:00.000Z",
    finishedAt: "2026-12-25T00:00:01.000Z",
    createdMylistCount: 1,
    registeredVideoCount: 2,
    mylists: [
      {
        mylistId: "mock-1",
        name: "DEV12 Test",
        isPublic: false,
        registeredVideoIds: ["sm100", "sm200"],
      },
    ],
  };

  try {
    const filePath = await saveExecutionReport(
      report,
      directory,
    );

    const content = await readFile(filePath, "utf-8");

    assert.deepEqual(JSON.parse(content), report);
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});