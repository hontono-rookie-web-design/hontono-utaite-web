import assert from "node:assert/strict";
import test from "node:test";

import {
  buildStagingUpsertStatements,
  MAX_INITIAL_COMMIT_VIDEOS,
  StagingStatementError,
} from "../src/lib/d1/video-staging-statements.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";
const STATUS = "ルーキー";

function createVideo(index, overrides = {}) {
  return {
    contentId: `sm${10000000 + index}`,
    title: `Video ${index}`,
    userId: 12345,
    userName: "Singer",
    startTime: "2026-12-01T12:00:00Z",
    description: "Description",
    lengthSeconds: 180,
    viewCounter: 1000,
    likeCounter: 10,
    commentCounter: 5,
    mylistCounter: 3,
    thumbnailUrl: "https://example.com/thumb.jpg",
    status: STATUS,
    excluded: false,
    ...overrides,
  };
}

function createSnapshot(videos) {
  return {
    verification: {
      runId: RUN_ID,
      status: STATUS,
      videoCount: videos.length,
      chunkCount: 1,
      videoIdsSha256: "a".repeat(64),
      stagingRevision: videos.length + 1,
    },
    videos,
  };
}

test("builds upserts from a verified staging snapshot", () => {
  const result = buildStagingUpsertStatements(createSnapshot([createVideo(1), createVideo(2)]));

  assert.equal(result.status, STATUS);
  assert.equal(result.videoCount, 2);
  assert.equal(result.upserts.length, 2);

  for (const statement of result.upserts) {
    assert.match(statement.sql, /INSERT INTO videos/);
    assert.match(statement.sql, /ON CONFLICT/);
    assert.match(statement.sql, /deleted = 0/);

    assert.doesNotMatch(statement.sql, /DELETE FROM/i);
  }
});

test("preserves omitted optional metadata", () => {
  const result = buildStagingUpsertStatements(
    createSnapshot([
      createVideo(1, {
        userId: null,
        userName: null,
        thumbnailUrl: null,
      }),
    ]),
  );

  const statement = result.upserts[0];

  assert.doesNotMatch(statement.sql, /\buser_id\b/);
  assert.doesNotMatch(statement.sql, /\buser_name\b/);
  assert.doesNotMatch(statement.sql, /\bthumbnail_url\b/);
});

test("does not update grouping or ranking columns", () => {
  const result = buildStagingUpsertStatements(createSnapshot([createVideo(1)]));

  const sql = result.upserts[0].sql;

  assert.doesNotMatch(sql, /\bprelim_group_id\b/);
  assert.doesNotMatch(sql, /\bfinal_group_id\b/);
  assert.doesNotMatch(sql, /\bprelim_rank\b/);
  assert.doesNotMatch(sql, /\bfinal_rank\b/);
});

test("rejects incomplete snapshots", () => {
  const snapshot = createSnapshot([createVideo(1)]);

  snapshot.verification.videoCount = 2;

  assert.throws(() => buildStagingUpsertStatements(snapshot), /count mismatch/);
});

test("rejects duplicate staged video IDs", () => {
  const snapshot = createSnapshot([createVideo(1), createVideo(1)]);

  assert.throws(() => buildStagingUpsertStatements(snapshot), /Duplicate staged video ID/);
});

test("rejects missing exclusion classifications", () => {
  const video = createVideo(1);
  delete video.excluded;

  assert.throws(
    () => buildStagingUpsertStatements(createSnapshot([video])),
    /exclusion classification/,
  );
});

test("rejects oversized atomic commits", () => {
  const videos = Array.from({ length: MAX_INITIAL_COMMIT_VIDEOS + 1 }, (_, index) =>
    createVideo(index),
  );

  assert.throws(() => buildStagingUpsertStatements(createSnapshot(videos)), StagingStatementError);
});

test("allows the initial commit size boundary", () => {
  const videos = Array.from({ length: MAX_INITIAL_COMMIT_VIDEOS }, (_, index) =>
    createVideo(index),
  );

  const result = buildStagingUpsertStatements(createSnapshot(videos));

  assert.equal(result.upserts.length, MAX_INITIAL_COMMIT_VIDEOS);
});
