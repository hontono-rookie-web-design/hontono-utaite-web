/**
 * BE3: Test safe switching between Sheets and versioned D1.
 * BE3: Sheets とバージョン付き D1 の安全な切り替えを検証する。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { VideoDataSourceError, fetchVideosFromSource } from "../src/lib/video-data-source.ts";

const EVENT_ID = "2026winter";
const STATUS = "ルーキー";

function mockDatabase({ active = true, videos = [] } = {}) {
  return {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async all() {
              if (sql.includes("SELECT a.collection_id")) {
                assert.deepEqual(params, [EVENT_ID, STATUS]);

                return {
                  results: active ? [{ collection_id: "version-a" }] : [],
                };
              }

              assert.match(sql, /FROM video_active_collections/);
              assert.match(sql, /JOIN video_collection_items/);
              assert.deepEqual(params, [EVENT_ID, STATUS]);

              return { results: videos };
            },
          };
        },
      };
    },
  };
}

test("uses Google Sheets by default", async () => {
  const expected = [
    {
      videoId: "sm100",
      title: "Sheet Video",
    },
  ];

  let calls = 0;

  const result = await fetchVideosFromSource(
    {
      eventId: EVENT_ID,
      status: STATUS,
    },
    async (status) => {
      calls++;
      assert.equal(status, STATUS);
      return expected;
    },
  );

  assert.deepEqual(result, expected);
  assert.equal(calls, 1);
});

test("passes the voting stage to Google Sheets", async () => {
  const stage = {
    group_id: "prelim_group_id",
    rank: "prelim_rank",
  };

  await fetchVideosFromSource(
    {
      source: "sheets",
      eventId: EVENT_ID,
      status: STATUS,
      stage,
    },
    async (status, receivedStage) => {
      assert.equal(status, STATUS);
      assert.deepEqual(receivedStage, stage);
      return [];
    },
  );
});

test("reads an explicitly selected active D1 collection", async () => {
  const database = mockDatabase({
    videos: [
      {
        video_id: "sm200",
        title: "D1 Video",
        user_id: "123",
        user_name: "Singer",
        posted_at: "2026-12-01T12:00:00Z",
        description: "Test",
        video_url: "https://www.nicovideo.jp/watch/sm200",
        thumbnail_url: "https://example.com/image.jpg",
        prelim_group_id: 2,
        prelim_rank: 1,
      },
    ],
  });

  let sheetCalled = false;

  const result = await fetchVideosFromSource(
    {
      source: "d1",
      eventId: EVENT_ID,
      status: STATUS,
      database,
      stage: {
        group_id: "prelim_group_id",
        rank: "prelim_rank",
      },
    },
    async () => {
      sheetCalled = true;
      return [];
    },
  );

  assert.equal(sheetCalled, false);
  assert.equal(result.length, 1);
  assert.equal(result[0].videoId, "sm200");
  assert.equal(result[0].group, 2);
  assert.equal(result[0].rank, 1);
});

test("rejects missing active D1 collections without falling back", async () => {
  let sheetCalled = false;

  await assert.rejects(
    fetchVideosFromSource(
      {
        source: "d1",
        eventId: EVENT_ID,
        status: STATUS,
        database: mockDatabase({ active: false }),
      },
      async () => {
        sheetCalled = true;
        return [];
      },
    ),
    VideoDataSourceError,
  );

  assert.equal(sheetCalled, false);
});

test("requires a D1 binding when D1 is selected", async () => {
  await assert.rejects(
    fetchVideosFromSource({
      source: "d1",
      eventId: EVENT_ID,
      status: STATUS,
    }),
    /D1 database binding is missing/,
  );
});

test("rejects invalid data-source selection", async () => {
  await assert.rejects(
    fetchVideosFromSource({
      source: "invalid",
      eventId: EVENT_ID,
      status: STATUS,
    }),
    VideoDataSourceError,
  );
});
