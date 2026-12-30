/**
 * BE3: Local D1 integration tests for atomic collection publication.
 * BE3: コレクションのアトミックな公開に関するローカル D1 統合テスト。
 *
 * No remote D1 access or production modifications.
 * リモート D1 へのアクセスや本番環境の変更は行わない。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  CollectionPublicationError,
  publishVersionedCollection,
} from "../src/lib/d1/video-collection-publication.ts";
import { createDatabase, createTestCollection } from "./helpers/video-collection-d1-fixture.mjs";

const EVENT_ID = "2026winter";
const STATUS = "ルーキー";

/**
 * Create an unpublished collection and optionally finalize it properly.
 * 未公開コレクションを作成し、必要に応じて正規の手順で確定する。
 */
async function createCollection(
  db,
  collectionId,
  { eventId = EVENT_ID, status = STATUS, count = 2, ready = true } = {},
) {
  await createTestCollection(db, collectionId, {
    eventId,
    status,
    count,
    ready,
  });
}

async function getActive(db, eventId = EVENT_ID, status = STATUS) {
  return db
    .prepare(
      `SELECT collection_id, revision
       FROM video_active_collections
       WHERE event_id = ?
         AND status = ?`,
    )
    .bind(eventId, status)
    .first();
}

function publication(collectionId, expectedRevision, eventId = EVENT_ID, status = STATUS) {
  return {
    collectionId,
    eventId,
    status,
    expectedRevision,
  };
}

test("publishes the first ready collection at revision 1", async () => {
  const { mf, db } = await createDatabase();

  try {
    await createCollection(db, "version-a");

    const result = await publishVersionedCollection(db, publication("version-a", null));

    assert.deepEqual(result, {
      eventId: EVENT_ID,
      status: STATUS,
      collectionId: "version-a",
      revision: 1,
    });

    assert.deepEqual(await getActive(db), {
      collection_id: "version-a",
      revision: 1,
    });

    const version = await db
      .prepare(
        `SELECT published_at
         FROM video_collection_versions
         WHERE collection_id = ?`,
      )
      .bind("version-a")
      .first();

    assert.ok(version.published_at);
  } finally {
    await mf.dispose();
  }
});

test("rejects a stale publication revision without changing the active collection", async () => {
  const { mf, db } = await createDatabase();

  try {
    await createCollection(db, "version-a");
    await createCollection(db, "version-b");

    await publishVersionedCollection(db, publication("version-a", null));

    const second = await publishVersionedCollection(db, publication("version-b", 1));

    assert.equal(second.revision, 2);

    await assert.rejects(
      publishVersionedCollection(db, publication("version-a", 1)),
      CollectionPublicationError,
    );

    assert.deepEqual(await getActive(db), {
      collection_id: "version-b",
      revision: 2,
    });

    // BE3: Initial publication cannot overwrite an existing pointer.
    // BE3: 初回公開処理で既存の公開先を上書きできない。
    await assert.rejects(
      publishVersionedCollection(db, publication("version-a", null)),
      CollectionPublicationError,
    );

    assert.deepEqual(await getActive(db), {
      collection_id: "version-b",
      revision: 2,
    });
  } finally {
    await mf.dispose();
  }
});

test("rejects publication of an incomplete or unready collection", async () => {
  const { mf, db } = await createDatabase();

  try {
    await createCollection(db, "version-incomplete", {
      count: 1,
      ready: false,
    });

    // BE3: A matching row count alone does not authorize publication.
    // BE3: 件数が一致するだけでは公開を許可しない。
    await assert.rejects(publishVersionedCollection(db, publication("version-incomplete", null)));

    assert.equal(await getActive(db), null);

    // BE3: Immutable metadata cannot be rewritten, even to the same value.
    // BE3: メタデータは同じ値への更新も許可しない。
    await db
      .prepare(
        `UPDATE video_collection_versions
         SET expected_video_count = expected_video_count
         WHERE collection_id = ?`,
      )
      .bind("version-incomplete")
      .run()
      .then(
        () => assert.fail("Immutable metadata update unexpectedly succeeded"),
        () => {},
      );

    assert.equal(await getActive(db), null);
  } finally {
    await mf.dispose();
  }
});

test("rejects publication across event boundaries", async () => {
  const { mf, db } = await createDatabase();

  try {
    await createCollection(db, "summer-version", {
      eventId: "2026summer",
    });

    await assert.rejects(
      publishVersionedCollection(db, publication("summer-version", null, EVENT_ID)),
    );

    assert.equal(await getActive(db, EVENT_ID), null);
    assert.equal(await getActive(db, "2026summer"), null);

    const result = await publishVersionedCollection(
      db,
      publication("summer-version", null, "2026summer"),
    );

    assert.equal(result.revision, 1);

    assert.deepEqual(await getActive(db, "2026summer"), {
      collection_id: "summer-version",
      revision: 1,
    });
  } finally {
    await mf.dispose();
  }
});

test("rolls back by atomically restoring an older ready collection", async () => {
  const { mf, db } = await createDatabase();

  try {
    await createCollection(db, "version-a");
    await createCollection(db, "version-b");

    await publishVersionedCollection(db, publication("version-a", null));

    await publishVersionedCollection(db, publication("version-b", 1));

    // BE3: Restore the previous version with the current revision.
    // BE3: 現在のリビジョンを使用して以前のバージョンに戻す。
    const rollback = await publishVersionedCollection(db, publication("version-a", 2));

    assert.equal(rollback.collectionId, "version-a");
    assert.equal(rollback.revision, 3);

    assert.deepEqual(await getActive(db), {
      collection_id: "version-a",
      revision: 3,
    });

    const oldVersion = await db
      .prepare(
        `SELECT state, published_at
         FROM video_collection_versions
         WHERE collection_id = ?`,
      )
      .bind("version-b")
      .first();

    // BE3: Rollback preserves the previous published snapshot.
    // BE3: ロールバック後も以前の公開スナップショットを保持する。
    assert.equal(oldVersion.state, "ready");
    assert.ok(oldVersion.published_at);
  } finally {
    await mf.dispose();
  }
});
