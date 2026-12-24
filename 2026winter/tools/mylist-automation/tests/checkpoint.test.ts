import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";

import {
  saveCheckpoint,
  loadCheckpoint,
  isExecutionCheckpoint,
  type ExecutionCheckpoint,
} from "../src/checkpoint.js";

test("実行途中の進捗を保存する", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "dev12-checkpoint-"),
  );

  const checkpoint: ExecutionCheckpoint = {
    version: 1,
    mode: "mock",
    startedAt: "2026-12-25T00:00:00.000Z",
    updatedAt: "2026-12-25T00:00:00.000Z",
    status: "running",
    plans: [],
    mylists: [],
  };

  try {
    const filePath = await saveCheckpoint(
      checkpoint,
      directory,
    );

    const content = await readFile(filePath, "utf-8");

    assert.deepEqual(JSON.parse(content), checkpoint);
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("既存のチェックポイントを更新する", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "dev12-checkpoint-"),
  );

  const checkpoint: ExecutionCheckpoint = {
    version: 1,
    mode: "mock",
    startedAt: "2026-12-25T00:00:00.000Z",
    updatedAt: "2026-12-25T00:00:00.000Z",
    status: "running",
    plans: [],
    mylists: [],
  };

  try {
    const firstPath = await saveCheckpoint(
      checkpoint,
      directory,
    );

    checkpoint.status = "completed";
    checkpoint.updatedAt = "2026-12-25T00:00:01.000Z";

    const secondPath = await saveCheckpoint(
      checkpoint,
      directory,
    );

    assert.equal(firstPath, secondPath);

    const content = await readFile(secondPath, "utf-8");

    assert.deepEqual(JSON.parse(content), checkpoint);
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("保存されたチェックポイントを読み込む", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "dev12-checkpoint-"),
  );

  const checkpoint: ExecutionCheckpoint = {
    version: 1,
    mode: "mock",
    startedAt: "2026-12-25T00:00:00.000Z",
    updatedAt: "2026-12-25T00:00:01.000Z",
    status: "completed",
    plans: [],
    mylists: [],
  };

  try {
    const filePath = await saveCheckpoint(
      checkpoint,
      directory,
    );

    assert.deepEqual(
      await loadCheckpoint(filePath),
      checkpoint,
    );
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("不正なチェックポイントを拒否する", () => {
  assert.equal(isExecutionCheckpoint(null), false);
  assert.equal(isExecutionCheckpoint({}), false);
  assert.equal(isExecutionCheckpoint([]), false);
  assert.equal(
    isExecutionCheckpoint({ version: 2 }),
    false,
  );
});

test("不正なチェックポイントファイルの読み込みに失敗する", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "dev12-checkpoint-"),
  );

  try {
    const filePath = join(directory, "invalid.json");

    await writeFile(filePath, "{}", "utf-8");

    await assert.rejects(
      loadCheckpoint(filePath),
      /チェックポイントの形式が不正です/,
    );
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});