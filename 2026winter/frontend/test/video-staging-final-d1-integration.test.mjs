import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const MIGRATIONS = [
  "0001_create_videos.sql",
  "0002_create_sync_state.sql",
  "0003_create_video_sync_runs.sql",
  "0004_create_video_sync_staging.sql",
  "0005_add_staging_video_index.sql",
  "0006_add_staging_revision.sql",
  "0007_add_sync_run_fingerprint.sql",
];

/**
 * Split our migration files without splitting the
 * semicolons inside CREATE TRIGGER bodies.
 *
 * Our current migrations put END; on its own line.
 * If that convention changes, update this helper.
 */
function splitMigration(sql) {
  const statements = [];
  let current = [];
  let inTrigger = false;

  for (const line of sql.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (/^CREATE\s+TRIGGER\b/i.test(trimmed)) {
      inTrigger = true;
    }

    current.push(line);

    const finished = inTrigger ? /^END\s*;\s*$/i.test(trimmed) : /;\s*$/.test(trimmed);

    if (!finished) {
      continue;
    }

    const statement = current.join("\n").trim();

    if (statement) {
      statements.push(statement);
    }

    current = [];
    inTrigger = false;
  }

  if (current.join("\n").trim()) {
    throw new Error("Incomplete SQL migration statement");
  }

  return statements;
}

async function createDatabase() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch() { return new Response('OK'); } }",
      compatibilityDate: "2026-12-25",
      d1Databases: {
        DB: "00000000-0000-4000-8000-000000000001",
      },
    }),
  );

  try {
    const db = await mf.getD1Database("DB");

    for (const filename of MIGRATIONS) {
      const sql = readFileSync(
        new URL(`../../backend/migrations/${filename}`, import.meta.url),
        "utf8",
      );

      for (const statement of splitMigration(sql)) {
        await db.prepare(statement).run();
      }
    }

    return { mf, db };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

test("loads all seven BE3 migrations into real D1", async () => {
  const { mf, db } = await createDatabase();

  try {
    const tables = await db
      .prepare(
        `SELECT name
         FROM sqlite_master
         WHERE type = 'table'`,
      )
      .all();

    const names = new Set(tables.results.map((row) => row.name));

    for (const expected of [
      "videos",
      "video_sync_state",
      "video_sync_runs",
      "video_sync_staging_runs",
      "video_sync_staging_chunks",
      "video_sync_staging_videos",
    ]) {
      assert.ok(names.has(expected), `Missing D1 table: ${expected}`);
    }
  } finally {
    await mf.dispose();
  }
});

test("loads staging protection triggers", async () => {
  const { mf, db } = await createDatabase();

  try {
    const result = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM sqlite_master
         WHERE type = 'trigger'
           AND tbl_name = ?`,
      )
      .bind("video_sync_staging_videos")
      .first();

    // At least one trigger must protect staged video
    // records from modification after verification.
    assert.ok(result.count >= 1);
  } finally {
    await mf.dispose();
  }
});

test("loads completed-run fingerprint columns", async () => {
  const { mf, db } = await createDatabase();

  try {
    const result = await db.prepare("PRAGMA table_info(video_sync_runs)").all();

    const columns = new Set(result.results.map((row) => row.name));

    assert.ok(columns.has("video_ids_sha256"));
    assert.ok(columns.has("video_count"));
  } finally {
    await mf.dispose();
  }
});
