import assert from "node:assert/strict";
import test from "node:test";

import { buildVideoSyncPlan } from "../src/lib/d1/video-plan.ts";

function mockDatabase(ids) {
  return {
    prepare(sql) {
      assert.match(sql, /^SELECT video_id/);

      return {
        bind(status) {
          assert.equal(status, "ルーキー");

          return {
            async all() {
              return {
                results: ids.map((video_id) => ({
                  video_id,
                })),
              };
            },
          };
        },
      };
    },
  };
}

function payload(ids) {
  return {
    status: "ルーキー",
    videos: ids.map((video_id) => ({
      video_id,
      title: `Video ${video_id}`,
      status: "ルーキー",
    })),
  };
}

test("creates a plan without deletions", async () => {
  const plan = await buildVideoSyncPlan(
    mockDatabase(["sm001", "sm002"]),
    payload(["sm001", "sm002"]),
    { fetchComplete: true },
  );

  assert.equal(plan.upserts.length, 2);
  assert.equal(plan.deletions.length, 0);
  assert.equal(plan.missingCount, 0);
});

test("creates scoped deletion statements", async () => {
  const existing = ["sm001", "sm002", "sm003", "sm004", "sm005"];

  const plan = await buildVideoSyncPlan(mockDatabase(existing), payload(existing.slice(0, 4)), {
    fetchComplete: true,
  });

  assert.equal(plan.missingCount, 1);
  assert.match(plan.deletions[0].sql, /status = \?/);
  assert.deepEqual(plan.deletions[0].params, ["sm005", "ルーキー"]);
});

test("rejects excessive deletions", async () => {
  await assert.rejects(
    buildVideoSyncPlan(
      mockDatabase(["sm001", "sm002", "sm003", "sm004", "sm005"]),
      payload(["sm001"]),
      { fetchComplete: true },
    ),
    /Too many missing videos/,
  );
});

test("rejects incomplete fetches", async () => {
  await assert.rejects(
    buildVideoSyncPlan(mockDatabase(["sm001"]), payload(["sm001"]), { fetchComplete: false }),
    /incomplete/,
  );
});

test("supports an empty database", async () => {
  const plan = await buildVideoSyncPlan(mockDatabase([]), payload(["sm001"]), {
    fetchComplete: true,
  });

  assert.equal(plan.upserts.length, 1);
  assert.equal(plan.missingCount, 0);
});
