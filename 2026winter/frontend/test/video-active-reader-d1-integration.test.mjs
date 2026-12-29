/**
 * BE3: Test the published versioned D1 video reader.
 * BE3: 公開済みバージョン付き D1 動画リーダーを検証する。
 *
 * Uses isolated local Miniflare D1.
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

import { publishVersionedCollection } from "../src/lib/d1/video-collection-publication.ts";

import { fetchActiveVideosD1 } from "../src/lib/d1/video-active-reader.ts";

async function prepare(db, collectionId, videos, eventId = EVENT_ID) {
  await registerVersionedCollection(db, {
    collectionId,
    eventId,
    status: STATUS,
    expectedVideoCount: videos.length,
  });

  await appendVersionedVideoBatch(db, collectionId, videos);
}

async function finalize(db, collectionId, videos, eventId = EVENT_ID) {
  const runId = await seedVerifiedStaging(db, videos);

  await finalizeVersionedCollection(db, {
    collectionId,
    eventId,
    runId,
  });
}

async function publish(db, collectionId, eventId = EVENT_ID) {
  await publishVersionedCollection(db, {
    collectionId,
    eventId,
    status: STATUS,
    expectedRevision: null,
  });
}

test("reads only published videos and preserves the sheet data contract", async () => {
  const { mf, db } = await createDatabase();

  try {
    const visible = createTestVideo(1);
    const excluded = {
      ...createTestVideo(2),
      excluded: true,
    };
    const unassigned = createTestVideo(3);

    const videos = [visible, excluded, unassigned];

    await prepare(db, "published-version", videos);

    // BE3: Voting metadata remains separate from Niconico data.
    // BE3: 投票メタデータはニコニコ動画データと分離して管理する。
    await db
      .prepare(
        `UPDATE video_collection_items
         SET prelim_group_id = 2,
             prelim_rank = 1,
             final_group_id = 4,
             final_rank = 3
         WHERE collection_id = ?
           AND video_id = ?`,
      )
      .bind("published-version", visible.contentId)
      .run();

    await finalize(db, "published-version", videos);

    // BE3: Ready but unpublished versions remain invisible.
    // BE3: 準備完了済みでも未公開の版は表示しない。
    assert.deepEqual(await fetchActiveVideosD1(db, EVENT_ID, STATUS), []);

    await publish(db, "published-version");

    const result = await fetchActiveVideosD1(db, EVENT_ID, STATUS);

    assert.deepEqual(
      result.map((video) => video.videoId),
      [visible.contentId, unassigned.contentId],
    );

    assert.equal(result[0].title, visible.title);
    assert.equal(result[0].creator, visible.userName);
    assert.equal(result[0].creatorId, String(visible.userId));
    assert.equal(result[0].publishedAt, visible.startTime);

    assert.equal(result[0].group, undefined);
    assert.equal(result[0].rank, undefined);

    const prelim = await fetchActiveVideosD1(db, EVENT_ID, STATUS, {
      group_id: "prelim_group_id",
      rank: "prelim_rank",
    });

    assert.equal(prelim[0].group, 2);
    assert.equal(prelim[0].rank, 1);
    assert.equal(prelim[1].group, undefined);
    assert.equal(prelim[1].rank, undefined);

    const finals = await fetchActiveVideosD1(db, EVENT_ID, STATUS, {
      group_id: "final_group_id",
      rank: "final_rank",
    });

    assert.equal(finals[0].group, 4);
    assert.equal(finals[0].rank, 3);
  } finally {
    await mf.dispose();
  }
});

test("isolates active collections by event and status", async () => {
  const { mf, db } = await createDatabase();

  try {
    const winterVideo = createTestVideo(10);
    const summerVideo = createTestVideo(20);

    await prepare(db, "winter-version", [winterVideo]);
    await finalize(db, "winter-version", [winterVideo]);
    await publish(db, "winter-version");

    await prepare(db, "summer-version", [summerVideo], "2026summer");

    await finalize(db, "summer-version", [summerVideo], "2026summer");

    await publish(db, "summer-version", "2026summer");

    const winter = await fetchActiveVideosD1(db, EVENT_ID, STATUS);

    const summer = await fetchActiveVideosD1(db, "2026summer", STATUS);

    assert.deepEqual(
      winter.map((video) => video.videoId),
      [winterVideo.contentId],
    );

    assert.deepEqual(
      summer.map((video) => video.videoId),
      [summerVideo.contentId],
    );

    assert.deepEqual(await fetchActiveVideosD1(db, EVENT_ID, "その他"), []);
  } finally {
    await mf.dispose();
  }
});

test("rejects invalid event identifiers and voting stages", async () => {
  const { mf, db } = await createDatabase();

  try {
    await assert.rejects(fetchActiveVideosD1(db, "", STATUS), /Invalid event ID/);

    await assert.rejects(fetchActiveVideosD1(db, EVENT_ID, ""), /Invalid event ID/);

    await assert.rejects(
      fetchActiveVideosD1(db, EVENT_ID, STATUS, {
        group_id: "video_id",
        rank: "prelim_rank",
      }),
      /Unsupported voting stage/,
    );
  } finally {
    await mf.dispose();
  }
});

test("switches the reader to the newly published collection", async () => {
  const { mf, db } = await createDatabase();

  try {
    const oldVideo = createTestVideo(30);
    const newVideo = createTestVideo(40);

    await prepare(db, "version-a", [oldVideo]);
    await finalize(db, "version-a", [oldVideo]);
    await publish(db, "version-a");

    await prepare(db, "version-b", [newVideo]);
    await finalize(db, "version-b", [newVideo]);

    // BE3: Publishing another ready version changes the active view.
    // BE3: 別の準備完了済み版を公開すると表示対象が切り替わる。
    await publishVersionedCollection(db, {
      collectionId: "version-b",
      eventId: EVENT_ID,
      status: STATUS,
      expectedRevision: 1,
    });

    const current = await fetchActiveVideosD1(db, EVENT_ID, STATUS);

    assert.deepEqual(
      current.map((video) => video.videoId),
      [newVideo.contentId],
    );

    // BE3: Rolling back restores the old visible collection.
    // BE3: ロールバックにより以前の公開内容を復元する。
    await publishVersionedCollection(db, {
      collectionId: "version-a",
      eventId: EVENT_ID,
      status: STATUS,
      expectedRevision: 2,
    });

    const restored = await fetchActiveVideosD1(db, EVENT_ID, STATUS);

    assert.deepEqual(
      restored.map((video) => video.videoId),
      [oldVideo.contentId],
    );
  } finally {
    await mf.dispose();
  }
});
