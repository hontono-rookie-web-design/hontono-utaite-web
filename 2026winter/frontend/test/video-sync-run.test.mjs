import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { validateVideoSyncRequest } from "../src/lib/d1/video-sync-contract.ts";
import { buildVideoSyncRunRegistration } from "../src/lib/d1/video-sync-run.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";

function createRequest() {
  return validateVideoSyncRequest({
    schemaVersion: 1,
    source: "niconico",
    runId: RUN_ID,
    collectedAt: "2026-12-26T12:00:00.000Z",
    videoCount: 1,
    payload: {
      status: "ルーキー",
      videos: [
        {
          video_id: "sm001",
          title: "Test video",
          status: "ルーキー",
        },
      ],
    },
  });
}

function createDatabase() {
  const db = new DatabaseSync(":memory:");

  db.exec(`
    CREATE TABLE video_sync_runs (
      run_id TEXT PRIMARY KEY NOT NULL,
      status TEXT NOT NULL,
      source TEXT NOT NULL
        CHECK (source = 'niconico'),
      collected_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE test_writes (
      id TEXT PRIMARY KEY
    );
  `);

  return db;
}

function registerRun(db, request = createRequest()) {
  const statement = buildVideoSyncRunRegistration(request);

  db.prepare(statement.sql).run(...statement.params);
}

test("builds parameterized registration SQL", () => {
  const statement = buildVideoSyncRunRegistration(createRequest());

  assert.match(statement.sql, /INSERT INTO video_sync_runs/);

  assert.match(statement.sql, /VALUES \(\?, \?, \?, \?\)/);

  assert.deepEqual(statement.params, [RUN_ID, "ルーキー", "niconico", "2026-12-26T12:00:00.000Z"]);
});

test("registers a new synchronization run", () => {
  const db = createDatabase();

  try {
    registerRun(db);

    const result = db
      .prepare("SELECT status, source FROM video_sync_runs WHERE run_id = ?")
      .get(RUN_ID);

    assert.equal(result.status, "ルーキー");
    assert.equal(result.source, "niconico");
  } finally {
    db.close();
  }
});

test("rejects duplicate run IDs", () => {
  const db = createDatabase();

  try {
    registerRun(db);

    assert.throws(() => registerRun(db), /UNIQUE constraint failed/);

    const result = db.prepare("SELECT COUNT(*) AS count FROM video_sync_runs").get();

    assert.equal(result.count, 1);
  } finally {
    db.close();
  }
});

test("rolls back registration when a later write fails", () => {
  const db = createDatabase();

  try {
    db.exec("BEGIN");

    try {
      registerRun(db);

      // Deliberately violate the source constraint.
      // 意図的に source の制約に違反する。
      db.prepare(
        `INSERT INTO video_sync_runs
          (run_id, status, source, collected_at)
         VALUES (?, ?, ?, ?)`,
      ).run(
        "d4976aa3-786f-43d9-a80c-ea1c4050b9a7",
        "ルーキー",
        "invalid",
        "2026-12-26T12:00:00.000Z",
      );

      db.exec("COMMIT");
      assert.fail("The transaction should have failed");
    } catch (error) {
      db.exec("ROLLBACK");

      assert.match(String(error), /CHECK constraint failed/);
    }

    const result = db.prepare("SELECT COUNT(*) AS count FROM video_sync_runs").get();

    assert.equal(result.count, 0);
  } finally {
    db.close();
  }
});

test("does not execute SQL during statement generation", () => {
  const statement = buildVideoSyncRunRegistration(createRequest());

  assert.equal(typeof statement.sql, "string");
  assert.equal(statement.params.length, 4);
});
