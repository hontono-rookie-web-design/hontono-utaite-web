import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { buildRevisionGuard } from "../src/lib/d1/video-revision.ts";

function createDatabase() {
  const db = new DatabaseSync(":memory:");

  db.exec(`
    CREATE TABLE video_sync_state (
      status TEXT PRIMARY KEY,
      revision INTEGER NOT NULL DEFAULT 0
        CHECK (revision >= 0),
      last_synced_at TEXT
    );

    CREATE TABLE test_writes (
      id TEXT PRIMARY KEY
    );

    INSERT INTO video_sync_state (status, revision)
    VALUES ('ルーキー', 5);
  `);

  return db;
}

function executeGuard(db, expectedRevision) {
  const statement = buildRevisionGuard("ルーキー", expectedRevision);

  db.prepare(statement.sql).run(...statement.params);
}

test("increments a matching revision", () => {
  const db = createDatabase();

  try {
    executeGuard(db, 5);

    const state = db
      .prepare("SELECT revision FROM video_sync_state WHERE status = ?")
      .get("ルーキー");

    assert.equal(state.revision, 6);
  } finally {
    db.close();
  }
});

test("rejects a stale revision", () => {
  const db = createDatabase();

  try {
    assert.throws(() => executeGuard(db, 4), /NOT NULL constraint failed/);

    const state = db
      .prepare("SELECT revision FROM video_sync_state WHERE status = ?")
      .get("ルーキー");

    assert.equal(state.revision, 5);
  } finally {
    db.close();
  }
});

test("rolls back earlier writes on revision conflict", () => {
  const db = createDatabase();

  try {
    db.exec("BEGIN");

    try {
      db.prepare("INSERT INTO test_writes (id) VALUES (?)").run("sm001");

      executeGuard(db, 4);
      db.exec("COMMIT");
    } catch {
      db.exec("ROLLBACK");
    }

    const writes = db.prepare("SELECT COUNT(*) AS count FROM test_writes").get();

    assert.equal(writes.count, 0);

    const state = db
      .prepare("SELECT revision FROM video_sync_state WHERE status = ?")
      .get("ルーキー");

    assert.equal(state.revision, 5);
  } finally {
    db.close();
  }
});

test("rejects invalid revision values", () => {
  assert.throws(() => buildRevisionGuard("ルーキー", -1), /Invalid synchronization revision/);

  assert.throws(() => buildRevisionGuard("ルーキー", 1.5), /Invalid synchronization revision/);

  assert.throws(
    () => buildRevisionGuard("ルーキー", Number.MAX_SAFE_INTEGER),
    /Synchronization revision overflow/,
  );
});

test("rejects an empty synchronization status", () => {
  assert.throws(() => buildRevisionGuard("  ", 5), /Invalid synchronization status/);
});
