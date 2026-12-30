/**
 * BE3: Verify frontend D1 reads through the isolated Worker.
 * BE3: 独立 Worker 経由でフロントエンドの D1 読み取りを検証する。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  createDatabase,
  createTestVideo,
  seedVerifiedStaging,
} from "../../frontend/test/helpers/video-collection-d1-fixture.mjs";

import worker from "../src/index.ts";

import { PHASE9_STATUS, publishPhase9TestCollection } from "../src/phase9-publication.ts";

const URL = "https://test.example/test/phase9/videos";
const TEST_TOKEN = "0123456789abcdef".repeat(4);

function environment(db) {
  return {
    DB: db,
    BE3_TEST_API_TOKEN: TEST_TOKEN,

    // BE3: Publication stays disabled for read tests.
    // BE3: 読み取りテスト中も公開操作は無効のままとする。
    BE3_PHASE9_TEST_ENABLED: "false",
  };
}

function makeRequest(authorized = true, method = "GET") {
  return new Request(URL, {
    method,
    headers: authorized ? { Authorization: `Bearer ${TEST_TOKEN}` } : undefined,
  });
}

function approvedVideos() {
  return [
    createTestVideo(1),
    createTestVideo(2),
    createTestVideo(4),
    createTestVideo(5),
    {
      ...createTestVideo(3),
      contentId: "ss91000003",
    },
  ];
}

test("rejects unauthenticated frontend D1 reads", async () => {
  const { mf, db } = await createDatabase();

  try {
    const response = await worker.fetch(makeRequest(false), environment(db));

    assert.equal(response.status, 401);
  } finally {
    await mf.dispose();
  }
});

test("rejects POST requests to the read-only endpoint", async () => {
  const { mf, db } = await createDatabase();

  try {
    const response = await worker.fetch(makeRequest(true, "POST"), environment(db));

    assert.equal(response.status, 405);
    assert.equal(response.headers.get("Allow"), "GET");
  } finally {
    await mf.dispose();
  }
});

test("returns 404 when no collection has been published", async () => {
  const { mf, db } = await createDatabase();

  try {
    const response = await worker.fetch(makeRequest(), environment(db));

    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), {
      error: "No published collection",
    });
  } finally {
    await mf.dispose();
  }
});

test("reads all five published videos through the frontend data source", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = approvedVideos();

    // BE3: Prepare an approved local staging source.
    // BE3: 承認済みのローカルステージングデータを準備する。
    const runId = await seedVerifiedStaging(db, videos, PHASE9_STATUS);

    // BE3: Publish using the existing tested Phase 9 workflow.
    // BE3: 検証済みの Phase 9 処理で公開する。
    await publishPhase9TestCollection(db, runId);

    // BE3: Read without enabling the publication endpoint.
    // BE3: 公開エンドポイントを有効化せず読み取る。
    const response = await worker.fetch(makeRequest(), environment(db));

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.equal(body.eventId, "2026winter");
    assert.equal(body.status, PHASE9_STATUS);
    assert.equal(body.count, 5);

    assert.deepEqual(body.videoIds, [
      "sm91000001",
      "sm91000002",
      "sm91000004",
      "sm91000005",
      "ss91000003",
    ]);

    // BE3: Reading must not alter the active revision.
    // BE3: 読み取りによって公開リビジョンが変化しないことを確認する。
    const active = await db
      .prepare(
        `SELECT revision
         FROM video_active_collections
         WHERE event_id = ?
           AND status = ?`,
      )
      .bind("2026winter", PHASE9_STATUS)
      .first();

    assert.equal(active.revision, 1);
  } finally {
    await mf.dispose();
  }
});
