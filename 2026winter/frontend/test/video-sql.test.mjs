import assert from "node:assert/strict";
import test from "node:test";

import { buildVideoUpsert, buildVideoUpserts } from "../src/lib/d1/video-sql.ts";
import { validateVideoSyncPayload } from "../src/lib/d1/video-sync.ts";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

function validVideo(extra = {}) {
  const payload = validateVideoSyncPayload({
    status: "ルーキー",
    videos: [
      {
        video_id: "sm001",
        title: "Test Video",
        status: "ルーキー",
        ...extra,
      },
    ],
  });

  return payload.videos[0];
}

test("builds a parameterized video upsert", () => {
  const statement = buildVideoUpsert(validVideo({ view_count: 1000 }));

  assert.match(statement.sql, /INSERT INTO videos/);
  assert.match(statement.sql, /ON CONFLICT\(video_id\)/);
  assert.deepEqual(statement.params, ["sm001", "Test Video", "ルーキー", 1000]);
});

test("converts boolean values to SQLite integers", () => {
  const statement = buildVideoUpsert(validVideo({ excluded: true }));

  assert.equal(statement.params.at(-1), 1);
});

test("preserves grouping and ranking columns", () => {
  const statement = buildVideoUpsert(validVideo());

  assert.doesNotMatch(statement.sql, /prelim_group_id/);
  assert.doesNotMatch(statement.sql, /final_group_id/);
  assert.doesNotMatch(statement.sql, /prelim_rank/);
  assert.doesNotMatch(statement.sql, /final_rank/);
});

test("restores deleted videos", () => {
  const statement = buildVideoUpsert(validVideo());

  assert.match(statement.sql, /deleted = 0/);
});

test("does not interpolate metadata into SQL", () => {
  const title = "Test'; DROP TABLE videos; --";

  const statement = buildVideoUpsert(validVideo({ title }));

  assert.equal(statement.sql.includes(title), false);
  assert.equal(statement.params.includes(title), true);
});

test("builds multiple statements", () => {
  const statements = buildVideoUpserts([
    validVideo(),
    {
      ...validVideo(),
      video_id: "sm002",
    },
  ]);

  assert.equal(statements.length, 2);
  assert.equal(statements[1].params[0], "sm002");
});

function createTestDatabase() {
  const db = new DatabaseSync(":memory:");

  const migrationUrl = new URL("../../backend/migrations/0001_create_videos.sql", import.meta.url);

  db.exec(readFileSync(migrationUrl, "utf8"));
  return db;
}

test("executes upsert and preserves existing values", () => {
  const db = createTestDatabase();

  try {
    db.prepare(
      `INSERT INTO videos
        (video_id, title, status, view_count,
         prelim_group_id, prelim_rank, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run("sm001", "Original", "ルーキー", 500, 5, 2, 1);

    const statement = buildVideoUpsert(validVideo({ title: "Updated", excluded: false }));

    db.prepare(statement.sql).run(...statement.params);

    const result = db
      .prepare(
        `SELECT title, view_count, prelim_group_id,
                prelim_rank, deleted, excluded
         FROM videos WHERE video_id = ?`,
      )
      .get("sm001");

    assert.deepEqual(
      { ...result },
      {
        title: "Updated",
        view_count: 500,
        prelim_group_id: 5,
        prelim_rank: 2,
        deleted: 0,
        excluded: 0,
      },
    );
  } finally {
    db.close();
  }
});

test("executes upsert with SQL-like text safely", () => {
  const db = createTestDatabase();

  try {
    const title = "Test'; DROP TABLE videos; --";
    const statement = buildVideoUpsert(validVideo({ title }));

    db.prepare(statement.sql).run(...statement.params);

    const result = db.prepare("SELECT title FROM videos WHERE video_id = ?").get("sm001");

    assert.equal(result.title, title);

    const tables = db.prepare("SELECT name FROM sqlite_master WHERE name = 'videos'").all();

    assert.equal(tables.length, 1);
  } finally {
    db.close();
  }
});
