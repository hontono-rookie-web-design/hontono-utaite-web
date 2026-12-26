import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { buildRevisionGuards } from "../src/lib/d1/video-revision-batch.ts";

function createDatabase(withState = true) {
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
  `);

  if (withState) {
    db.prepare("INSERT INTO video_sync_state (status, revision) VALUES (?, ?)").run("ルーキー", 5);
  }

  return db;
}

function executeGuards(db, expectedRevision) {
  const statements = buildRevisionGuards("ルーキー", expectedRevision);

  for (const statement of statements) {
    db.prepare(statement.sql).run(...statement.params);
  }
}

function runTransaction(db, expectedRevision) {
  db.exec("BEGIN");

  try {
    executeGuards(db, expectedRevision);

    db.prepare("INSERT INTO test_writes (id) VALUES (?)").run("sm001");

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

test("allows a matching revision", () => {
  const db = createDatabase();

  try {
    runTransaction(db, 5);

    const state = db
      .prepare("SELECT revision FROM video_sync_state WHERE status = ?")
      .get("ルーキー");

    assert.equal(state.revision, 6);

    const writes = db.prepare("SELECT COUNT(*) AS count FROM test_writes").get();

    assert.equal(writes.count, 1);
  } finally {
    db.close();
  }
});

test("rejects missing synchronization state", () => {
  const db = createDatabase(false);

  try {
    assert.throws(() => runTransaction(db, 0), /NOT NULL constraint failed/);

    const writes = db.prepare("SELECT COUNT(*) AS count FROM test_writes").get();

    assert.equal(writes.count, 0);
  } finally {
    db.close();
  }
});

test("rejects a stale revision without writing", () => {
  const db = createDatabase();

  try {
    assert.throws(() => runTransaction(db, 4), /NOT NULL constraint failed/);

    const state = db
      .prepare("SELECT revision FROM video_sync_state WHERE status = ?")
      .get("ルーキー");

    assert.equal(state.revision, 5);

    const writes = db.prepare("SELECT COUNT(*) AS count FROM test_writes").get();

    assert.equal(writes.count, 0);
  } finally {
    db.close();
  }
});

test("does not modify other categories", () => {
  const db = createDatabase();

  try {
    db.prepare("INSERT INTO video_sync_state (status, revision) VALUES (?, ?)").run("その他", 9);

    runTransaction(db, 5);

    const other = db
      .prepare("SELECT revision FROM video_sync_state WHERE status = ?")
      .get("その他");

    assert.equal(other.revision, 9);
  } finally {
    db.close();
  }
});

test("rejects invalid revisions before SQL execution", () => {
  assert.throws(() => buildRevisionGuards("ルーキー", -1), /Invalid synchronization revision/);
});
