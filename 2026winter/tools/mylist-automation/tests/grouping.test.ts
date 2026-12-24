import assert from "node:assert/strict";
import { test } from "node:test";
import { groupVideos, createMylistPlans } from "../src/grouping.js";

const videos = [
  { videoId: "sm12345678", group: "A" },
  { videoId: "sm23456789", group: "A" },
  { videoId: "sm34567890", group: "B" },
  { videoId: "sm12345678", group: "A" },
];

test("動画をグループごとに分類する", () => {
  const groups = groupVideos(videos);

  assert.equal(groups.size, 2);
  assert.equal(groups.get("A")?.length, 3);
  assert.equal(groups.get("B")?.length, 1);
});

test("グループごとにマイリスの作成計画を生成する", () => {
  const plans = createMylistPlans(videos);

  assert.equal(plans.length, 2);

  assert.deepEqual(plans[0], {
    name: "DEV12 Test - Group A",
    group: "A",
    isPublic: false,
    videoIds: ["sm12345678", "sm23456789"],
  });
});

test("すべてのマイリスを非公開に設定する", () => {
  const plans = createMylistPlans(videos);

  assert.ok(plans.every((plan) => !plan.isPublic));
});

test("動画が存在しない場合は空の配列を返す", () => {
  assert.deepEqual(createMylistPlans([]), []);
});

test("動画数の上限を超えるグループを分割する", () => {
  const videos = [
    { videoId: "sm100", group: "A" },
    { videoId: "sm200", group: "A" },
    { videoId: "sm300", group: "A" },
    { videoId: "sm400", group: "A" },
    { videoId: "sm500", group: "A" },
  ];

  const plans = createMylistPlans(videos, {
    maxVideosPerMylist: 2,
  });

  assert.equal(plans.length, 3);

  assert.deepEqual(
    plans.map((plan) => plan.videoIds.length),
    [2, 2, 1],
  );

  assert.equal(plans[0].name, "DEV12 Test - Group A - Part 1");
  assert.equal(plans[1].name, "DEV12 Test - Group A - Part 2");
  assert.equal(plans[2].name, "DEV12 Test - Group A - Part 3");

  assert.deepEqual(
    plans.flatMap((plan) => plan.videoIds),
    videos.map((video) => video.videoId),
  );
});

test("動画数が上限と一致する場合は分割しない", () => {
  const plans = createMylistPlans(
    [
      { videoId: "sm100", group: "A" },
      { videoId: "sm200", group: "A" },
    ],
    {
      maxVideosPerMylist: 2,
    },
  );

  assert.equal(plans.length, 1);
  assert.equal(plans[0].name, "DEV12 Test - Group A");
});

test("マイリス名の接頭辞を変更できる", () => {
  const plans = createMylistPlans(
    [{ videoId: "sm100", group: "A" }],
    {
      namePrefix: "Festival",
    },
  );

  assert.equal(plans[0].name, "Festival - Group A");
});

test("不正な動画数の上限を拒否する", () => {
  for (const limit of [0, -1, 1.5, NaN, Infinity]) {
    assert.throws(() =>
      createMylistPlans(videos, {
        maxVideosPerMylist: limit,
      }),
    );
  }
});