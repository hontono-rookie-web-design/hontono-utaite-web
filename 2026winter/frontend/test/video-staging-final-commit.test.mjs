import assert from "node:assert/strict";
import test from "node:test";

import {
  buildStagingCommittedTransition,
  buildStagingFinalCommitBatch,
  StagingFinalCommitError,
} from "../src/lib/d1/video-staging-final-commit.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";
const STATUS = "ルーキー";
const DIGEST = "a".repeat(64);

function createVideo(index) {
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
  };
}

function createSnapshot(count = 2) {
  const videos = Array.from({ length: count }, (_, index) => createVideo(index));

  return {
    verification: {
      runId: RUN_ID,
      status: STATUS,
      videoCount: count,
      chunkCount: 1,
      videoIdsSha256: DIGEST,
      stagingRevision: count + 1,
    },
    videos,
  };
}

test("assembles a complete final commit batch", () => {
  const result = buildStagingFinalCommitBatch(createSnapshot(), 5);

  assert.equal(result.runId, RUN_ID);
  assert.equal(result.status, STATUS);
  assert.equal(result.videoCount, 2);
  assert.equal(result.expectedRevision, 5);

  assert.ok(result.statements.length >= 5);
});

test("registers the run before revision guards and upserts", () => {
  const result = buildStagingFinalCommitBatch(createSnapshot(), 5);

  const sql = result.statements.map((statement) => statement.sql);

  assert.match(sql[0], /INSERT INTO video_sync_runs/);

  const firstUpsert = sql.findIndex((statement) => /INSERT INTO videos\b/i.test(statement));

  assert.ok(firstUpsert > 1);

  const precedingStatements = sql.slice(1, firstUpsert);

  assert.ok(precedingStatements.length > 0);

  assert.ok(precedingStatements.every((statement) => /video_sync_state/i.test(statement)));
});

test("marks staging committed only after video upserts", () => {
  const result = buildStagingFinalCommitBatch(createSnapshot(), 5);

  const statements = result.statements;

  const last = statements.at(-1);

  assert.match(last.sql, /UPDATE video_sync_staging_runs/);

  assert.match(last.sql, /THEN 'committed'/);

  const videoUpserts = statements.filter((statement) =>
    /INSERT INTO videos\b/i.test(statement.sql),
  );

  assert.equal(videoUpserts.length, 2);
});

test("uses a fail-closed staging transition", () => {
  const statement = buildStagingCommittedTransition(createSnapshot());

  assert.match(statement.sql, /state = 'verified'/);

  assert.match(statement.sql, /staging_revision = \?/);

  assert.match(statement.sql, /expected_video_count = \?/);

  assert.match(statement.sql, /expected_chunk_count = \?/);

  assert.match(statement.sql, /video_ids_sha256 = \?/);

  assert.match(statement.sql, /__invalid_staging_transition__/);

  assert.deepEqual(statement.params, [3, 2, 1, DIGEST, RUN_ID]);
});

test("does not generate deletion statements", () => {
  const result = buildStagingFinalCommitBatch(createSnapshot(), 5);

  for (const statement of result.statements) {
    assert.doesNotMatch(statement.sql, /\bDELETE\s+FROM\b/i);
  }
});

test("rejects invalid synchronization revisions", () => {
  for (const revision of [-1, 1.5, NaN]) {
    assert.throws(
      () => buildStagingFinalCommitBatch(createSnapshot(), revision),
      StagingFinalCommitError,
    );
  }
});

test("rejects incomplete staged collections", () => {
  const snapshot = createSnapshot();

  snapshot.verification.videoCount = 3;

  assert.throws(() => buildStagingFinalCommitBatch(snapshot, 5), /count mismatch/);
});

test("rejects malformed staging fingerprints", () => {
  const snapshot = createSnapshot();

  snapshot.verification.videoIdsSha256 = "invalid";

  assert.throws(
    () => buildStagingFinalCommitBatch(snapshot, 5),
    /Invalid verified collection fingerprint/,
  );
});

test("builds statements without database access", () => {
  const result = buildStagingFinalCommitBatch(createSnapshot(3), 0);

  const videoStatements = result.statements.filter((statement) =>
    /INSERT INTO videos\b/i.test(statement.sql),
  );

  assert.equal(videoStatements.length, 3);

  assert.ok(
    result.statements.every(
      (statement) => typeof statement.sql === "string" && Array.isArray(statement.params),
    ),
  );
});
