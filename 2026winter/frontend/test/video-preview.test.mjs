import assert from "node:assert/strict";
import test from "node:test";

import { previewVideoSync } from "../src/lib/d1/video-preview.ts";

function mockDatabase(rows) {
  return {
    prepare(sql) {
      assert.match(sql, /SELECT video_id, deleted/);

      return {
        bind(status) {
          assert.equal(status, "ルーキー");

          return {
            async all() {
              return { results: rows };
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

test("previews inserted and updated videos", async () => {
  const result = await previewVideoSync(
    mockDatabase([{ video_id: "sm001", deleted: 0 }]),
    payload(["sm001", "sm002"]),
  );

  assert.equal(result.insertCount, 1);
  assert.equal(result.updateCount, 1);
  assert.equal(result.missingCount, 0);
});

test("detects missing active videos", async () => {
  const result = await previewVideoSync(
    mockDatabase([
      { video_id: "sm001", deleted: 0 },
      { video_id: "sm002", deleted: 0 },
    ]),
    payload(["sm001"]),
  );

  assert.deepEqual(result.missingIds, ["sm002"]);
  assert.equal(result.missingCount, 1);
});

test("does not count previously deleted videos as new deletions", async () => {
  const result = await previewVideoSync(
    mockDatabase([
      { video_id: "sm001", deleted: 0 },
      { video_id: "sm002", deleted: 1 },
    ]),
    payload(["sm001"]),
  );

  assert.equal(result.missingCount, 0);
});

test("detects restored videos", async () => {
  const result = await previewVideoSync(
    mockDatabase([{ video_id: "sm001", deleted: 1 }]),
    payload(["sm001"]),
  );

  assert.equal(result.restoreCount, 1);
  assert.equal(result.updateCount, 1);
});

test("rejects invalid payloads before querying", async () => {
  let queried = false;

  const db = {
    prepare() {
      queried = true;
      throw new Error("Unexpected query");
    },
  };

  await assert.rejects(
    previewVideoSync(db, {
      status: "ルーキー",
      videos: [],
    }),
    /Invalid video count/,
  );

  assert.equal(queried, false);
});
