import assert from "node:assert/strict";
import test from "node:test";

import { buildVideoSyncPlan } from "../src/lib/d1/video-plan.ts";

// Mock D1 database supporting revision and video queries.
// リビジョンと動画のクエリに対応するモック D1 データベース。

function mockDatabase(ids, revision = 0) {
  let revisionReadCount = 0;

  return {
    prepare(sql) {
      if (sql.includes("FROM video_sync_state")) {
        return {
          bind(status) {
            assert.equal(status, "ルーキー");

            return {
              async all() {
                const readIndex = revisionReadCount++;

                // Arrays simulate revisions changing between reads.
                // 配列を使って読み取りの間にリビジョンが変わる状況を再現する。
                const currentRevision = Array.isArray(revision) ? revision[readIndex] : revision;

                return {
                  results: currentRevision === null ? [] : [{ revision: currentRevision }],
                };
              },
            };
          },
        };
      }

      assert.match(sql, /^SELECT video_id, deleted/);

      return {
        bind(status) {
          assert.equal(status, "ルーキー");

          return {
            async all() {
              return {
                results: ids.map((item) =>
                  typeof item === "string" ? { video_id: item, deleted: 0 } : item,
                ),
              };
            },
          };
        },
      };
    },
  };
}

// Build a valid synchronization payload.
// 有効な同期ペイロードを作成する。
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

// ------------------------------------------------------------
// Basic synchronization planning
// 基本的な同期計画の作成
// ------------------------------------------------------------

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

// ------------------------------------------------------------
// Deletion consistency
// 削除の整合性
// ------------------------------------------------------------

test("does not delete previously deleted videos again", async () => {
  const plan = await buildVideoSyncPlan(
    mockDatabase([
      { video_id: "sm001", deleted: 0 },
      { video_id: "sm002", deleted: 1 },
    ]),
    payload(["sm001"]),
    { fetchComplete: true },
  );

  assert.equal(plan.missingCount, 0);
  assert.equal(plan.deletions.length, 0);
});

test("counts only newly missing active videos", async () => {
  const plan = await buildVideoSyncPlan(
    mockDatabase([
      { video_id: "sm001", deleted: 0 },
      { video_id: "sm002", deleted: 0 },
      { video_id: "sm003", deleted: 0 },
      { video_id: "sm004", deleted: 0 },
      { video_id: "sm005", deleted: 0 },
      { video_id: "sm006", deleted: 1 },
      { video_id: "sm007", deleted: 1 },
    ]),
    payload(["sm001", "sm002", "sm003", "sm004"]),
    { fetchComplete: true },
  );

  assert.equal(plan.missingCount, 1);
  assert.equal(plan.deletions.length, 1);

  assert.deepEqual(plan.deletions[0].params, ["sm005", "ルーキー"]);
});

test("deletion SQL only targets active videos", async () => {
  const existing = ["sm001", "sm002", "sm003", "sm004", "sm005"];

  const plan = await buildVideoSyncPlan(mockDatabase(existing), payload(existing.slice(0, 4)), {
    fetchComplete: true,
  });

  assert.equal(plan.deletions.length, 1);

  const statement = plan.deletions[0];

  assert.match(statement.sql, /AND deleted = 0/);
  assert.match(statement.sql, /AND status = \?/);

  assert.deepEqual(statement.params, ["sm005", "ルーキー"]);
});

// ------------------------------------------------------------
// Synchronization revision tracking
// 同期リビジョンの追跡
// ------------------------------------------------------------

test("includes the current revision in the plan", async () => {
  const plan = await buildVideoSyncPlan(mockDatabase(["sm001"], 5), payload(["sm001"]), {
    fetchComplete: true,
  });

  assert.equal(plan.expectedRevision, 5);
});

test("rejects missing synchronization state", async () => {
  await assert.rejects(
    buildVideoSyncPlan(mockDatabase(["sm001"], null), payload(["sm001"]), { fetchComplete: true }),
    /Synchronization state not initialized/,
  );
});

test("rejects invalid synchronization revisions", async () => {
  await assert.rejects(
    buildVideoSyncPlan(mockDatabase(["sm001"], -1), payload(["sm001"]), { fetchComplete: true }),
    /Invalid synchronization revision/,
  );
});

test("accepts unchanged revision during planning", async () => {
  const plan = await buildVideoSyncPlan(mockDatabase(["sm001"], [5, 5]), payload(["sm001"]), {
    fetchComplete: true,
  });

  assert.equal(plan.expectedRevision, 5);
});

test("rejects revision changes during planning", async () => {
  await assert.rejects(
    buildVideoSyncPlan(mockDatabase(["sm001"], [5, 6]), payload(["sm001"]), {
      fetchComplete: true,
    }),
    /Synchronization revision changed during planning/,
  );
});

test("rejects disappearing sync state during planning", async () => {
  await assert.rejects(
    buildVideoSyncPlan(mockDatabase(["sm001"], [5, null]), payload(["sm001"]), {
      fetchComplete: true,
    }),
    /Synchronization state changed during planning/,
  );
});

test("rejects invalid revision on the second read", async () => {
  await assert.rejects(
    buildVideoSyncPlan(mockDatabase(["sm001"], [5, -1]), payload(["sm001"]), {
      fetchComplete: true,
    }),
    /Invalid synchronization revision/,
  );
});
