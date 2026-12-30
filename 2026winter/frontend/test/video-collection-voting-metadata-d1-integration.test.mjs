/**
 * BE3: Test voting metadata preservation across D1 collection versions.
 * BE3: D1 コレクション版間の投票メタデータ引き継ぎを検証する。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  createDatabase,
  createTestVideo,
  EVENT_ID,
  STATUS,
  seedVerifiedStaging,
} from "./helpers/video-collection-d1-fixture.mjs";

import {
  appendVersionedVideoBatch,
  registerVersionedCollection,
} from "../src/lib/d1/video-collection-writer.ts";

import { publishVersionedCollection } from "../src/lib/d1/video-collection-publication.ts";

import {
  copyVotingMetadataFromActive,
  VotingMetadataCopyError,
} from "../src/lib/d1/video-collection-voting-metadata.ts";

import { finalizeVersionedCollection } from "../src/lib/d1/video-collection-finalizer.ts";

const fields = `
  video_id,
  title,
  prelim_group_id,
  final_group_id,
  prelim_rank,
  final_rank
`;

async function row(db, collectionId, videoId) {
  return db
    .prepare(
      `SELECT ${fields}
       FROM video_collection_items
       WHERE collection_id = ?
         AND video_id = ?`,
    )
    .bind(collectionId, videoId)
    .first();
}

async function prepare(db, id, videos, eventId = EVENT_ID, status = STATUS) {
  await registerVersionedCollection(db, {
    collectionId: id,
    eventId,
    status,
    expectedVideoCount: videos.length,
  });

  await appendVersionedVideoBatch(db, id, videos);
}

async function setVoting(db, id, videoId) {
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
    .bind(id, videoId)
    .run();
}

async function activeSetup(db) {
  const videos = [createTestVideo(0), createTestVideo(1)];

  await prepare(db, "old-active", videos);

  await setVoting(db, "old-active", videos[0].contentId);

  const runId = await seedVerifiedStaging(db, videos);

  await finalizeVersionedCollection(db, {
    collectionId: "old-active",
    eventId: EVENT_ID,
    runId,
  });

  await publishVersionedCollection(db, {
    collectionId: "old-active",
    eventId: EVENT_ID,
    status: STATUS,
    expectedRevision: null,
  });

  return videos;
}

const copy = (collectionId, expectedActiveRevision = 1, eventId = EVENT_ID, status = STATUS) => ({
  collectionId,
  expectedActiveRevision,
  eventId,
  status,
});

test("preserves votes for shared IDs, not newly added IDs, without changing the active version", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = await activeSetup(db);
    const newVideo = createTestVideo(50);
    const nextVideos = [videos[0], newVideo];

    await prepare(db, "new-preparing", nextVideos);

    const result = await copyVotingMetadataFromActive(db, copy("new-preparing"));

    assert.equal(result.copiedVideoCount, 1);

    const preserved = await row(db, "new-preparing", videos[0].contentId);

    assert.deepEqual(
      [
        preserved.prelim_group_id,
        preserved.final_group_id,
        preserved.prelim_rank,
        preserved.final_rank,
      ],
      [3, 5, 2, 8],
    );

    const fresh = await row(db, "new-preparing", newVideo.contentId);

    assert.deepEqual(
      [fresh.prelim_group_id, fresh.final_group_id, fresh.prelim_rank, fresh.final_rank],
      [null, null, null, null],
    );

    assert.equal(preserved.title, videos[0].title);

    const active = await db
      .prepare(
        `SELECT collection_id, revision
         FROM video_active_collections`,
      )
      .first();

    assert.deepEqual(active, {
      collection_id: "old-active",
      revision: 1,
    });

    // BE3: Copying must not modify the active source version.
    // BE3: 引き継ぎ処理で公開中の元バージョンを変更しない。
    const source = await row(db, "old-active", videos[0].contentId);

    assert.deepEqual(
      [source.prelim_group_id, source.final_group_id, source.prelim_rank, source.final_rank],
      [3, 5, 2, 8],
    );

    // BE3: Voting metadata must not prevent verified finalization.
    // BE3: 投票メタデータの引き継ぎ後も正規の確定処理を行える。
    const runId = await seedVerifiedStaging(db, nextVideos);

    const finalized = await finalizeVersionedCollection(db, {
      collectionId: "new-preparing",
      eventId: EVENT_ID,
      runId,
    });

    assert.equal(finalized.state, "ready");
  } finally {
    await mf.dispose();
  }
});

test("rejects stale active revision and leaves destination untouched", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = await activeSetup(db);

    await prepare(db, "new-preparing", [videos[0]]);

    await assert.rejects(
      copyVotingMetadataFromActive(db, copy("new-preparing", 2)),
      VotingMetadataCopyError,
    );

    const destination = await row(db, "new-preparing", videos[0].contentId);

    assert.equal(destination.prelim_rank, null);
  } finally {
    await mf.dispose();
  }
});

test("rejects cross-event, cross-status and ready destinations", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = await activeSetup(db);

    await prepare(db, "summer-preparing", [videos[0]], "2026summer");

    await assert.rejects(
      copyVotingMetadataFromActive(db, copy("summer-preparing", 1, "2026summer")),
      VotingMetadataCopyError,
    );

    await assert.rejects(
      copyVotingMetadataFromActive(db, copy("summer-preparing")),
      VotingMetadataCopyError,
    );

    await prepare(db, "other-status", [{ ...videos[0], status: "その他" }], EVENT_ID, "その他");

    await assert.rejects(
      copyVotingMetadataFromActive(db, copy("other-status", 1, EVENT_ID, "その他")),
      VotingMetadataCopyError,
    );

    await assert.rejects(
      copyVotingMetadataFromActive(db, copy("old-active")),
      VotingMetadataCopyError,
    );
  } finally {
    await mf.dispose();
  }
});

test("does not overwrite destination voting assignments", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = await activeSetup(db);

    await prepare(db, "new-preparing", [videos[0]]);

    await db
      .prepare(
        `UPDATE video_collection_items
         SET prelim_rank = 99
         WHERE collection_id = 'new-preparing'`,
      )
      .run();

    const result = await copyVotingMetadataFromActive(db, copy("new-preparing"));

    assert.equal(result.copiedVideoCount, 0);

    const destination = await row(db, "new-preparing", videos[0].contentId);

    assert.equal(destination.prelim_rank, 99);
    assert.equal(destination.final_rank, null);
  } finally {
    await mf.dispose();
  }
});

test("rejects an active revision change before the copy transaction", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = await activeSetup(db);

    await prepare(db, "new-preparing", [videos[0]]);

    let changed = false;

    // BE3: Simulate publication occurring after source lookup.
    // BE3: コピー元の確認後に公開先のリビジョンが変わる状況を再現する。
    const interceptedDb = {
      prepare: (sql) => db.prepare(sql),

      async batch(statements) {
        changed = true;

        await publishVersionedCollection(db, {
          collectionId: "old-active",
          eventId: EVENT_ID,
          status: STATUS,
          expectedRevision: 1,
        });

        return db.batch(statements);
      },
    };

    await assert.rejects(
      copyVotingMetadataFromActive(interceptedDb, copy("new-preparing", 1)),
      VotingMetadataCopyError,
    );

    assert.equal(changed, true);

    const destination = await row(db, "new-preparing", videos[0].contentId);

    assert.equal(destination.prelim_rank, null);
    assert.equal(destination.final_rank, null);
  } finally {
    await mf.dispose();
  }
});

test("a later publication does not invalidate an already completed copy", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = await activeSetup(db);

    await prepare(db, "new-preparing", [videos[0]]);

    // BE3: Simulate a publication immediately after the copy commits.
    // BE3: コピーのコミット直後に公開処理が行われる状況を再現する。
    const interceptedDb = {
      prepare: (sql) => db.prepare(sql),

      async batch(statements) {
        const result = await db.batch(statements);

        await publishVersionedCollection(db, {
          collectionId: "old-active",
          eventId: EVENT_ID,
          status: STATUS,
          expectedRevision: 1,
        });

        return result;
      },
    };

    const result = await copyVotingMetadataFromActive(interceptedDb, copy("new-preparing", 1));

    assert.equal(result.copiedVideoCount, 1);
    assert.equal(result.activeRevision, 1);

    const destination = await row(db, "new-preparing", videos[0].contentId);

    assert.equal(destination.prelim_rank, 2);
    assert.equal(destination.final_rank, 8);

    // BE3: The later publication increments the active revision.
    // BE3: 後続の公開処理によって公開リビジョンが増加する。
    const active = await db
      .prepare(
        `SELECT revision
         FROM video_active_collections
         WHERE event_id = ?
           AND status = ?`,
      )
      .bind(EVENT_ID, STATUS)
      .first();

    assert.equal(active.revision, 2);
  } finally {
    await mf.dispose();
  }
});

test("accepts zero matching videos with a valid active revision", async () => {
  const { mf, db } = await createDatabase();

  try {
    await activeSetup(db);

    const newVideo = createTestVideo(100);

    await prepare(db, "new-preparing", [newVideo]);

    const result = await copyVotingMetadataFromActive(db, copy("new-preparing"));

    assert.equal(result.copiedVideoCount, 0);
    assert.equal(result.sourceCollectionId, "old-active");

    const destination = await row(db, "new-preparing", newVideo.contentId);

    assert.deepEqual(
      [
        destination.prelim_group_id,
        destination.final_group_id,
        destination.prelim_rank,
        destination.final_rank,
      ],
      [null, null, null, null],
    );
  } finally {
    await mf.dispose();
  }
});
