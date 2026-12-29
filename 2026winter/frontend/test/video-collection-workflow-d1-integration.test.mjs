/**
 * BE3: End-to-end integration tests for versioned D1 publication.
 * BE3: バージョン付き D1 公開処理のエンドツーエンド統合テスト。
 *
 * Covers preparation, verified staging, voting metadata,
 * finalization, publication and rollback.
 * 準備、ステージング検証、投票情報、確定、公開、
 * ロールバックを一連の処理として検証する。
 *
 * Uses isolated local Miniflare D1 only.
 * 独立したローカル Miniflare D1 のみを使用する。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  createDatabase,
  createTestVideo,
  seedVerifiedStaging,
  EVENT_ID,
  STATUS,
} from "./helpers/video-collection-d1-fixture.mjs";

import {
  appendVersionedVideoBatch,
  registerVersionedCollection,
} from "../src/lib/d1/video-collection-writer.ts";

import { finalizeVersionedCollection } from "../src/lib/d1/video-collection-finalizer.ts";

import {
  publishVersionedCollection,
  CollectionPublicationError,
} from "../src/lib/d1/video-collection-publication.ts";

import { copyVotingMetadataFromActive } from "../src/lib/d1/video-collection-voting-metadata.ts";

async function prepareCollection(db, collectionId, videos) {
  await registerVersionedCollection(db, {
    collectionId,
    eventId: EVENT_ID,
    status: STATUS,
    expectedVideoCount: videos.length,
  });

  for (let index = 0; index < videos.length; index += 50) {
    await appendVersionedVideoBatch(db, collectionId, videos.slice(index, index + 50));
  }
}

async function finalizeCollection(db, collectionId, videos) {
  const runId = await seedVerifiedStaging(db, videos);

  return finalizeVersionedCollection(db, {
    collectionId,
    eventId: EVENT_ID,
    runId,
  });
}

async function publish(db, collectionId, expectedRevision) {
  return publishVersionedCollection(db, {
    collectionId,
    eventId: EVENT_ID,
    status: STATUS,
    expectedRevision,
  });
}

async function activeCollection(db) {
  return db
    .prepare(
      `SELECT collection_id, revision
       FROM video_active_collections
       WHERE event_id = ?
         AND status = ?`,
    )
    .bind(EVENT_ID, STATUS)
    .first();
}

async function getVideo(db, collectionId, videoId) {
  return db
    .prepare(
      `SELECT
         video_id,
         title,
         prelim_group_id,
         final_group_id,
         prelim_rank,
         final_rank
       FROM video_collection_items
       WHERE collection_id = ?
         AND video_id = ?`,
    )
    .bind(collectionId, videoId)
    .first();
}

async function createInitialPublication(db) {
  const videos = [createTestVideo(1), createTestVideo(2)];

  await prepareCollection(db, "version-a", videos);

  // BE3: Assign voting metadata before finalization.
  // BE3: 確定前に投票メタデータを設定する。
  await db
    .prepare(
      `UPDATE video_collection_items
       SET prelim_group_id = 3,
           final_group_id = 5,
           prelim_rank = 2,
           final_rank = 8
       WHERE collection_id = ?
         AND video_id = ?`,
    )
    .bind("version-a", videos[0].contentId)
    .run();

  const finalized = await finalizeCollection(db, "version-a", videos);

  assert.equal(finalized.state, "ready");

  const published = await publish(db, "version-a", null);

  assert.equal(published.revision, 1);

  return videos;
}

test("prepares, preserves voting data, publishes and rolls back", async () => {
  const { mf, db } = await createDatabase();

  try {
    const oldVideos = await createInitialPublication(db);

    assert.deepEqual(await activeCollection(db), {
      collection_id: "version-a",
      revision: 1,
    });

    // BE3: The next collection contains one existing and one new video.
    // BE3: 次の版には既存動画と新規動画をそれぞれ一つ含める。
    const newVideo = createTestVideo(100);

    const nextVideos = [{ ...oldVideos[0], title: "Updated Video Title" }, newVideo];

    await prepareCollection(db, "version-b", nextVideos);

    // BE3: New versions are invisible before publication.
    // BE3: 公開前の新しい版は公開先に反映されない。
    assert.equal((await activeCollection(db)).collection_id, "version-a");

    const copied = await copyVotingMetadataFromActive(db, {
      collectionId: "version-b",
      eventId: EVENT_ID,
      status: STATUS,
      expectedActiveRevision: 1,
    });

    assert.equal(copied.sourceCollectionId, "version-a");
    assert.equal(copied.copiedVideoCount, 1);

    const preserved = await getVideo(db, "version-b", oldVideos[0].contentId);

    assert.deepEqual(
      [
        preserved.prelim_group_id,
        preserved.final_group_id,
        preserved.prelim_rank,
        preserved.final_rank,
      ],
      [3, 5, 2, 8],
    );

    // BE3: Niconico metadata comes from the new collection.
    // BE3: ニコニコ動画メタデータは新しい版の値を保持する。
    assert.equal(preserved.title, "Updated Video Title");

    const added = await getVideo(db, "version-b", newVideo.contentId);

    assert.deepEqual(
      [added.prelim_group_id, added.final_group_id, added.prelim_rank, added.final_rank],
      [null, null, null, null],
    );

    const finalized = await finalizeCollection(db, "version-b", nextVideos);

    assert.equal(finalized.state, "ready");

    // BE3: Finalizing does not change the active pointer.
    // BE3: 確定処理だけでは公開先を変更しない。
    assert.deepEqual(await activeCollection(db), {
      collection_id: "version-a",
      revision: 1,
    });

    const switched = await publish(db, "version-b", 1);

    assert.equal(switched.revision, 2);

    assert.deepEqual(await activeCollection(db), {
      collection_id: "version-b",
      revision: 2,
    });

    // BE3: A stale revision must not overwrite the active pointer.
    // BE3: 古いリビジョンでは公開先を上書きできない。
    await assert.rejects(publish(db, "version-a", 1), CollectionPublicationError);

    assert.deepEqual(await activeCollection(db), {
      collection_id: "version-b",
      revision: 2,
    });

    // BE3: Roll back by restoring the previous ready version.
    // BE3: 以前の準備完了済み版に戻してロールバックする。
    const rollback = await publish(db, "version-a", 2);

    assert.equal(rollback.revision, 3);

    assert.deepEqual(await activeCollection(db), {
      collection_id: "version-a",
      revision: 3,
    });

    // BE3: Both collection versions remain available.
    // BE3: ロールバック後も両方のコレクション版を保持する。
    const states = await db
      .prepare(
        `SELECT collection_id, state, published_at
         FROM video_collection_versions
         ORDER BY collection_id`,
      )
      .all();

    assert.equal(states.results.length, 2);

    for (const version of states.results) {
      assert.equal(version.state, "ready");
      assert.ok(version.published_at);
    }

    const original = await getVideo(db, "version-a", oldVideos[0].contentId);

    assert.equal(original.title, oldVideos[0].title);
    assert.equal(original.prelim_rank, 2);
  } finally {
    await mf.dispose();
  }
});

test("rejects publication when another publication wins the revision race", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = await createInitialPublication(db);

    await prepareCollection(db, "version-b", videos);

    await copyVotingMetadataFromActive(db, {
      collectionId: "version-b",
      eventId: EVENT_ID,
      status: STATUS,
      expectedActiveRevision: 1,
    });

    await finalizeCollection(db, "version-b", videos);

    // BE3: Simulate a newer publication before this version publishes.
    // BE3: この版の公開前に別の公開操作が完了した状況を再現する。
    await publish(db, "version-a", 1);

    assert.deepEqual(await activeCollection(db), {
      collection_id: "version-a",
      revision: 2,
    });

    // BE3: The stale expected revision must be rejected.
    // BE3: 古い公開リビジョンによる切り替えを拒否する。
    await assert.rejects(publish(db, "version-b", 1), CollectionPublicationError);

    assert.deepEqual(await activeCollection(db), {
      collection_id: "version-a",
      revision: 2,
    });

    // BE3: Rejected publication does not destroy the prepared version.
    // BE3: 公開拒否によって準備済み版が破棄されない。
    const version = await db
      .prepare(
        `SELECT state
         FROM video_collection_versions
         WHERE collection_id = 'version-b'`,
      )
      .first();

    assert.equal(version.state, "ready");
  } finally {
    await mf.dispose();
  }
});
