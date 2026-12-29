/**
 * BE3: Local D1 integration tests for versioned collection writing.
 * BE3: バージョン付きコレクション書き込みのローカル D1 統合テスト。
 *
 * No remote or production database access.
 * リモート DB や本番 DB にはアクセスしない。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  appendVersionedVideoBatch,
  CollectionWriteError,
  COLLECTION_WRITE_BATCH_SIZE,
  registerVersionedCollection,
} from "../src/lib/d1/video-collection-writer.ts";

import { createDatabase, seedVerifiedStaging } from "./helpers/video-collection-d1-fixture.mjs";
import { finalizeVersionedCollection } from "../src/lib/d1/video-collection-finalizer.ts";

const EVENT_ID = "2026winter";
const STATUS = "ルーキー";

function createVideo(index) {
  return {
    contentId: `sm${91000000 + index}`,
    title: `Versioned Test Video ${index}`,
    userId: 12345,
    userName: "Test Singer",
    startTime: "2026-12-01T12:00:00Z",
    description: `Description ${index}`,
    lengthSeconds: 180,
    viewCounter: 1000,
    likeCounter: 10,
    commentCounter: 5,
    mylistCounter: 3,
    thumbnailUrl: "https://example.com/thumbnail.jpg",
    status: STATUS,
    excluded: false,
  };
}

function registration(collectionId, expectedVideoCount) {
  return {
    collectionId,
    eventId: EVENT_ID,
    status: STATUS,
    expectedVideoCount,
  };
}

async function countVideos(db, collectionId) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM video_collection_items
       WHERE collection_id = ?`,
    )
    .bind(collectionId)
    .first();

  return row.count;
}

test("registers an unpublished collection and accepts identical registration retries", async () => {
  const { mf, db } = await createDatabase();

  try {
    const input = registration("version-a", 55);

    await registerVersionedCollection(db, input);
    await registerVersionedCollection(db, input);

    const row = await db
      .prepare(
        `SELECT event_id, status, expected_video_count, state
         FROM video_collection_versions
         WHERE collection_id = ?`,
      )
      .bind(input.collectionId)
      .first();

    assert.equal(row.event_id, EVENT_ID);
    assert.equal(row.status, STATUS);
    assert.equal(row.expected_video_count, 55);
    assert.equal(row.state, "preparing");
    assert.equal(await countVideos(db, input.collectionId), 0);

    // BE3: A retry cannot silently change the registration.
    // BE3: 再試行で登録内容を暗黙に変更できないことを確認する。
    await assert.rejects(
      registerVersionedCollection(db, registration("version-a", 56)),
      CollectionWriteError,
    );
  } finally {
    await mf.dispose();
  }
});

test("inserts 55 videos across two batches and safely retries", async () => {
  const { mf, db } = await createDatabase();

  try {
    const collectionId = "version-multibatch";
    const videos = Array.from({ length: 55 }, (_, i) => createVideo(i));

    await registerVersionedCollection(db, registration(collectionId, videos.length));

    assert.equal(COLLECTION_WRITE_BATCH_SIZE, 50);

    const first = videos.slice(0, 50);
    const second = videos.slice(50);

    assert.equal(await appendVersionedVideoBatch(db, collectionId, first), 50);

    assert.equal(await appendVersionedVideoBatch(db, collectionId, second), 5);

    assert.equal(await countVideos(db, collectionId), 55);

    // BE3: Identical retries must not create duplicate records.
    // BE3: 同一データの再試行で重複レコードを作成しない。
    assert.equal(await appendVersionedVideoBatch(db, collectionId, first), 50);

    assert.equal(await countVideos(db, collectionId), 55);

    const row = await db
      .prepare(
        `SELECT state
         FROM video_collection_versions
         WHERE collection_id = ?`,
      )
      .bind(collectionId)
      .first();

    // BE3: Preparation never publishes a collection.
    // BE3: 準備処理によってコレクションを公開しない。
    assert.equal(row.state, "preparing");

    const active = await db
      .prepare("SELECT COUNT(*) AS count FROM video_active_collections")
      .first();

    assert.equal(active.count, 0);

    // BE3: Finalize against the verified staging snapshot.
    // BE3: 検証済みステージングスナップショットと照合して確定する。
    const runId = await seedVerifiedStaging(db, videos);
    const finalized = await finalizeVersionedCollection(db, {
      collectionId,
      eventId: EVENT_ID,
      runId,
    });
    assert.equal(finalized.state, "ready");

    // BE3: Ready collections must reject further writes.
    // BE3: 準備完了済みコレクションへの書き込みを拒否する。
    await assert.rejects(
      appendVersionedVideoBatch(db, collectionId, [createVideo(100)]),
      CollectionWriteError,
    );

    assert.equal(await countVideos(db, collectionId), 55);
  } finally {
    await mf.dispose();
  }
});

test("rejects a conflicting video retry without replacing the original", async () => {
  const { mf, db } = await createDatabase();

  try {
    const collectionId = "version-conflict";
    const video = createVideo(1);

    await registerVersionedCollection(db, registration(collectionId, 2));

    await appendVersionedVideoBatch(db, collectionId, [video]);

    await assert.rejects(
      appendVersionedVideoBatch(db, collectionId, [{ ...video, title: "Conflicting Title" }]),
      CollectionWriteError,
    );

    const stored = await db
      .prepare(
        `SELECT title
         FROM video_collection_items
         WHERE collection_id = ?
           AND video_id = ?`,
      )
      .bind(collectionId, video.contentId)
      .first();

    assert.equal(stored.title, video.title);
    assert.equal(await countVideos(db, collectionId), 1);
  } finally {
    await mf.dispose();
  }
});

test("rejects oversized, duplicate and mismatched video batches", async () => {
  const { mf, db } = await createDatabase();

  try {
    const collectionId = "version-validation";

    await registerVersionedCollection(db, registration(collectionId, 100));

    await assert.rejects(
      appendVersionedVideoBatch(
        db,
        collectionId,
        Array.from({ length: 51 }, (_, i) => createVideo(i)),
      ),
      CollectionWriteError,
    );

    await assert.rejects(
      appendVersionedVideoBatch(db, collectionId, [createVideo(1), createVideo(1)]),
      /Duplicate staged video ID/,
    );

    await assert.rejects(
      appendVersionedVideoBatch(db, collectionId, [{ ...createVideo(2), status: "その他" }]),
      /does not match collection/,
    );

    assert.equal(await countVideos(db, collectionId), 0);
  } finally {
    await mf.dispose();
  }
});

test("rejects a mixed conflicting batch without inserting new records", async () => {
  const { mf, db } = await createDatabase();

  try {
    const collectionId = "version-mixed-conflict";
    const original = createVideo(1);
    const newVideo = createVideo(2);

    await registerVersionedCollection(db, registration(collectionId, 3));

    await appendVersionedVideoBatch(db, collectionId, [original]);

    // BE3: A conflicting retry mixed with new records must fail.
    // BE3: 新規レコードと競合する再試行が混在する場合は拒否する。
    await assert.rejects(
      appendVersionedVideoBatch(db, collectionId, [
        newVideo,
        { ...original, title: "Conflicting Title" },
      ]),
      CollectionWriteError,
    );

    // BE3: Rejected batches must not partially modify the collection.
    // BE3: 拒否されたバッチでコレクションが部分的に変更されないことを確認する。
    assert.equal(await countVideos(db, collectionId), 1);

    const stored = await db
      .prepare(
        `SELECT video_id, title
         FROM video_collection_items
         WHERE collection_id = ?
         ORDER BY video_id`,
      )
      .bind(collectionId)
      .all();

    assert.deepEqual(
      stored.results.map((row) => ({
        videoId: row.video_id,
        title: row.title,
      })),
      [
        {
          videoId: original.contentId,
          title: original.title,
        },
      ],
    );
  } finally {
    await mf.dispose();
  }
});
