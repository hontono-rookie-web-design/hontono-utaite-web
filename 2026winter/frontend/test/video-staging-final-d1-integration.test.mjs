import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { delimiter } from "node:path";

import { Miniflare, convertV4MiniflareOptions } from "miniflare";

import { stageVideoChunk } from "../src/lib/d1/video-staging.ts";

import { markStagedCollectionVerified } from "../src/lib/d1/video-staging-transition.ts";

import { loadVerifiedStagingSnapshot } from "../src/lib/d1/video-staging-snapshot.ts";

import { buildStagingFinalCommitBatch } from "../src/lib/d1/video-staging-final-commit.ts";

import { executeFinalStagingSync } from "../src/lib/d1/video-staging-final-executor.ts";

import { buildVerifiedVideoSyncRegistration } from "../src/lib/d1/video-staging-commit.ts";

import { buildValidatedStagingPayloads } from "../src/lib/d1/video-staging-payload.ts";

import { buildVideoUpserts } from "../src/lib/d1/video-sql.ts";

import { buildRevisionGuards } from "../src/lib/d1/video-revision-batch.ts";

import { buildStagingCommittedTransition } from "../src/lib/d1/video-staging-final-commit.ts";

import { handleVideoSyncHttpRequest } from "../src/lib/d1/video-sync-http.ts";
import { createFinalStagingHttpExecution } from "../src/lib/d1/video-sync-http-execution.ts";

import { createHash } from "node:crypto";

import { uploadStagingCollection } from "../src/lib/d1/video-staging-upload-coordinator.ts";

import { registerStagingCollection } from "../src/lib/d1/video-staging-registration-retry.ts";

import { uploadStagingChunk } from "../src/lib/d1/video-staging-retry.ts";

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const MIGRATIONS = [
  "0001_create_videos.sql",
  "0002_create_sync_state.sql",
  "0003_create_video_sync_runs.sql",
  "0004_create_video_sync_staging.sql",
  "0005_add_staging_video_index.sql",
  "0006_add_staging_revision.sql",
  "0007_add_sync_run_fingerprint.sql",
  "0008_safe_staging_run_cleanup.sql",
];

/**
 * Split our migration files without splitting the semicolons inside CREATE TRIGGER bodies.
 * CREATE TRIGGER 本体内のセミコロンでは区切らずにマイグレーションファイルを分割する。
 *
 * Our current migrations put END; on its own line.
 * 現在のマイグレーションでは END; を単独の行に記述する。
 * If that convention changes, update this helper.
 * この規約が変わったら、このヘルパーを更新すること。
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

test("loads all eight BE3 migrations into real D1", async () => {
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

    // At least one trigger must protect staged video records from modification after verification.
    // 検証後のステージング済み動画レコードの変更を防ぐトリガーが少なくとも一つ必要。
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

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";
const STATUS = "ルーキー";
const COLLECTED_AT = "2026-12-26T12:00:00.000Z";

function createVideo(index) {
  return {
    contentId: `sm${10000000 + index}`,
    title: `Video ${index}`,
    userId: 12345,
    userName: "Test Singer",
    startTime: COLLECTED_AT,
    description: "Test description",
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

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

  return Buffer.from(digest).toString("hex");
}

/**
 * Create a real staging run and synchronization state.
 * 実際のステージング実行記録と同期状態を作成する。
 *
 * These are initial test fixtures, not synchronization operations.
 * これらはテストの初期データであり、同期操作ではない。
 */
async function createFinalCommitFixtures(db, videos) {
  const ids = videos.map((video) => video.contentId).sort();

  const fingerprint = await sha256(JSON.stringify(ids));

  await db
    .prepare(
      `INSERT INTO video_sync_state
         (status, revision)
       VALUES (?, ?)`,
    )
    .bind(STATUS, 0)
    .run();

  await db
    .prepare(
      `INSERT INTO video_sync_staging_runs
         (
           run_id,
           status,
           source,
           collected_at,
           expected_video_count,
           expected_chunk_count,
           video_ids_sha256
         )
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(RUN_ID, STATUS, "niconico", COLLECTED_AT, videos.length, 1, fingerprint)
    .run();

  await stageVideoChunk(db, {
    runId: RUN_ID,
    chunkIndex: 0,
    videos,
  });

  const verified = await markStagedCollectionVerified(db, RUN_ID);

  assert.equal(verified.state, "verified");

  return fingerprint;
}

test("atomically commits a verified staging collection", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = [createVideo(1), createVideo(2)];

    const fingerprint = await createFinalCommitFixtures(db, videos);

    // Load the snapshot from real verified D1 data.
    // D1 の実際の検証済みデータからスナップショットを読み込む。
    // Do not construct a trusted snapshot manually.
    // 信頼済みのスナップショットを手動で構築しないこと。
    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    assert.equal(snapshot.verification.videoCount, 2);

    // Build all synchronization statements before submitting any database writes.
    // データベースへの書き込みを要求する前に同期用の SQL 文をすべて構築する。
    const commit = buildStagingFinalCommitBatch(snapshot, 0);

    assert.equal(commit.runId, RUN_ID);
    assert.equal(commit.videoCount, 2);

    const prepared = commit.statements.map(({ sql, params }) => db.prepare(sql).bind(...params));

    // All final synchronization changes occur in this ONE atomic D1 batch.
    // 最終同期の変更はすべてこの一つのアトミックな D1 バッチで行う。
    await db.batch(prepared);

    // 1. Videos were inserted successfully.
    // 1. 動画が正常に挿入された。
    const storedVideos = await db
      .prepare(
        `SELECT video_id, title, status, deleted
         FROM videos
         ORDER BY video_id`,
      )
      .all();

    assert.equal(storedVideos.results.length, 2);

    assert.deepEqual(
      storedVideos.results.map((video) => video.video_id),
      ["sm10000001", "sm10000002"],
    );

    for (const video of storedVideos.results) {
      assert.equal(video.status, STATUS);
      assert.equal(video.deleted, 0);
    }

    // 2. Synchronization revision advanced once.
    // 2. 同期リビジョンが 1 回だけ進んだ。
    const syncState = await db
      .prepare(
        `SELECT revision
         FROM video_sync_state
         WHERE status = ?`,
      )
      .bind(STATUS)
      .first();

    assert.equal(syncState.revision, 1);

    // 3. The completed run has the matching collection fingerprint and count.
    // 3. 完了済み実行のフィンガープリントと件数が収集データと一致する。
    const completed = await db
      .prepare(
        `SELECT
           run_id,
           status,
           source,
           video_ids_sha256,
           video_count
         FROM video_sync_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.ok(completed);
    assert.equal(completed.run_id, RUN_ID);
    assert.equal(completed.status, STATUS);
    assert.equal(completed.source, "niconico");
    assert.equal(completed.video_ids_sha256, fingerprint);
    assert.equal(completed.video_count, 2);

    // 4. The verified staging collection has transitioned to committed.
    // 4. 検証済みのステージングデータが committed に遷移した。
    const stagingRun = await db
      .prepare(
        `SELECT state, staging_revision
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(stagingRun.state, "committed");
    assert.equal(stagingRun.staging_revision, snapshot.verification.stagingRevision);

    // 5. The completed run was registered once.
    // 5. 完了済み実行が 1 回だけ登録された。
    const runCount = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM video_sync_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(runCount.count, 1);
  } finally {
    await mf.dispose();
  }
});

/**
 * Capture the database state that must remain unchanged whenever the final commit fails.
 * 最終コミット失敗時に変わってはならないデータベースの状態を記録する。
 */
async function readFinalCommitState(db) {
  const videos = await db
    .prepare(
      `SELECT *
       FROM videos
       ORDER BY video_id`,
    )
    .all();

  const syncState = await db
    .prepare(
      `SELECT *
       FROM video_sync_state
       ORDER BY status`,
    )
    .all();

  const completedRuns = await db
    .prepare(
      `SELECT *
       FROM video_sync_runs
       ORDER BY run_id`,
    )
    .all();

  const stagingRuns = await db
    .prepare(
      `SELECT *
       FROM video_sync_staging_runs
       ORDER BY run_id`,
    )
    .all();

  return {
    videos: videos.results,
    syncState: syncState.results,
    completedRuns: completedRuns.results,
    stagingRuns: stagingRuns.results,
  };
}

async function executeFinalCommit(db, snapshot, revision) {
  const commit = buildStagingFinalCommitBatch(snapshot, revision);

  const prepared = commit.statements.map(({ sql, params }) => db.prepare(sql).bind(...params));

  return db.batch(prepared);
}

test("rolls back final commit when sync revision is stale", async () => {
  const { mf, db } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    // Simulate another synchronization advancing the revision before this commit executes.
    // このコミットの実行前に別の同期処理がリビジョンを進める状況を再現する。
    await db
      .prepare(
        `UPDATE video_sync_state
         SET revision = 1
         WHERE status = ?`,
      )
      .bind(STATUS)
      .run();

    const before = await readFinalCommitState(db);

    await assert.rejects(executeFinalCommit(db, snapshot, 0));

    const after = await readFinalCommitState(db);

    assert.deepEqual(after, before);

    assert.equal(after.videos.length, 0);
    assert.equal(after.completedRuns.length, 0);
    assert.equal(after.stagingRuns[0].state, "verified");
    assert.equal(after.syncState[0].revision, 1);
  } finally {
    await mf.dispose();
  }
});

test("rejects a duplicate final commit without additional writes", async () => {
  const { mf, db } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    // First synchronization succeeds.
    // 初回の同期は成功する。
    await executeFinalCommit(db, snapshot, 0);

    const before = await readFinalCommitState(db);

    // Simulate the caller retrying after losing the original successful response.
    // 初回の成功応答が失われた後に呼び出し元が再試行する状況を再現する。
    await assert.rejects(executeFinalCommit(db, snapshot, 0));

    const after = await readFinalCommitState(db);

    assert.deepEqual(after, before);

    assert.equal(after.videos.length, 2);
    assert.equal(after.completedRuns.length, 1);
    assert.equal(after.stagingRuns[0].state, "committed");
    assert.equal(after.syncState[0].revision, 1);
  } finally {
    await mf.dispose();
  }
});

test("rolls back final commit when staging is no longer verified", async () => {
  const { mf, db } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1)]);

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    // Simulate staging state changing between snapshot loading and final execution.
    // スナップショットの読み込みから最終実行までにステージング状態が変わる状況を再現する。
    await db
      .prepare(
        `UPDATE video_sync_staging_runs
         SET state = 'committed'
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .run();

    const before = await readFinalCommitState(db);

    await assert.rejects(executeFinalCommit(db, snapshot, 0));

    const after = await readFinalCommitState(db);

    assert.deepEqual(after, before);

    assert.equal(after.videos.length, 0);
    assert.equal(after.completedRuns.length, 0);
    assert.equal(after.syncState[0].revision, 0);
  } finally {
    await mf.dispose();
  }
});

test("rolls back registration and revision when a video write fails", async () => {
  const { mf, db } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    const commit = buildStagingFinalCommitBatch(snapshot, 0);

    const brokenStatements = commit.statements.map((statement) => ({ ...statement }));

    // Introduce a SQL failure at the first video upsert, after registration and revision guards.
    // 登録とリビジョンチェックの後、最初の動画 UPSERT で SQL エラーを発生させる。
    const upsertIndex = brokenStatements.findIndex((statement) =>
      /INSERT INTO videos\b/i.test(statement.sql),
    );

    assert.ok(upsertIndex > 0);

    brokenStatements[upsertIndex] = {
      ...brokenStatements[upsertIndex],
      sql: brokenStatements[upsertIndex].sql.replace(
        /INSERT INTO videos\b/i,
        "INSERT INTO nonexistent_test_videos",
      ),
    };

    const before = await readFinalCommitState(db);

    await assert.rejects(async () => {
      const prepared = brokenStatements.map(({ sql, params }) => db.prepare(sql).bind(...params));

      await db.batch(prepared);
    }, /no such table|nonexistent_test_videos/i);

    const after = await readFinalCommitState(db);

    assert.deepEqual(after, before);

    assert.equal(after.videos.length, 0);
    assert.equal(after.completedRuns.length, 0);
    assert.equal(after.stagingRuns[0].state, "verified");
    assert.equal(after.syncState[0].revision, 0);
  } finally {
    await mf.dispose();
  }
});

test("rolls back earlier writes when a later run registration violates UNIQUE", async () => {
  const { mf, db } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    const commit = buildStagingFinalCommitBatch(snapshot, 0);

    const statements = [...commit.statements];

    // Find the first video upsert.
    // 最初の動画 UPSERT を探す。
    const firstUpsertIndex = statements.findIndex((statement) =>
      /INSERT INTO videos\b/i.test(statement.sql),
    );

    assert.ok(firstUpsertIndex > 0);

    // This statement is valid SQL.
    // この文は有効な SQL である。
    //
    // It deliberately registers the same run ID again, after the original registration, revision guards, and first video upsert have executed.
    // 最初の登録、リビジョンチェック、最初の動画 UPSERT の実行後に、同じ実行 ID を意図的に再登録する。
    //
    // The run ID's UNIQUE/PRIMARY KEY constraint must abort the transaction.
    // 実行 ID の UNIQUE/PRIMARY KEY 制約によってトランザクションが中止されること。
    statements.splice(firstUpsertIndex + 1, 0, {
      sql: `
        INSERT INTO video_sync_runs
          (run_id, status, source, collected_at)
        VALUES (?, ?, ?, ?)
      `,
      params: [RUN_ID, STATUS, "niconico", COLLECTED_AT],
    });

    const before = await readFinalCommitState(db);

    const prepared = statements.map(({ sql, params }) => db.prepare(sql).bind(...params));

    await assert.rejects(db.batch(prepared), /UNIQUE|constraint|PRIMARY KEY/i);

    const after = await readFinalCommitState(db);

    // Even though earlier SQL statements were valid, absolutely nothing from this failed batch may remain in the database.
    // 先行する SQL 文が有効でも、失敗したバッチの変更はデータベースに一切残らないこと。
    assert.deepEqual(after, before);

    assert.equal(after.videos.length, 0);
    assert.equal(after.completedRuns.length, 0);
    assert.equal(after.syncState[0].revision, 0);
    assert.equal(after.stagingRuns[0].state, "verified");
  } finally {
    await mf.dispose();
  }
});

test("rolls back all video writes when the final staging transition fails", async () => {
  const { mf, db } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    const commit = buildStagingFinalCommitBatch(snapshot, 0);

    const statements = commit.statements.map((statement) => ({
      sql: statement.sql,
      params: [...statement.params],
    }));

    // The final statement is the staging transition.
    // 最後の文はステージングの状態遷移を行う。
    const transition = statements.at(-1);

    assert.match(transition.sql, /UPDATE video_sync_staging_runs/i);

    // Supply a deliberately incorrect fingerprint to the final transition only.
    // 最後の状態遷移にだけ意図的に誤ったフィンガープリントを渡す。
    //
    // The CASE guard must select its invalid state, violating the staging state CHECK constraint.
    // CASE ガードが無効な状態を選択し、ステージング状態の CHECK 制約に違反すること。
    transition.params[3] = "b".repeat(64);

    const before = await readFinalCommitState(db);

    const prepared = statements.map(({ sql, params }) => db.prepare(sql).bind(...params));

    await assert.rejects(db.batch(prepared), /CHECK|constraint|invalid_staging_transition/i);

    const after = await readFinalCommitState(db);

    // Registration, revision guards, and both video upserts appeared earlier in the transaction.
    // 登録、リビジョンチェック、両方の動画 UPSERT はトランザクション内で先に実行されている。
    // A failure in the LAST statement must roll all of them back.
    // 最後の文が失敗したら、それらすべてがロールバックされること。
    assert.deepEqual(after, before);

    assert.equal(after.videos.length, 0);
    assert.equal(after.completedRuns.length, 0);
    assert.equal(after.syncState[0].revision, 0);
    assert.equal(after.stagingRuns[0].state, "verified");
  } finally {
    await mf.dispose();
  }
});

test("final executor commits a verified collection in real D1", async () => {
  const { db, mf } = await createDatabase();

  try {
    const fingerprint = await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    const result = await executeFinalStagingSync(db, RUN_ID);

    assert.deepEqual(result, {
      runId: RUN_ID,
      outcome: "committed",
      videoCount: 2,
      videoIdsSha256: fingerprint,
    });

    const state = await readFinalCommitState(db);

    assert.equal(state.videos.length, 2);
    assert.equal(state.syncState[0].revision, 1);
    assert.equal(state.completedRuns.length, 1);
    assert.equal(state.stagingRuns[0].state, "committed");

    assert.equal(state.completedRuns[0].video_ids_sha256, fingerprint);
  } finally {
    await mf.dispose();
  }
});

test("final executor recognizes an already committed run", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    const first = await executeFinalStagingSync(db, RUN_ID);

    assert.equal(first.outcome, "committed");

    const before = await readFinalCommitState(db);

    const second = await executeFinalStagingSync(db, RUN_ID);

    const after = await readFinalCommitState(db);

    assert.equal(second.outcome, "already_committed");

    assert.deepEqual(after, before);
    assert.equal(after.syncState[0].revision, 1);
    assert.equal(after.completedRuns.length, 1);
  } finally {
    await mf.dispose();
  }
});

test("final executor rejects a stale revision without writes", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1)]);

    // Simulate an outdated revision read.
    // 古いリビジョンを読み取る状況を再現する。
    // The underlying D1 database still contains 0, while the wrapper reports 1 to the executor.
    // 実際の D1 データベースの値は 0 のまま、ラッパーは実行処理に 1 を返す。
    const database = {
      prepare(sql) {
        if (/^\s*SELECT revision\s+FROM video_sync_state/i.test(sql)) {
          return {
            bind() {
              return {
                async first() {
                  return { revision: 1 };
                },
              };
            },
          };
        }

        return db.prepare(sql);
      },

      batch(statements) {
        return db.batch(statements);
      },
    };

    const before = await readFinalCommitState(db);

    await assert.rejects(executeFinalStagingSync(database, RUN_ID));

    const after = await readFinalCommitState(db);

    assert.deepEqual(after, before);
    assert.equal(after.videos.length, 0);
    assert.equal(after.completedRuns.length, 0);
    assert.equal(after.stagingRuns[0].state, "verified");
    assert.equal(after.syncState[0].revision, 0);
  } finally {
    await mf.dispose();
  }
});

test("final executor recovers after a lost commit response", async () => {
  const { db, mf } = await createDatabase();

  try {
    const fingerprint = await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    let lostResponse = false;
    let commitBatchCount = 0;

    const database = {
      prepare(sql) {
        return db.prepare(sql);
      },

      async batch(statements) {
        // The snapshot loader executes three SELECT statements.
        // スナップショットの読み込みでは SELECT 文を 3 回実行する。
        // The final commit has more statements, including registration, guards, video upserts, and state transition.
        // 最終コミットは登録、ガード、動画 UPSERT、状態遷移を含むため、文の数がさらに多い。
        //
        // This test fixture has exactly two videos, so the final commit must contain more than three statements.
        // このテストデータには動画がちょうど 2 件あるため、最終コミットの文は 3 個を超える必要がある。
        const isFinalCommit = statements.length > 3;

        const result = await db.batch(statements);

        if (isFinalCommit) {
          commitBatchCount++;

          if (!lostResponse) {
            lostResponse = true;
            throw new Error("Simulated lost D1 response");
          }
        }

        return result;
      },
    };

    const result = await executeFinalStagingSync(database, RUN_ID);

    assert.equal(lostResponse, true);
    assert.equal(commitBatchCount, 1);

    assert.deepEqual(result, {
      runId: RUN_ID,
      outcome: "already_committed",
      videoCount: 2,
      videoIdsSha256: fingerprint,
    });

    const state = await readFinalCommitState(db);

    assert.equal(state.videos.length, 2);
    assert.equal(state.syncState[0].revision, 1);
    assert.equal(state.completedRuns.length, 1);
    assert.equal(state.stagingRuns[0].state, "committed");
  } finally {
    await mf.dispose();
  }
});

test("final executor rejects oversized collections without writes", async () => {
  const { db, mf } = await createDatabase();

  try {
    const videos = Array.from({ length: 101 }, (_, index) => createVideo(index));

    await createFinalCommitFixtures(db, videos);

    const before = await readFinalCommitState(db);

    await assert.rejects(
      executeFinalStagingSync(db, RUN_ID),
      /exceeds initial atomic commit limit/,
    );

    const after = await readFinalCommitState(db);

    assert.deepEqual(after, before);
    assert.equal(after.stagingRuns[0].state, "verified");
  } finally {
    await mf.dispose();
  }
});

const CONCURRENT_RUN_ID = "d4976aa3-786f-43d9-a80c-ea1c4050b9a7";

/**
 * Prepare an additional verified collection.
 * 検証済みの収集データをもう一つ準備する。
 *
 * The first run is created separately using createFinalCommitFixtures().
 * 最初の実行記録は createFinalCommitFixtures() で別途作成する。
 *
 * Both collections share the same sync revision for the same participation category.
 * 両方の収集データは同じ参加区分の同じ同期リビジョンを共有する。
 */
async function createConcurrentStagingRun(db, runId, videos) {
  const ids = videos.map((video) => video.contentId).sort();

  const fingerprint = await sha256(JSON.stringify(ids));

  await db
    .prepare(
      `INSERT INTO video_sync_staging_runs
       (
         run_id,
         status,
         source,
         collected_at,
         expected_video_count,
         expected_chunk_count,
         video_ids_sha256
       )
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(runId, STATUS, "niconico", COLLECTED_AT, videos.length, 1, fingerprint)
    .run();

  await stageVideoChunk(db, {
    runId,
    chunkIndex: 0,
    videos,
  });

  await markStagedCollectionVerified(db, runId);

  return fingerprint;
}

function prepareCommitStatements(db, commit) {
  return commit.statements.map(({ sql, params }) => db.prepare(sql).bind(...params));
}

test("rejects concurrent final commits using the same run ID", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    // Both attempts are constructed from revision 0.
    // 両方の試行をリビジョン 0 から組み立てる。
    const first = buildStagingFinalCommitBatch(snapshot, 0);

    const second = buildStagingFinalCommitBatch(snapshot, 0);

    const results = await Promise.allSettled([
      db.batch(prepareCommitStatements(db, first)),
      db.batch(prepareCommitStatements(db, second)),
    ]);

    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);

    assert.equal(results.filter((result) => result.status === "rejected").length, 1);

    const state = await readFinalCommitState(db);

    assert.equal(state.videos.length, 2);
    assert.equal(state.completedRuns.length, 1);
    assert.equal(state.syncState[0].revision, 1);
    assert.equal(state.stagingRuns[0].state, "committed");
  } finally {
    await mf.dispose();
  }
});

test("prevents two distinct runs from committing the same revision", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    await createConcurrentStagingRun(db, CONCURRENT_RUN_ID, [createVideo(3)]);

    const firstSnapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    const secondSnapshot = await loadVerifiedStagingSnapshot(db, CONCURRENT_RUN_ID);

    // Both batches intentionally use the same synchronization revision.
    // 両バッチで意図的に同じ同期リビジョンを使う。
    //
    // The first successful transaction advances the revision.
    // 最初に成功したトランザクションがリビジョンを進める。
    // The second must fail its guard.
    // もう一方はガードで失敗すること。
    const first = buildStagingFinalCommitBatch(firstSnapshot, 0);

    const second = buildStagingFinalCommitBatch(secondSnapshot, 0);

    const results = await Promise.allSettled([
      db.batch(prepareCommitStatements(db, first)),
      db.batch(prepareCommitStatements(db, second)),
    ]);

    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);

    assert.equal(results.filter((result) => result.status === "rejected").length, 1);

    const state = await readFinalCommitState(db);

    assert.equal(state.syncState[0].revision, 1);
    assert.equal(state.completedRuns.length, 1);

    // Depending on which transaction wins, either two videos or one video is committed.
    // どちらのトランザクションが成功するかに応じて、動画が 2 件または 1 件コミットされる。
    assert.ok(state.videos.length === 1 || state.videos.length === 2);

    const committedRuns = state.stagingRuns.filter((run) => run.state === "committed");

    const verifiedRuns = state.stagingRuns.filter((run) => run.state === "verified");

    assert.equal(committedRuns.length, 1);
    assert.equal(verifiedRuns.length, 1);

    // The completed-run registry must identify precisely the staging run that committed.
    // 完了済み実行レジストリがコミットされたステージング実行を正確に識別すること。
    assert.equal(state.completedRuns[0].run_id, committedRuns[0].run_id);
  } finally {
    await mf.dispose();
  }
});

test("concurrent executor calls commit the same run only once", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    // Both callers use the real executor and D1 database.
    // 両方の呼び出し元が実際の実行処理と D1 データベースを使用する。
    const results = await Promise.allSettled([
      executeFinalStagingSync(db, RUN_ID),
      executeFinalStagingSync(db, RUN_ID),
    ]);

    const successful = results.filter((result) => result.status === "fulfilled");

    // At least one caller must observe a successful commit.
    // 少なくとも一方の呼び出し元がコミット成功を確認できること。
    // The other may observe already_committed or a concurrency error.
    // もう一方では already_committed または競合エラーが返ってもよい。
    assert.ok(successful.length >= 1);

    for (const result of successful) {
      assert.equal(result.value.runId, RUN_ID);

      assert.ok(
        result.value.outcome === "committed" || result.value.outcome === "already_committed",
      );
    }

    const state = await readFinalCommitState(db);

    assert.equal(state.videos.length, 2);
    assert.equal(state.completedRuns.length, 1);
    assert.equal(state.syncState[0].revision, 1);
    assert.equal(state.stagingRuns[0].state, "committed");

    assert.equal(state.completedRuns[0].run_id, RUN_ID);
  } finally {
    await mf.dispose();
  }
});

/**
 * Coordinate two executor calls so that both read revision 0 before either is allowed to proceed.
 * 両方がリビジョン 0 を読み取るまでどちらも先に進まないよう、二つの実行呼び出しを調整する。
 *
 * Only the revision SELECT is delayed.
 * リビジョンの SELECT だけを遅延させる。
 * All other operations use the real Miniflare D1 database.
 * その他の操作にはすべて実際の Miniflare D1 データベースを使う。
 *
 * This is test-only concurrency instrumentation.
 * 並行実行を制御するテスト専用の仕組み。
 */
function createSynchronizedRevisionDatabase(db) {
  let readers = 0;
  let releaseReaders;

  const bothRead = new Promise((resolve) => {
    releaseReaders = resolve;
  });

  return {
    get revisionReaders() {
      return readers;
    },

    prepare(sql) {
      if (/^\s*SELECT\s+revision\s+FROM\s+video_sync_state\b/i.test(sql)) {
        return {
          bind(...params) {
            const statement = db.prepare(sql).bind(...params);

            return {
              async first() {
                // Perform the real read first.
                // 先に実際の読み取りを行う。
                const row = await statement.first();

                readers++;

                // Allow both callers to continue only after both have read the same revision.
                // 両方が同じリビジョンを読み取ってから、両方の処理を再開させる。
                if (readers === 2) {
                  releaseReaders();
                }

                await bothRead;
                return row;
              },
            };
          },
        };
      }

      return db.prepare(sql);
    },

    batch(statements) {
      return db.batch(statements);
    },
  };
}

test("executor revision guards reject competing runs after identical reads", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    await createConcurrentStagingRun(db, CONCURRENT_RUN_ID, [createVideo(3)]);

    const synchronizedDb = createSynchronizedRevisionDatabase(db);

    // Both executors must read revision 0 before either begins its final transaction.
    // どちらかが最終トランザクションを開始する前に、両方の実行処理がリビジョン 0 を読み取ること。
    const results = await Promise.allSettled([
      executeFinalStagingSync(synchronizedDb, RUN_ID),
      executeFinalStagingSync(synchronizedDb, CONCURRENT_RUN_ID),
    ]);

    assert.equal(synchronizedDb.revisionReaders, 2);

    const successful = results.filter((result) => result.status === "fulfilled");

    const failed = results.filter((result) => result.status === "rejected");

    // Different runs must not both commit against the same synchronization revision.
    // 異なる二つの実行が同じ同期リビジョンに対して両方ともコミットされてはならない。
    assert.equal(successful.length, 1);
    assert.equal(failed.length, 1);

    assert.equal(successful[0].value.outcome, "committed");

    const state = await readFinalCommitState(db);

    assert.equal(state.syncState[0].revision, 1);
    assert.equal(state.completedRuns.length, 1);

    const committedRuns = state.stagingRuns.filter((run) => run.state === "committed");

    const verifiedRuns = state.stagingRuns.filter((run) => run.state === "verified");

    assert.equal(committedRuns.length, 1);
    assert.equal(verifiedRuns.length, 1);

    // Confirm the winning completed-run record corresponds to the committed staging run.
    // 成功した実行の完了レコードがコミット済みのステージング実行に対応することを確認する。
    assert.equal(state.completedRuns[0].run_id, committedRuns[0].run_id);

    assert.equal(successful[0].value.runId, committedRuns[0].run_id);

    // No partial video writes from the failed run.
    // 失敗した実行の動画書き込みが部分的に残らないこと。
    const committedRunId = committedRuns[0].run_id;

    const expectedVideoIds =
      committedRunId === RUN_ID ? ["sm10000001", "sm10000002"] : ["sm10000003"];

    assert.deepEqual(state.videos.map((video) => video.video_id).sort(), expectedVideoIds);
  } finally {
    await mf.dispose();
  }
});

test("preserves database state when the final commit request fails", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    let rejectedCommit = false;

    const database = {
      prepare(sql) {
        return db.prepare(sql);
      },

      async batch(statements) {
        // The snapshot loader uses three SELECTs.
        // スナップショットの読み込みでは SELECT を 3 回使う。
        // This fixture's final commit is larger.
        // このテストデータの最終コミットはそれより文の数が多い。
        if (statements.length > 3) {
          rejectedCommit = true;
          throw new Error("Simulated commit rejection");
        }

        return db.batch(statements);
      },
    };

    const before = await readFinalCommitState(db);

    await assert.rejects(executeFinalStagingSync(database, RUN_ID), /Simulated commit rejection/);

    assert.equal(rejectedCommit, true);

    const after = await readFinalCommitState(db);

    assert.deepEqual(after, before);
    assert.equal(after.videos.length, 0);
    assert.equal(after.completedRuns.length, 0);
    assert.equal(after.stagingRuns[0].state, "verified");
    assert.equal(after.syncState[0].revision, 0);
  } finally {
    await mf.dispose();
  }
});

test("recovers on retry when inspection fails after a successful commit", async () => {
  const { db, mf } = await createDatabase();

  try {
    const fingerprint = await createFinalCommitFixtures(db, [createVideo(1), createVideo(2)]);

    let commitFinished = false;
    let inspectionFailureInjected = false;

    const database = {
      prepare(sql) {
        const statement = db.prepare(sql);

        if (/LEFT JOIN video_sync_runs/i.test(sql)) {
          return {
            bind(...params) {
              const bound = statement.bind(...params);

              return {
                async first() {
                  if (commitFinished && !inspectionFailureInjected) {
                    inspectionFailureInjected = true;
                    throw new Error("Simulated status read failure");
                  }

                  return bound.first();
                },
              };
            },
          };
        }

        return statement;
      },

      async batch(statements) {
        const result = await db.batch(statements);

        if (statements.length > 3) {
          commitFinished = true;
        }

        return result;
      },
    };

    await assert.rejects(
      executeFinalStagingSync(database, RUN_ID),
      /committed state could not be confirmed/,
    );

    assert.equal(commitFinished, true);
    assert.equal(inspectionFailureInjected, true);

    // The previous call reported uncertainty, but the transaction actually committed.
    // 前回の呼び出しでは結果が不明と報告されたが、実際にはコミットされていた。
    const committedState = await readFinalCommitState(db);

    assert.equal(committedState.videos.length, 2);
    assert.equal(committedState.syncState[0].revision, 1);
    assert.equal(committedState.completedRuns.length, 1);
    assert.equal(committedState.stagingRuns[0].state, "committed");

    // Retrying the same run must only inspect D1.
    // 同じ実行の再試行では D1 の確認だけを行うこと。
    const retry = await executeFinalStagingSync(database, RUN_ID);

    assert.deepEqual(retry, {
      runId: RUN_ID,
      outcome: "already_committed",
      videoCount: 2,
      videoIdsSha256: fingerprint,
    });

    const afterRetry = await readFinalCommitState(db);

    assert.deepEqual(afterRetry, committedState);
  } finally {
    await mf.dispose();
  }
});

test("preserves both errors when commit and recovery inspection fail", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createFinalCommitFixtures(db, [createVideo(1)]);

    let commitAttempted = false;

    const database = {
      prepare(sql) {
        const statement = db.prepare(sql);

        if (/LEFT JOIN video_sync_runs/i.test(sql)) {
          return {
            bind(...params) {
              const bound = statement.bind(...params);

              return {
                async first() {
                  if (commitAttempted) {
                    throw new Error("Simulated recovery inspection failure");
                  }

                  return bound.first();
                },
              };
            },
          };
        }

        return statement;
      },

      async batch(statements) {
        if (statements.length > 3) {
          commitAttempted = true;
          throw new Error("Simulated transaction failure");
        }

        return db.batch(statements);
      },
    };

    const before = await readFinalCommitState(db);

    await assert.rejects(executeFinalStagingSync(database, RUN_ID), (error) => {
      assert.ok(error instanceof AggregateError);

      assert.match(error.message, /outcome is uncertain/);

      assert.equal(error.errors.length, 2);

      assert.match(error.errors[0].message, /Simulated transaction failure/);

      assert.match(error.errors[1].message, /Simulated recovery inspection failure/);

      return true;
    });

    assert.equal(commitAttempted, true);

    const after = await readFinalCommitState(db);
    assert.deepEqual(after, before);
  } finally {
    await mf.dispose();
  }
});

test("benchmarks a complete 100-video staging synchronization", async () => {
  const { db, mf } = await createDatabase();

  try {
    const videos = Array.from({ length: 100 }, (_, index) => createVideo(index));

    const preparationStarted = performance.now();

    const fingerprint = await createFinalCommitFixtures(db, videos);

    const preparationMs = performance.now() - preparationStarted;

    const executionStarted = performance.now();

    const result = await executeFinalStagingSync(db, RUN_ID);

    const executionMs = performance.now() - executionStarted;

    assert.equal(result.outcome, "committed");
    assert.equal(result.videoCount, 100);
    assert.equal(result.videoIdsSha256, fingerprint);

    const state = await readFinalCommitState(db);

    assert.equal(state.videos.length, 100);
    assert.equal(state.syncState[0].revision, 1);
    assert.equal(state.completedRuns.length, 1);
    assert.equal(state.stagingRuns[0].state, "committed");

    console.log(
      "BE3 full sync benchmark:",
      JSON.stringify({
        videos: 100,
        preparationMs: Number(preparationMs.toFixed(1)),
        executionMs: Number(executionMs.toFixed(1)),
      }),
    );
  } finally {
    await mf.dispose();
  }
});

/**
 * BE3: Benchmark a larger complete synchronization.
 * BE3: より大規模な同期処理全体の性能を測定する。
 *
 * This test deliberately assembles the existing production SQL builders directly so we can evaluate larger transactions without changing the production 100-video safeguard.
 * 本番の動画 100 件の安全上限を変更せずに大きなトランザクションを評価するため、本番用の既存 SQL ビルダーを直接組み合わせる。
 *
 * No production executor or size limit is modified.
 * 本番の実行処理やサイズ制限は変更しない。
 */
async function benchmarkLargeFinalCommit(videoCount) {
  const { db, mf } = await createDatabase();

  try {
    const videos = Array.from({ length: videoCount }, (_, index) => createVideo(index));

    const preparationStarted = performance.now();

    const fingerprint = await createFinalCommitFixtures(db, videos);

    const preparationMs = performance.now() - preparationStarted;

    const snapshotStarted = performance.now();

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    assert.equal(snapshot.verification.videoCount, videoCount);

    assert.equal(snapshot.verification.videoIdsSha256, fingerprint);

    const collection = buildValidatedStagingPayloads(snapshot.videos, snapshot.verification.status);

    assert.equal(collection.videoCount, videoCount);

    const validatedVideos = collection.batches.flatMap((batch) => batch.videos);

    const registration = buildVerifiedVideoSyncRegistration(snapshot.verification);

    const guards = buildRevisionGuards(snapshot.verification.status, 0);

    const upserts = buildVideoUpserts(validatedVideos);

    const transition = buildStagingCommittedTransition(snapshot);

    // Same statement order as the final commit builder.
    // 最終コミットビルダーと同じ文の順序を使う。
    // The complete collection is committed in ONE batch.
    // 収集データ全体を一つのバッチでコミットする。
    const statements = [registration, ...guards, ...upserts, transition];

    assert.equal(upserts.length, videoCount);
    assert.ok(guards.length > 0);

    const validationMs = performance.now() - snapshotStarted;

    const prepared = statements.map(({ sql, params }) => db.prepare(sql).bind(...params));

    const executionStarted = performance.now();

    await db.batch(prepared);

    const executionMs = performance.now() - executionStarted;

    // Verify the same four outcomes as our original successful atomic commit integration test.
    // 元のアトミックなコミットの正常系統合テストと同じ 4 項目を検証する。
    const storedVideos = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM videos
         WHERE status = ?`,
      )
      .bind(STATUS)
      .first();

    const syncState = await db
      .prepare(
        `SELECT revision
         FROM video_sync_state
         WHERE status = ?`,
      )
      .bind(STATUS)
      .first();

    const completed = await db
      .prepare(
        `SELECT
           run_id,
           video_count,
           video_ids_sha256
         FROM video_sync_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    const staging = await db
      .prepare(
        `SELECT state
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(storedVideos.count, videoCount);
    assert.equal(syncState.revision, 1);
    assert.equal(completed.run_id, RUN_ID);
    assert.equal(completed.video_count, videoCount);
    assert.equal(completed.video_ids_sha256, fingerprint);
    assert.equal(staging.state, "committed");

    const metrics = {
      videos: videoCount,
      statements: statements.length,
      preparationMs: Number(preparationMs.toFixed(1)),
      validationMs: Number(validationMs.toFixed(1)),
      executionMs: Number(executionMs.toFixed(1)),
    };

    console.log("BE3 large full sync benchmark:", JSON.stringify(metrics));

    return metrics;
  } finally {
    await mf.dispose();
  }
}

test("benchmarks a complete 500-video transaction", async () => {
  const result = await benchmarkLargeFinalCommit(500);

  assert.equal(result.videos, 500);
  assert.ok(result.statements > 500);
});

test("benchmarks a complete 1000-video transaction", async () => {
  const result = await benchmarkLargeFinalCommit(1000);

  assert.equal(result.videos, 1000);
  assert.ok(result.statements > 1000);
});

test("verifies a complete 1001-video collection across two chunks", async () => {
  const { db, mf } = await createDatabase();

  try {
    const videos = Array.from({ length: 1001 }, (_, index) => createVideo(index));

    // Split the collection into two staging chunks.
    // 収集データを二つのステージング用チャンクに分割する。
    // Each chunk remains within the 1000-video limit.
    // 各チャンクの動画数は上限の 1000 件以内に収める。
    const chunks = [videos.slice(0, 600), videos.slice(600)];

    assert.deepEqual(
      chunks.map((chunk) => chunk.length),
      [600, 401],
    );

    const fingerprint = await sha256(JSON.stringify(videos.map((video) => video.contentId).sort()));

    await db
      .prepare(
        `INSERT INTO video_sync_state
           (status, revision)
         VALUES (?, ?)`,
      )
      .bind(STATUS, 0)
      .run();

    await db
      .prepare(
        `INSERT INTO video_sync_staging_runs
           (
             run_id,
             status,
             source,
             collected_at,
             expected_video_count,
             expected_chunk_count,
             video_ids_sha256
           )
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(RUN_ID, STATUS, "niconico", COLLECTED_AT, 1001, 2, fingerprint)
      .run();

    // Stage both chunks under the SAME run ID.
    // 両チャンクを同じ実行 ID でステージングする。
    for (let index = 0; index < chunks.length; index++) {
      await stageVideoChunk(db, {
        runId: RUN_ID,
        chunkIndex: index,
        videos: chunks[index],
      });
    }

    const verified = await markStagedCollectionVerified(db, RUN_ID);

    assert.equal(verified.state, "verified");
    assert.equal(verified.videoCount, 1001);
    assert.equal(verified.chunkCount, 2);

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    assert.equal(snapshot.videos.length, 1001);
    assert.equal(snapshot.verification.videoCount, 1001);
    assert.equal(snapshot.verification.chunkCount, 2);
    assert.equal(snapshot.verification.videoIdsSha256, fingerprint);

    // Check that no videos disappeared or duplicated when reconstructing the staged collection.
    // ステージング済みの収集データを復元した際に動画の欠落や重複がないことを確認する。
    assert.deepEqual(
      snapshot.videos.map((video) => video.contentId),
      videos.map((video) => video.contentId),
    );

    // Confirm that the existing validator can process the reconstructed collection in bounded groups.
    // 既存の検証処理が復元した収集データを上限内のグループに分けて処理できることを確認する。
    const validated = buildValidatedStagingPayloads(snapshot.videos, STATUS);

    assert.equal(validated.videoCount, 1001);

    assert.deepEqual(
      validated.batches.map((batch) => batch.videos.length),
      [1000, 1],
    );

    // The production executor must still reject this collection until the size safeguard is updated.
    // サイズの安全上限が更新されるまで、本番の実行処理は引き続きこの収集データを拒否すること。
    await assert.rejects(
      executeFinalStagingSync(db, RUN_ID),
      /exceeds initial atomic commit limit/,
    );

    const stored = await db.prepare(`SELECT COUNT(*) AS count FROM videos`).first();

    const staging = await db
      .prepare(
        `SELECT state
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    const completed = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM video_sync_runs`,
      )
      .first();

    assert.equal(stored.count, 0);
    assert.equal(completed.count, 0);
    assert.equal(staging.state, "verified");

    console.log(
      "BE3 multi-chunk validation:",
      JSON.stringify({
        videos: snapshot.videos.length,
        stagingChunks: 2,
        validationBatches: validated.batches.length,
        committed: false,
      }),
    );
  } finally {
    await mf.dispose();
  }
});

test("rolls back a 500-video transaction when the final transition fails", async () => {
  const { db, mf } = await createDatabase();

  try {
    const videos = Array.from({ length: 500 }, (_, index) => createVideo(index));

    await createFinalCommitFixtures(db, videos);

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    assert.equal(snapshot.videos.length, 500);

    const collection = buildValidatedStagingPayloads(snapshot.videos, snapshot.verification.status);

    const validatedVideos = collection.batches.flatMap((batch) => batch.videos);

    const registration = buildVerifiedVideoSyncRegistration(snapshot.verification);

    const guards = buildRevisionGuards(snapshot.verification.status, 0);

    const upserts = buildVideoUpserts(validatedVideos);

    const transition = buildStagingCommittedTransition(snapshot);

    // Force the final transition to fail.
    // 最後の状態遷移を強制的に失敗させる。
    // This statement runs AFTER all 500 upserts.
    // この文は 500 件すべての UPSERT の後に実行される。
    const invalidTransition = {
      ...transition,
      params: [...transition.params],
    };

    invalidTransition.params[3] = "b".repeat(64);

    const statements = [registration, ...guards, ...upserts, invalidTransition];

    assert.equal(upserts.length, 500);

    const before = await readFinalCommitState(db);

    const prepared = statements.map(({ sql, params }) => db.prepare(sql).bind(...params));

    const started = performance.now();

    await assert.rejects(db.batch(prepared), /CHECK|constraint|invalid_staging_transition/i);

    const elapsedMs = performance.now() - started;

    const after = await readFinalCommitState(db);

    // Every write must roll back, including:
    // 以下を含むすべての書き込みがロールバックされること。
    // - completed-run registration
    // - 完了済み実行の登録
    // - revision increment
    // - リビジョンの加算
    // - all 500 video upserts
    // - 500 件すべての動画 UPSERT
    // - staging state transition
    // - ステージングの状態遷移
    assert.deepEqual(after, before);

    assert.equal(after.videos.length, 0);
    assert.equal(after.completedRuns.length, 0);
    assert.equal(after.syncState[0].revision, 0);
    assert.equal(after.stagingRuns[0].state, "verified");

    console.log(
      "BE3 large rollback:",
      JSON.stringify({
        videos: 500,
        statements: statements.length,
        rollbackVerified: true,
        executionMs: Number(elapsedMs.toFixed(1)),
      }),
    );
  } finally {
    await mf.dispose();
  }
});

test("atomically commits a 1200-video collection across three staging chunks", async () => {
  const { db, mf } = await createDatabase();

  try {
    const videos = Array.from({ length: 1200 }, (_, index) => createVideo(index));

    // Use smaller staging chunks rather than treating each upload as a separate sync.
    // アップロードごとに別の同期として扱わず、小さなステージング用チャンクを使う。
    const chunks = [videos.slice(0, 400), videos.slice(400, 800), videos.slice(800)];

    assert.deepEqual(
      chunks.map((chunk) => chunk.length),
      [400, 400, 400],
    );

    const fingerprint = await sha256(JSON.stringify(videos.map((video) => video.contentId).sort()));

    // Initialize the synchronization revision.
    // 同期リビジョンを初期化する。
    await db
      .prepare(
        `INSERT INTO video_sync_state
           (status, revision)
         VALUES (?, ?)`,
      )
      .bind(STATUS, 0)
      .run();

    // Register one logical collection containing three staging chunks.
    // 三つのステージング用チャンクを含む一つの論理的な収集データを登録する。
    await db
      .prepare(
        `INSERT INTO video_sync_staging_runs
           (
             run_id,
             status,
             source,
             collected_at,
             expected_video_count,
             expected_chunk_count,
             video_ids_sha256
           )
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(RUN_ID, STATUS, "niconico", COLLECTED_AT, videos.length, chunks.length, fingerprint)
      .run();

    const preparationStarted = performance.now();

    for (let index = 0; index < chunks.length; index++) {
      await stageVideoChunk(db, {
        runId: RUN_ID,
        chunkIndex: index,
        videos: chunks[index],
      });
    }

    const verified = await markStagedCollectionVerified(db, RUN_ID);

    assert.equal(verified.state, "verified");
    assert.equal(verified.videoCount, 1200);
    assert.equal(verified.chunkCount, 3);

    const preparationMs = performance.now() - preparationStarted;

    // Read the actual verified records from D1.
    // D1 から実際の検証済みレコードを読み取る。
    const snapshotStarted = performance.now();

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    assert.equal(snapshot.videos.length, 1200);

    assert.deepEqual(
      snapshot.videos.map((video) => video.contentId),
      videos.map((video) => video.contentId),
    );

    assert.equal(snapshot.verification.videoIdsSha256, fingerprint);

    const collection = buildValidatedStagingPayloads(snapshot.videos, STATUS);

    assert.equal(collection.videoCount, 1200);

    assert.deepEqual(
      collection.batches.map((batch) => batch.videos.length),
      [1000, 200],
    );

    // Assemble the existing guarded SQL without changing the production 100-video limit.
    // 本番の動画 100 件の上限を変更せず、既存のガード付き SQL を組み立てる。
    const registration = buildVerifiedVideoSyncRegistration(snapshot.verification);

    const guards = buildRevisionGuards(STATUS, 0);

    const upserts = buildVideoUpserts(collection.batches.flatMap((batch) => batch.videos));

    const transition = buildStagingCommittedTransition(snapshot);

    const statements = [registration, ...guards, ...upserts, transition];

    assert.equal(upserts.length, 1200);
    assert.ok(guards.length > 0);

    const validationMs = performance.now() - snapshotStarted;

    const prepared = statements.map(({ sql, params }) => db.prepare(sql).bind(...params));

    const executionStarted = performance.now();

    // One atomic transaction for the entire collection.
    // 収集データ全体を一つのアトミックなトランザクションで処理する。
    await db.batch(prepared);

    const executionMs = performance.now() - executionStarted;

    // Verify all four database outcomes.
    // データベースの処理結果を 4 項目すべて検証する。
    const stored = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM videos
         WHERE status = ?`,
      )
      .bind(STATUS)
      .first();

    const revision = await db
      .prepare(
        `SELECT revision
         FROM video_sync_state
         WHERE status = ?`,
      )
      .bind(STATUS)
      .first();

    const completed = await db
      .prepare(
        `SELECT
           run_id,
           video_count,
           video_ids_sha256
         FROM video_sync_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    const staging = await db
      .prepare(
        `SELECT state
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(stored.count, 1200);
    assert.equal(revision.revision, 1);

    assert.equal(completed.run_id, RUN_ID);
    assert.equal(completed.video_count, 1200);
    assert.equal(completed.video_ids_sha256, fingerprint);

    assert.equal(staging.state, "committed");

    // Confirm no video IDs were duplicated or lost.
    // 動画 ID の重複や欠落がないことを確認する。
    const distinct = await db
      .prepare(
        `SELECT COUNT(DISTINCT video_id) AS count
         FROM videos
         WHERE status = ?`,
      )
      .bind(STATUS)
      .first();

    assert.equal(distinct.count, 1200);

    console.log(
      "BE3 multi-chunk atomic commit:",
      JSON.stringify({
        videos: 1200,
        stagingChunks: chunks.length,
        validationBatches: collection.batches.length,
        finalStatements: statements.length,
        preparationMs: Number(preparationMs.toFixed(1)),
        validationMs: Number(validationMs.toFixed(1)),
        executionMs: Number(executionMs.toFixed(1)),
        committed: true,
      }),
    );
  } finally {
    await mf.dispose();
  }
});

test("benchmarks a 2500-video atomic commit across five chunks", async () => {
  const { db, mf } = await createDatabase();

  try {
    const videoCount = 2500;
    const chunkSize = 500;

    const videos = Array.from({ length: videoCount }, (_, index) => createVideo(index));

    const chunks = [];

    for (let offset = 0; offset < videos.length; offset += chunkSize) {
      chunks.push(videos.slice(offset, offset + chunkSize));
    }

    assert.equal(chunks.length, 5);

    const fingerprint = await sha256(JSON.stringify(videos.map((video) => video.contentId).sort()));

    await db
      .prepare(
        `INSERT INTO video_sync_state
           (status, revision)
         VALUES (?, ?)`,
      )
      .bind(STATUS, 0)
      .run();

    await db
      .prepare(
        `INSERT INTO video_sync_staging_runs
           (
             run_id,
             status,
             source,
             collected_at,
             expected_video_count,
             expected_chunk_count,
             video_ids_sha256
           )
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(RUN_ID, STATUS, "niconico", COLLECTED_AT, videoCount, chunks.length, fingerprint)
      .run();

    const stagingStarted = performance.now();

    for (let index = 0; index < chunks.length; index++) {
      await stageVideoChunk(db, {
        runId: RUN_ID,
        chunkIndex: index,
        videos: chunks[index],
      });
    }

    const stagingMs = performance.now() - stagingStarted;

    const verificationStarted = performance.now();

    const verified = await markStagedCollectionVerified(db, RUN_ID);

    assert.equal(verified.state, "verified");
    assert.equal(verified.videoCount, videoCount);

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    const collection = buildValidatedStagingPayloads(snapshot.videos, STATUS);

    assert.equal(collection.videoCount, videoCount);

    const validatedVideos = collection.batches.flatMap((batch) => batch.videos);

    assert.equal(validatedVideos.length, videoCount);

    const verificationMs = performance.now() - verificationStarted;

    const statements = [
      buildVerifiedVideoSyncRegistration(snapshot.verification),
      ...buildRevisionGuards(STATUS, 0),
      ...buildVideoUpserts(validatedVideos),
      buildStagingCommittedTransition(snapshot),
    ];

    const prepared = statements.map(({ sql, params }) => db.prepare(sql).bind(...params));

    const executionStarted = performance.now();

    await db.batch(prepared);

    const executionMs = performance.now() - executionStarted;

    const [stored, state, completed, staging] = await Promise.all([
      db
        .prepare(
          `SELECT
               COUNT(*) AS count,
               COUNT(DISTINCT video_id) AS distinct_count
             FROM videos
             WHERE status = ?`,
        )
        .bind(STATUS)
        .first(),

      db
        .prepare(
          `SELECT revision
             FROM video_sync_state
             WHERE status = ?`,
        )
        .bind(STATUS)
        .first(),

      db
        .prepare(
          `SELECT video_count, video_ids_sha256
             FROM video_sync_runs
             WHERE run_id = ?`,
        )
        .bind(RUN_ID)
        .first(),

      db
        .prepare(
          `SELECT state
             FROM video_sync_staging_runs
             WHERE run_id = ?`,
        )
        .bind(RUN_ID)
        .first(),
    ]);

    assert.equal(stored.count, videoCount);
    assert.equal(stored.distinct_count, videoCount);
    assert.equal(state.revision, 1);
    assert.equal(completed.video_count, videoCount);
    assert.equal(completed.video_ids_sha256, fingerprint);
    assert.equal(staging.state, "committed");

    console.log(
      "BE3 production-size stress test:",
      JSON.stringify({
        videos: videoCount,
        chunks: chunks.length,
        validationBatches: collection.batches.length,
        finalStatements: statements.length,
        stagingMs: Number(stagingMs.toFixed(1)),
        verificationMs: Number(verificationMs.toFixed(1)),
        executionMs: Number(executionMs.toFixed(1)),
        committed: true,
      }),
    );
  } finally {
    await mf.dispose();
  }
});

test("commits a verified D1 collection through the authenticated HTTP adapter", async () => {
  const { db, mf } = await createDatabase();

  try {
    const secret = "a".repeat(64);
    const wrongSecret = "b".repeat(64);

    const videos = [createVideo(0)];

    // Create and verify the collection using the existing D1 fixtures.
    // 既存の D1 フィクスチャを使用して収集データを作成・検証する。
    await createFinalCommitFixtures(db, videos);

    const execution = createFinalStagingHttpExecution({
      enabled: true,
      database: db,
    });

    function makeRequest(token, body = { runId: RUN_ID }) {
      return new Request("https://example.test/api/internal/video-sync", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    }

    // Unauthorized callers must not execute synchronization.
    // 未認証の呼び出し元による同期実行を拒否する。
    const unauthorized = await handleVideoSyncHttpRequest(
      makeRequest(wrongSecret),
      secret,
      execution,
    );

    assert.equal(unauthorized.status, 401);

    const before = await db.prepare("SELECT COUNT(*) AS count FROM videos").first();

    assert.equal(before.count, 0);

    // An omitted execution dependency must remain disabled.
    // 実行依存関係を指定しない場合は同期を無効のままにする。
    const disabled = await handleVideoSyncHttpRequest(makeRequest(secret), secret);

    assert.equal(disabled.status, 503);

    // Reject caller-supplied video data before invoking D1.
    // 呼び出し元が指定した動画データは D1 実行前に拒否する。
    const invalid = await handleVideoSyncHttpRequest(
      makeRequest(secret, {
        runId: RUN_ID,
        videos,
      }),
      secret,
      execution,
    );

    assert.equal(invalid.status, 400);

    // Execute only the existing verified staging run.
    // 既存の検証済みステージング実行のみを処理する。
    const first = await handleVideoSyncHttpRequest(makeRequest(secret), secret, execution);

    assert.equal(first.status, 200);

    const firstResult = await first.json();

    assert.equal(firstResult.outcome, "committed");
    assert.equal(firstResult.runId, RUN_ID);
    assert.equal(firstResult.videoCount, 1);

    // Repeating the request must not commit the run twice.
    // 同じリクエストを再送しても二重コミットしないこと。
    const second = await handleVideoSyncHttpRequest(makeRequest(secret), secret, execution);

    assert.equal(second.status, 200);

    const secondResult = await second.json();

    assert.equal(secondResult.outcome, "already_committed");

    // Confirm the authoritative D1 state after both calls.
    // 両方のリクエスト後に D1 の正本状態を確認する。
    const stored = await db.prepare("SELECT COUNT(*) AS count FROM videos").first();

    const completed = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM video_sync_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    const staging = await db
      .prepare(
        `SELECT state
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(stored.count, 1);
    assert.equal(completed.count, 1);
    assert.equal(staging.state, "committed");

    assert.equal(first.headers.get("Cache-Control"), "no-store");

    console.log(
      "BE3 HTTP/D1 integration:",
      JSON.stringify({
        videos: 1,
        authenticatedCommit: true,
        replayProtected: true,
        unauthorizedRejected: true,
        disabledByDefault: true,
      }),
    );
  } finally {
    await mf.dispose();
  }
});

/**
 * Build a small, deterministic staging collection for coordinator tests.
 * コーディネーターのテスト用に小規模で再現可能なステージングデータを生成する。
 */
function createCoordinatorFixture() {
  const runId = "456789ab-1234-4123-8123-123456789abc";

  const videos = [
    { contentId: "sm910001", title: "Coordinator Video 1" },
    { contentId: "sm910002", title: "Coordinator Video 2" },
    { contentId: "sm910003", title: "Coordinator Video 3" },
  ];

  const canonicalIds = JSON.stringify(videos.map((video) => video.contentId).sort());

  const fingerprint = createHash("sha256").update(canonicalIds, "utf8").digest("hex");

  const chunks = [
    {
      runId,
      chunkIndex: 0,
      videos: videos.slice(0, 2),
    },
    {
      runId,
      chunkIndex: 1,
      videos: videos.slice(2),
    },
  ];

  return {
    registration: {
      runId,
      status: "ルーキー",
      source: "niconico",
      collectedAt: "2026-12-29T00:00:00.000Z",
      expectedVideoCount: videos.length,
      expectedChunkCount: chunks.length,
      videoIdsSha256: fingerprint,
    },
    chunks,
  };
}

test("BE3 coordinator uploads and verifies a collection in real D1", async () => {
  const { mf, db } = await createDatabase();

  try {
    const input = createCoordinatorFixture();

    const result = await uploadStagingCollection(db, input);

    assert.equal(result.registrationOutcome, "registered");
    assert.equal(result.uploadedChunks, 2);
    assert.equal(result.alreadyReceivedChunks, 0);

    // Verify the complete staged collection using the actual D1 records.
    // 実際の D1 レコードを使用してステージング済みの収集データ全体を検証する。
    const verified = await markStagedCollectionVerified(db, input.registration.runId);

    assert.equal(verified.state, "verified");
    assert.equal(verified.videoCount, 3);
    assert.equal(verified.chunkCount, 2);
    assert.equal(verified.videoIdsSha256, input.registration.videoIdsSha256);

    const stored = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM video_sync_staging_videos
         WHERE run_id = ?`,
      )
      .bind(input.registration.runId)
      .first();

    assert.equal(stored.count, 3);

    // Staging must not modify the main videos table.
    // ステージング処理ではメインの videos テーブルを変更しないこと。
    const production = await db.prepare("SELECT COUNT(*) AS count FROM videos").first();

    assert.equal(production.count, 0);
  } finally {
    await mf.dispose();
  }
});

test("BE3 coordinator resumes interrupted uploads without duplicates", async () => {
  const { mf, db } = await createDatabase();

  try {
    const input = createCoordinatorFixture();

    // Simulate a process interruption after the first chunk commits.
    // 最初のチャンクのコミット後に処理が中断した状況を再現する。
    await registerStagingCollection(db, input.registration);
    await uploadStagingChunk(db, input.chunks[0]);

    // Retry the entire upload plan with the same run identity.
    // 同じ実行 ID を使用してアップロード計画全体を再試行する。
    const resumed = await uploadStagingCollection(db, input);

    assert.equal(resumed.registrationOutcome, "already_registered");
    assert.equal(resumed.uploadedChunks, 1);
    assert.equal(resumed.alreadyReceivedChunks, 1);

    const verified = await markStagedCollectionVerified(db, input.registration.runId);

    assert.equal(verified.state, "verified");
    assert.equal(verified.videoCount, 3);

    const stored = await db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           COUNT(DISTINCT video_id) AS distinct_count
         FROM video_sync_staging_videos
         WHERE run_id = ?`,
      )
      .bind(input.registration.runId)
      .first();

    assert.equal(stored.total, 3);
    assert.equal(stored.distinct_count, 3);
  } finally {
    await mf.dispose();
  }
});

test("BE3 coordinator rejects conflicting retries in real D1", async () => {
  const { mf, db } = await createDatabase();

  try {
    const input = createCoordinatorFixture();

    await uploadStagingCollection(db, input);

    // The same run ID must not accept different manifest metadata.
    // 同じ実行 ID に異なるマニフェスト情報を登録できないこと。
    const conflictingRegistration = {
      ...input,
      registration: {
        ...input.registration,
        collectedAt: "2026-12-28T00:00:00.000Z",
      },
    };

    await assert.rejects(
      uploadStagingCollection(db, conflictingRegistration),
      /conflicts with existing metadata/,
    );

    // An altered chunk must not overwrite previously staged videos.
    // 変更されたチャンクで保存済み動画を上書きできないこと。
    const conflictingChunk = {
      ...input,
      chunks: input.chunks.map((chunk) => ({
        ...chunk,
        videos: chunk.videos.map((video) => ({ ...video })),
      })),
    };

    conflictingChunk.chunks[0].videos[0].title = "Altered Title";

    await assert.rejects(uploadStagingCollection(db, conflictingChunk), /conflict/i);

    const verified = await markStagedCollectionVerified(db, input.registration.runId);

    assert.equal(verified.videoCount, 3);

    const original = await db
      .prepare(
        `SELECT payload_json
         FROM video_sync_staging_videos
         WHERE run_id = ? AND video_id = ?`,
      )
      .bind(input.registration.runId, "sm910001")
      .first();

    assert.equal(JSON.parse(original.payload_json).title, "Coordinator Video 1");
  } finally {
    await mf.dispose();
  }
});

test("BE3 Python-generated staging fixture is accepted by local D1", async () => {
  const { db, mf } = await createDatabase();

  try {
    // Execute the actual Python backend fixture generator.
    // 実際の Python バックエンドのフィクスチャ生成処理を実行する。
    const backendDirectory = fileURLToPath(new URL("../../backend/", import.meta.url));

    const pythonExecutable =
      process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");

    // Run the generator directly with the backend on Python's import path.
    // バックエンドを Python のインポートパスに追加して生成スクリプトを直接実行する。
    const generatedJson = execFileSync(
      pythonExecutable,
      ["test/generate_staging_contract_fixture.py"],
      {
        cwd: backendDirectory,
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
        env: {
          ...process.env,
          PYTHONPATH: [backendDirectory, process.env.PYTHONPATH].filter(Boolean).join(delimiter),
        },
      },
    );

    const fixture = JSON.parse(generatedJson);

    // Confirm the Python manifest agrees with its chunk contents.
    // Python のマニフェストとチャンク内容が一致することを確認する。
    const videos = fixture.chunks.flatMap((chunk) => chunk.videos);

    assert.equal(videos.length, fixture.registration.expectedVideoCount);
    assert.equal(fixture.chunks.length, fixture.registration.expectedChunkCount);

    // Exercise the actual registration and upload coordinator.
    // 実際の登録・アップロードコーディネーターを実行する。
    const uploaded = await uploadStagingCollection(db, fixture);

    assert.equal(uploaded.registrationOutcome, "registered");
    assert.equal(uploaded.uploadedChunks, fixture.registration.expectedChunkCount);

    // Verify the staged records with the TypeScript D1 implementation.
    // TypeScript の D1 実装でステージング済みレコードを検証する。
    const verified = await markStagedCollectionVerified(db, fixture.registration.runId);

    assert.equal(verified.state, "verified");
    assert.equal(verified.videoIdsSha256, fixture.registration.videoIdsSha256);
    assert.equal(verified.videoCount, fixture.registration.expectedVideoCount);

    // Confirm staging has not written to the live videos table.
    // ステージングがメインの videos テーブルに書き込んでいないことを確認する。
    const stored = await db.prepare("SELECT COUNT(*) AS count FROM videos").first();

    assert.equal(stored.count, 0);
  } finally {
    await mf.dispose();
  }
});

test("BE3 accepts a Python-sized UTF-8 staging chunk in local D1", async () => {
  const { db, mf } = await createDatabase();

  try {
    const runId = "98765432-1234-4123-8123-123456789abc";
    const maxBytes = 900 * 1024;

    const video = {
      contentId: "sm900001",
      description: "",
    };

    // Match the Python chunker's compact JSON encoding.
    // Python のチャンク分割処理と同じコンパクトな JSON 形式を使用する。
    const baseVideoBytes = Buffer.byteLength(JSON.stringify(video), "utf8");
    const wrapperBytes = Buffer.byteLength('{"videos":[]}', "utf8");

    const availableBytes = maxBytes - wrapperBytes - baseVideoBytes;

    assert.equal(availableBytes % 3, 0);

    // Japanese characters occupy three UTF-8 bytes each.
    // 日本語の文字は UTF-8 でそれぞれ 3 バイトを使用する。
    video.description = "あ".repeat(availableBytes / 3);

    const pythonSizedBytes = wrapperBytes + Buffer.byteLength(JSON.stringify(video), "utf8");

    assert.equal(pythonSizedBytes, maxBytes);

    const fingerprint = createHash("sha256")
      .update(JSON.stringify([video.contentId]), "utf8")
      .digest("hex");

    await db
      .prepare(
        `INSERT INTO video_sync_staging_runs (
          run_id,
          status,
          source,
          collected_at,
          expected_video_count,
          expected_chunk_count,
          video_ids_sha256
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(runId, "ルーキー", "niconico", "2026-12-29T00:00:00.000Z", 1, 1, fingerprint)
      .run();

    // The real TypeScript staging implementation must accept the chunk.
    // 実際の TypeScript ステージング実装がチャンクを受け付けること。
    const staged = await stageVideoChunk(db, {
      runId,
      chunkIndex: 0,
      videos: [video],
    });

    assert.equal(staged.videoCount, 1);

    const verified = await markStagedCollectionVerified(db, runId);

    assert.equal(verified.state, "verified");
    assert.equal(verified.videoCount, 1);
    assert.equal(verified.videoIdsSha256, fingerprint);

    // Confirm staging never modifies the main video table.
    // ステージングがメインの動画テーブルを変更しないこと。
    const stored = await db.prepare("SELECT COUNT(*) AS count FROM videos").first();

    assert.equal(stored.count, 0);
  } finally {
    await mf.dispose();
  }
});

test("BE3 commits a Python-generated collection through the complete local D1 workflow", async () => {
  const { db, mf } = await createDatabase();

  try {
    const backendDirectory = fileURLToPath(new URL("../../backend/", import.meta.url));

    const pythonExecutable =
      process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");

    // Generate enriched and classified records through the real Python backend.
    // 実際の Python バックエンドを使用して情報補完・分類済みのレコードを生成する。
    const generatedJson = execFileSync(
      pythonExecutable,
      ["test/generate_staging_contract_fixture.py", "--final-sync"],
      {
        cwd: backendDirectory,
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
        env: {
          ...process.env,
          PYTHONPATH: [backendDirectory, process.env.PYTHONPATH].filter(Boolean).join(delimiter),
        },
      },
    );

    const fixture = JSON.parse(generatedJson);
    const { registration, chunks } = fixture;
    const videos = chunks.flatMap((chunk) => chunk.videos);

    assert.equal(videos.length, 5);
    assert.equal(registration.expectedVideoCount, 5);
    assert.equal(registration.expectedChunkCount, 1);

    // Initialize synchronization state without committing any videos.
    // 動画をコミットせずに同期状態のみを初期化する。
    await db
      .prepare(
        `INSERT INTO video_sync_state (status, revision)
         VALUES (?, ?)`,
      )
      .bind(registration.status, 0)
      .run();

    // Register the collection and upload all Python-generated chunks.
    // 収集データを登録し、Python が生成したすべてのチャンクをアップロードする。
    const uploaded = await uploadStagingCollection(db, fixture);

    assert.equal(uploaded.registrationOutcome, "registered");
    assert.equal(uploaded.uploadedChunks, 1);
    assert.equal(uploaded.alreadyReceivedChunks, 0);

    // Verify the exact staged collection before allowing final synchronization.
    // 最終同期を許可する前にステージング済みの収集データを検証する。
    const verified = await markStagedCollectionVerified(db, registration.runId);

    assert.equal(verified.state, "verified");
    assert.equal(verified.videoCount, 5);
    assert.equal(verified.chunkCount, 1);
    assert.equal(verified.videoIdsSha256, registration.videoIdsSha256);

    const beforeCommit = await db.prepare("SELECT COUNT(*) AS count FROM videos").first();

    assert.equal(beforeCommit.count, 0);

    // Execute the actual guarded atomic final synchronization.
    // 実際のガード付きアトミック最終同期を実行する。
    const first = await executeFinalStagingSync(db, registration.runId);

    assert.equal(first.outcome, "committed");
    assert.equal(first.runId, registration.runId);
    assert.equal(first.videoCount, 5);
    assert.equal(first.videoIdsSha256, registration.videoIdsSha256);

    // Check the committed video records and their original metadata.
    // コミットされた動画レコードと元のメタデータを確認する。
    const stored = await db
      .prepare(
        `SELECT
           video_id,
           title,
           status,
           view_count,
           deleted
         FROM videos
         ORDER BY video_id`,
      )
      .all();

    assert.equal(stored.results.length, 5);

    assert.deepEqual(
      stored.results.map((video) => video.video_id),
      videos.map((video) => video.contentId).sort(),
    );

    // Match committed records by video ID, not by database row order.
    // データベースの行順ではなく、動画 ID でコミット済みレコードを照合する。
    const sourceVideosById = new Map(
      videos.map((video) => [video.contentId, video]),
    );

    for (const storedVideo of stored.results) {
      const sourceVideo = sourceVideosById.get(storedVideo.video_id);

      assert.ok(
        sourceVideo,
        `Unexpected committed video ID: ${storedVideo.video_id}`,
      );

      assert.equal(storedVideo.title, sourceVideo.title);
      assert.equal(storedVideo.status, registration.status);
      assert.equal(storedVideo.view_count, sourceVideo.viewCounter);
      assert.equal(storedVideo.deleted, 0);
    }

    // Confirm synchronization revision, completed-run registration and staging state.
    // 同期リビジョン、完了済み実行の登録、ステージング状態を確認する。
    const syncState = await db
      .prepare(
        `SELECT revision
         FROM video_sync_state
         WHERE status = ?`,
      )
      .bind(registration.status)
      .first();

    const completed = await db
      .prepare(
        `SELECT video_count, video_ids_sha256
         FROM video_sync_runs
         WHERE run_id = ?`,
      )
      .bind(registration.runId)
      .first();

    const staging = await db
      .prepare(
        `SELECT state
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(registration.runId)
      .first();

    assert.equal(syncState.revision, 1);
    assert.equal(completed.video_count, 5);
    assert.equal(completed.video_ids_sha256, registration.videoIdsSha256);
    assert.equal(staging.state, "committed");

    // A repeated commit must not modify already committed data.
    // コミットを再実行しても、コミット済みのデータを変更してはならない。
    const beforeRetry = await readFinalCommitState(db);

    const retry = await executeFinalStagingSync(db, registration.runId);

    assert.equal(retry.outcome, "already_committed");
    assert.equal(retry.videoCount, 5);

    const afterRetry = await readFinalCommitState(db);

    assert.deepEqual(afterRetry, beforeRetry);
  } finally {
    await mf.dispose();
  }
});
