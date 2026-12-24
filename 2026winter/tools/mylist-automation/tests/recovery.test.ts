import assert from "node:assert/strict";
import { test } from "node:test";
import { createRecoveryPlans } from "../src/recovery.js";
import type {
  ExecutionCheckpoint,
} from "../src/checkpoint.js";

/**
 * テスト用のチェックポイントを生成する。
 */
function createCheckpoint(): ExecutionCheckpoint {
  return {
    version: 1,
    mode: "mock",
    startedAt: "2026-12-25T00:00:00.000Z",
    updatedAt: "2026-12-25T00:00:01.000Z",
    status: "aborted",
    plans: [
      {
        name: "DEV12 Test - Group A",
        group: "A",
        isPublic: false,
        videoIds: ["sm100", "sm200", "sm300"],
      },
      {
        name: "DEV12 Test - Group B",
        group: "B",
        isPublic: false,
        videoIds: ["sm400"],
      },
    ],
    mylists: [
      {
        mylistId: "mock-1",
        name: "DEV12 Test - Group A",
        isPublic: false,
        registeredVideoIds: ["sm100"],
        failedVideos: [
          {
            videoId: "sm200",
            reason: "動画を登録できません。",
          },
        ],
      },
    ],
  };
}

test("登録済みの動画を復旧対象から除外する", () => {
  const plans = createRecoveryPlans(
    createCheckpoint(),
  );

  assert.deepEqual(
    plans[0].videoIds,
    ["sm200", "sm300"],
  );

  assert.deepEqual(
    plans[0].skippedVideoIds,
    ["sm100"],
  );
});

test("登録失敗と未処理の動画を区別する", () => {
  const plans = createRecoveryPlans(
    createCheckpoint(),
  );

  assert.deepEqual(
    plans[0].retryVideoIds,
    ["sm200"],
  );

  assert.deepEqual(
    plans[0].pendingVideoIds,
    ["sm300"],
  );
});

test("作成済みのマイリスIDを保持する", () => {
  const plans = createRecoveryPlans(
    createCheckpoint(),
  );

  assert.equal(
    plans[0].existingMylistId,
    "mock-1",
  );
});

test("未作成のマイリスを復旧対象に含める", () => {
  const plans = createRecoveryPlans(
    createCheckpoint(),
  );

  assert.equal(plans.length, 2);

  assert.equal(
    plans[1].existingMylistId,
    undefined,
  );

  assert.deepEqual(
    plans[1].pendingVideoIds,
    ["sm400"],
  );
});

test("処理済みのマイリスを復旧対象から除外する", () => {
  const checkpoint = createCheckpoint();

  checkpoint.mylists[0].registeredVideoIds = [
    "sm100",
    "sm200",
    "sm300",
  ];

  checkpoint.mylists[0].failedVideos = [];

  const plans = createRecoveryPlans(checkpoint);

  assert.equal(plans.length, 1);
  assert.equal(plans[0].group, "B");
});

test("すべての処理が完了している場合は空の配列を返す", () => {
  const checkpoint = createCheckpoint();

  checkpoint.status = "completed";

  checkpoint.mylists = checkpoint.plans.map(
    (plan, index) => ({
      mylistId: `mock-${index + 1}`,
      name: plan.name,
      isPublic: plan.isPublic,
      registeredVideoIds: [...plan.videoIds],
      failedVideos: [],
    }),
  );

  assert.deepEqual(
    createRecoveryPlans(checkpoint),
    [],
  );
});

test("作成計画と実行結果の不一致を拒否する", () => {
  const checkpoint = createCheckpoint();

  checkpoint.mylists[0].name = "Unknown Mylist";

  assert.throws(
    () => createRecoveryPlans(checkpoint),
    /作成計画と実行結果が一致しません/,
  );
});