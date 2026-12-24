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

  const results = await executeMylistPlans(
    plans,
    client,
  );

  assert.deepEqual(results, [
    {
      mylistId: "mock-1",
      name: "DEV12 Test - Group A",
      isPublic: false,
      registeredVideoIds: ["sm100", "sm200"],
    },
  ]);
});