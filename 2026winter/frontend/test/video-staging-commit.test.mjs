import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { buildVerifiedVideoSyncRegistration } from "../src/lib/d1/video-staging-commit.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";
const DIGEST = "a".repeat(64);

const MIGRATIONS = [
  "../../backend/migrations/0003_create_video_sync_runs.sql",
  "../../backend/migrations/0004_create_video_sync_staging.sql",
  "../../backend/migrations/0005_add_staging_video_index.sql",
  "../../backend/migrations/0006_add_staging_revision.sql",
  "../../backend/migrations/0007_add_sync_run_fingerprint.sql",
];

function createDatabase() {
  const db = new DatabaseSync(":memory:");

  db.exec("PRAGMA foreign_keys = ON");

  for (const path of MIGRATIONS) {
    const sql = readFileSync(new URL(path, import.meta.url), "utf8");

    // DatabaseSync.exec handles complete SQL scripts, including CREATE TRIGGER bodies.
    // DatabaseSync.exec は CREATE TRIGGER の本体を含む SQL スクリプト全体を処理できる。
    db.exec(sql);
  }

  return db;
}

function createVerification(overrides = {}) {
  return {
    runId: RUN_ID,
    status: "ルーキー",
    videoCount: 3,
    chunkCount: 2,
    videoIdsSha256: DIGEST,
    stagingRevision: 0,
    ...overrides,
  };
}

function insertStagingRun(db, state = "verified") {
  db.prepare(
    `
    INSERT INTO video_sync_staging_runs
      (
        run_id,
        status,
        source,
        collected_at,
        expected_video_count,
        expected_chunk_count,
        video_ids_sha256,
        state
      )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
  ).run(RUN_ID, "ルーキー", "niconico", "2026-12-26T12:00:00.000Z", 3, 2, DIGEST, state);
}

function register(db, verification = createVerification()) {
  const statement = buildVerifiedVideoSyncRegistration(verification);

  return db.prepare(statement.sql).run(...statement.params);
}

function completedCount(db) {
  return db.prepare("SELECT COUNT(*) AS count FROM video_sync_runs").get().count;
}

test("registers a verified collection with its fingerprint", () => {
  const db = createDatabase();

  try {
    insertStagingRun(db);

    register(db);

    const row = db
      .prepare(
        `SELECT
           run_id,
           status,
           video_ids_sha256,
           video_count
         FROM video_sync_runs`,
      )
      .get();

    assert.equal(row.run_id, RUN_ID);
    assert.equal(row.status, "ルーキー");
    assert.equal(row.video_ids_sha256, DIGEST);
    assert.equal(row.video_count, 3);
  } finally {
    db.close();
  }
});

test("rejects a pending collection", () => {
  const db = createDatabase();

  try {
    insertStagingRun(db, "pending");

    assert.throws(() => register(db), /NOT NULL|constraint/i);

    assert.equal(completedCount(db), 0);
  } finally {
    db.close();
  }
});

test("rejects a missing collection", () => {
  const db = createDatabase();

  try {
    assert.throws(() => register(db), /NOT NULL|constraint/i);

    assert.equal(completedCount(db), 0);
  } finally {
    db.close();
  }
});

test("rejects stale staging revisions", () => {
  const db = createDatabase();

  try {
    insertStagingRun(db);

    assert.throws(
      () => register(db, createVerification({ stagingRevision: 1 })),
      /NOT NULL|constraint/i,
    );

    assert.equal(completedCount(db), 0);
  } finally {
    db.close();
  }
});

test("rejects mismatched fingerprints", () => {
  const db = createDatabase();

  try {
    insertStagingRun(db);

    assert.throws(
      () =>
        register(
          db,
          createVerification({
            videoIdsSha256: "b".repeat(64),
          }),
        ),
      /NOT NULL|constraint/i,
    );

    assert.equal(completedCount(db), 0);
  } finally {
    db.close();
  }
});

test("rejects mismatched collection counts", () => {
  const db = createDatabase();

  try {
    insertStagingRun(db);

    assert.throws(
      () => register(db, createVerification({ videoCount: 4 })),
      /NOT NULL|constraint/i,
    );

    assert.equal(completedCount(db), 0);
  } finally {
    db.close();
  }
});

test("rejects mismatched chunk counts", () => {
  const db = createDatabase();

  try {
    insertStagingRun(db);

    assert.throws(
      () => register(db, createVerification({ chunkCount: 3 })),
      /NOT NULL|constraint/i,
    );

    assert.equal(completedCount(db), 0);
  } finally {
    db.close();
  }
});

test("rejects duplicate completed run registration", () => {
  const db = createDatabase();

  try {
    insertStagingRun(db);

    register(db);

    assert.throws(() => register(db), /UNIQUE|constraint/i);

    assert.equal(completedCount(db), 1);
  } finally {
    db.close();
  }
});

test("rejects malformed verification input", () => {
  assert.throws(
    () =>
      buildVerifiedVideoSyncRegistration(
        createVerification({
          videoIdsSha256: "invalid",
        }),
      ),
    /Invalid verified collection fingerprint/,
  );

  assert.throws(
    () => buildVerifiedVideoSyncRegistration(createVerification({ stagingRevision: -1 })),
    /Invalid verified staging revision/,
  );
});

test("builds parameterized registration SQL", () => {
  const statement = buildVerifiedVideoSyncRegistration(createVerification());

  assert.match(statement.sql, /INSERT INTO video_sync_runs/);
  assert.match(statement.sql, /video_sync_staging_runs/);
  assert.match(statement.sql, /state = 'verified'/);

  assert.equal(statement.params.length, 6);
  assert.equal(statement.params[0], 0);
  assert.equal(statement.params[4], RUN_ID);
  assert.equal(statement.params[5], RUN_ID);
});
