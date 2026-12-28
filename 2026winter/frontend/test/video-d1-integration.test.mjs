import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

import { buildVideoSyncPlan } from "../src/lib/d1/video-plan.ts";
import { executeVideoSyncPlan } from "../src/lib/d1/video-executor.ts";
import { runCollectedVideoSync } from "../src/lib/d1/video-sync-service.ts";
import { validateVideoSyncRequest } from "../src/lib/d1/video-sync-contract.ts";
import { executeRegisteredVideoSyncPlan } from "../src/lib/d1/video-executor.ts";

const migrations = [
  "../../backend/migrations/0001_create_videos.sql",
  "../../backend/migrations/0002_create_sync_state.sql",
  "../../backend/migrations/0003_create_video_sync_runs.sql",
];

async function createTestDatabase() {
  // Create an isolated local D1 database for this test.
  // このテスト専用の独立したローカル D1 データベースを作成する。
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: `
        export default {
          async fetch() {
            return new Response("BE3 integration test");
          },
        };
      `,
      compatibilityDate: "2026-12-25",
      d1Databases: {
        DB: "00000000-0000-4000-8000-000000000617",
      },
    }),
  );

  try {
    const db = await mf.getD1Database("DB");

    // Apply the actual BE3 migrations.
    // 実際の BE3 マイグレーションを適用する。
    for (const filename of migrations) {
      const sql = readFileSync(new URL(filename, import.meta.url), "utf8").replace(/^\uFEFF/, "");

      // Remove full-line comments and join multiline SQL.
      // コメントだけの行を除き、複数行の SQL を連結する。
      // D1's exec() cannot directly process these migrations.
      // D1 の exec() ではこれらのマイグレーションを直接処理できない。
      const cleanedSql = sql
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith("--"))
        .join(" ");

      // Our current migrations use ordinary CREATE statements.
      // 現在のマイグレーションでは通常の CREATE 文を使用している。
      // This is not intended as a general-purpose SQL parser.
      // 汎用 SQL パーサーとしての使用は想定していない。
      const statements = cleanedSql
        .split(";")
        .map((statement) => statement.trim())
        .filter(Boolean);

      if (statements.length === 0) {
        throw new Error(`Empty migration: ${filename}`);
      }

      // Apply each migration atomically.
      // 各マイグレーションをアトミックに適用する。
      await db.batch(statements.map((statement) => db.prepare(statement)));
    }

    return { db, mf };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

function collection() {
  return async () => ({
    complete: true,
    payload: {
      status: "ルーキー",
      videos: [
        {
          video_id: "sm001",
          title: "Integration test video",
          status: "ルーキー",
        },
      ],
    },
  });
}

const TEST_RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";

function registeredRequest(runId = TEST_RUN_ID) {
  return validateVideoSyncRequest({
    schemaVersion: 1,
    source: "niconico",
    runId,
    collectedAt: "2026-12-26T12:00:00.000Z",
    videoCount: 1,
    payload: {
      status: "ルーキー",
      videos: [
        {
          video_id: "sm001",
          title: "Registered integration test video",
          status: "ルーキー",
        },
      ],
    },
  });
}

async function countRegisteredRuns(db) {
  const row = await db.prepare("SELECT COUNT(*) AS count FROM video_sync_runs").first();

  return row.count;
}

async function seedRevision(db, revision = 5) {
  await db
    .prepare(
      `INSERT INTO video_sync_state
       (status, revision) VALUES (?, ?)`,
    )
    .bind("ルーキー", revision)
    .run();
}

async function readRevision(db) {
  const row = await db
    .prepare(
      `SELECT revision FROM video_sync_state
       WHERE status = ?`,
    )
    .bind("ルーキー")
    .first();

  return row?.revision;
}

async function readVideo(db) {
  return db
    .prepare(
      `SELECT video_id, title, deleted
       FROM videos
       WHERE video_id = ?`,
    )
    .bind("sm001")
    .first();
}

// ------------------------------------------------------------
// Complete synchronization
// 同期処理全体
// ------------------------------------------------------------

test("runs the complete sync service against local D1", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await seedRevision(db);

    const result = await runCollectedVideoSync(db, collection());

    assert.equal(result.upsertCount, 1);
    assert.equal(result.newRevision, 6);

    assert.equal(await readRevision(db), 6);

    const video = await readVideo(db);

    assert.ok(video);
    assert.equal(video.video_id, "sm001");
    assert.equal(video.title, "Integration test video");
    assert.equal(video.deleted, 0);
  } finally {
    await mf.dispose();
  }
});

// ------------------------------------------------------------
// Stale revision protection
// 古いリビジョンによる更新の防止
// ------------------------------------------------------------

test("rejects a stale plan without modifying videos", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await seedRevision(db);

    const snapshot = await collection()();

    const plan = await buildVideoSyncPlan(db, snapshot.payload, { fetchComplete: true });

    // Simulate another synchronization advancing the revision.
    // 別の同期処理がリビジョンを進める状況を再現する。
    await db
      .prepare(
        `UPDATE video_sync_state
         SET revision = 6
         WHERE status = ?`,
      )
      .bind("ルーキー")
      .run();

    // The stale plan must fail without inserting the video.
    // 古い計画の実行は動画を挿入せずに失敗すること。
    await assert.rejects(executeVideoSyncPlan(db, plan), /NOT NULL|constraint/i);

    assert.equal(await readRevision(db), 6);
    assert.equal(await readVideo(db), null);
  } finally {
    await mf.dispose();
  }
});

// ------------------------------------------------------------
// Missing synchronization state protection
// 同期状態が存在しない場合の保護
// ------------------------------------------------------------

test("rejects missing state without modifying videos", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await seedRevision(db);

    const snapshot = await collection()();

    const plan = await buildVideoSyncPlan(db, snapshot.payload, { fetchComplete: true });

    // Simulate removal of the state row after planning.
    // 計画作成後に同期状態の行が削除される状況を再現する。
    await db
      .prepare(
        `DELETE FROM video_sync_state
         WHERE status = ?`,
      )
      .bind("ルーキー")
      .run();

    // The missing-state guard must prevent video writes.
    // 同期状態の欠落を検出するガードが動画の書き込みを防ぐこと。
    await assert.rejects(executeVideoSyncPlan(db, plan), /NOT NULL|constraint/i);

    assert.equal(await readRevision(db), undefined);
    assert.equal(await readVideo(db), null);
  } finally {
    await mf.dispose();
  }
});

test("registers a run and synchronizes videos atomically", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await seedRevision(db);

    const request = registeredRequest();

    const plan = await buildVideoSyncPlan(db, request.payload, { fetchComplete: true });

    const result = await executeRegisteredVideoSyncPlan(db, plan, request);

    assert.equal(result.newRevision, 6);
    assert.equal(await readRevision(db), 6);
    assert.equal(await countRegisteredRuns(db), 1);

    const video = await readVideo(db);

    assert.ok(video);
    assert.equal(video.title, "Registered integration test video");
  } finally {
    await mf.dispose();
  }
});

test("rejects a duplicate run without changing videos or revision", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await seedRevision(db);

    const request = registeredRequest();

    const firstPlan = await buildVideoSyncPlan(db, request.payload, { fetchComplete: true });

    await executeRegisteredVideoSyncPlan(db, firstPlan, request);

    assert.equal(await readRevision(db), 6);

    // Create a fresh plan, but reuse the original run ID.
    // 元の実行 ID を再利用して新しい計画を作成する。
    // The duplicate must fail even with the current revision.
    // 現在のリビジョンでも実行 ID が重複していれば失敗すること。
    const secondPlan = await buildVideoSyncPlan(db, request.payload, { fetchComplete: true });

    await assert.rejects(
      executeRegisteredVideoSyncPlan(db, secondPlan, request),
      /UNIQUE|constraint/i,
    );

    assert.equal(await readRevision(db), 6);
    assert.equal(await countRegisteredRuns(db), 1);

    const video = await readVideo(db);

    assert.equal(video.title, "Registered integration test video");
  } finally {
    await mf.dispose();
  }
});

test("rolls back run registration when revision guard fails", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await seedRevision(db);

    const request = registeredRequest("d4976aa3-786f-43d9-a80c-ea1c4050b9a7");

    const plan = await buildVideoSyncPlan(db, request.payload, { fetchComplete: true });

    // Simulate another synchronization changing the revision.
    // 別の同期処理がリビジョンを変更する状況を再現する。
    await db
      .prepare(
        `UPDATE video_sync_state
         SET revision = 6
         WHERE status = ?`,
      )
      .bind("ルーキー")
      .run();

    await assert.rejects(executeRegisteredVideoSyncPlan(db, plan, request), /NOT NULL|constraint/i);

    // Registration must also be rolled back.
    // 実行登録もロールバックされること。
    assert.equal(await countRegisteredRuns(db), 0);
    assert.equal(await readRevision(db), 6);
    assert.equal(await readVideo(db), null);
  } finally {
    await mf.dispose();
  }
});
