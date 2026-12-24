import assert from "node:assert/strict";
import { test } from "node:test";
import { MockMylistClient } from "../src/mock-client.js";
import { executeMylistPlans } from "../src/executor.js";
import { createMylistPlans } from "../src/grouping.js";

test("マイリスを作成する", async () => {
  const client = new MockMylistClient();

  const mylist = await client.createMylist("Test", false);

  assert.equal(mylist.name, "Test");
  assert.equal(mylist.isPublic, false);
  assert.equal(client.getMylists().length, 1);
});

test("マイリスに動画を登録する", async () => {
  const client = new MockMylistClient();
  const mylist = await client.createMylist("Test", false);

  await client.addVideo(mylist.id, "sm12345678");

  assert.deepEqual(client.getMylists()[0].videoIds, [
    "sm12345678",
  ]);
});

test("重複動画の登録を拒否する", async () => {
  const client = new MockMylistClient();
  const mylist = await client.createMylist("Test", false);

  await client.addVideo(mylist.id, "sm12345678");

  await assert.rejects(
    client.addVideo(mylist.id, "sm12345678"),
  );
});

test("存在しないマイリスへの登録を拒否する", async () => {
  const client = new MockMylistClient();

  await assert.rejects(
    client.addVideo("nonexistent", "sm12345678"),
  );
});

test("マイリス作成計画を実行する", async () => {
  const client = new MockMylistClient();

  const plans = createMylistPlans([
    { videoId: "sm100", group: "A" },
    { videoId: "sm200", group: "A" },
    { videoId: "sm300", group: "B" },
  ]);

  await executeMylistPlans(plans, client);

  const mylists = client.getMylists();

  assert.equal(mylists.length, 2);
  assert.deepEqual(mylists[0].videoIds, ["sm100", "sm200"]);
  assert.deepEqual(mylists[1].videoIds, ["sm300"]);
  assert.ok(mylists.every((mylist) => !mylist.isPublic));
});

test("マイリスごとの実行結果を返す", async () => {
  const client = new MockMylistClient();

  const plans = createMylistPlans([
    { videoId: "sm100", group: "A" },
    { videoId: "sm200", group: "A" },
  ]);

  const execution = await executeMylistPlans(
    plans,
    client,
  );

  assert.deepEqual(execution.mylists, [
    {
      mylistId: "mock-1",
      name: "DEV12 Test - Group A",
      isPublic: false,
      registeredVideoIds: ["sm100", "sm200"],
      failedVideos: [],
    },
  ]);

  assert.equal(execution.fatalError, undefined);
});

test("動画登録に失敗しても次の動画の処理を続行する", async () => {
  const client = new MockMylistClient(["sm200"]);

  const plans = createMylistPlans([
    { videoId: "sm100", group: "A" },
    { videoId: "sm200", group: "A" },
    { videoId: "sm300", group: "A" },
  ]);

  const execution = await executeMylistPlans(
    plans,
    client,
  );

  assert.deepEqual(
    execution.mylists[0].registeredVideoIds,
    ["sm100", "sm300"],
  );

  assert.deepEqual(
    execution.mylists[0].failedVideos,
    [
      {
        videoId: "sm200",
        reason: "動画を登録できません。",
      },
    ],
  );

  assert.equal(execution.fatalError, undefined);
});

test("重大なエラーが発生した場合は処理を中断する", async () => {
  class FailingClient extends MockMylistClient {
    override async addVideo(
      mylistId: string,
      videoId: string,
    ): Promise<void> {
      if (videoId === "sm200") {
        throw new Error("重大なエラー");
      }

      await super.addVideo(mylistId, videoId);
    }
  }

  const client = new FailingClient();

  const plans = createMylistPlans([
    { videoId: "sm100", group: "A" },
    { videoId: "sm200", group: "A" },
    { videoId: "sm300", group: "A" },
    { videoId: "sm400", group: "B" },
  ]);

  const execution = await executeMylistPlans(
    plans,
    client,
  );

  assert.equal(execution.fatalError, "重大なエラー");
  assert.equal(execution.mylists.length, 1);

  assert.deepEqual(
    execution.mylists[0].registeredVideoIds,
    ["sm100"],
  );

  assert.equal(client.getMylists().length, 1);
});

test("処理ごとに進捗を通知する", async () => {
  const client = new MockMylistClient();

  const plans = createMylistPlans([
    { videoId: "sm100", group: "A" },
    { videoId: "sm200", group: "A" },
  ]);

  const progress: number[] = [];

  await executeMylistPlans(
    plans,
    client,
    async (results) => {
      progress.push(
        results.reduce(
          (total, result) =>
            total + result.registeredVideoIds.length,
          0,
        ),
      );
    },
  );

  assert.deepEqual(progress, [0, 1, 2]);
});

test("進捗の保存に失敗した場合は処理を中断する", async () => {
  const client = new MockMylistClient();

  const plans = createMylistPlans([
    { videoId: "sm100", group: "A" },
    { videoId: "sm200", group: "A" },
  ]);

  const execution = await executeMylistPlans(
    plans,
    client,
    async () => {
      throw new Error("進捗を保存できません。");
    },
  );

  assert.equal(
    execution.fatalError,
    "進捗を保存できません。",
  );

  assert.equal(execution.mylists.length, 1);

  assert.deepEqual(
    execution.mylists[0].registeredVideoIds,
    [],
  );
});