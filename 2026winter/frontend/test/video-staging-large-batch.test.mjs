/**
 * BE3: Local D1 large-batch performance experiments.
 * BE3: ローカル D1 での大規模バッチの性能実験。
 *
 * Uses actual video upsert SQL and the videos schema.
 * 実際の動画 UPSERT 用 SQL と videos スキーマを使用する。
 *
 * No remote D1 access.
 * リモート D1 にはアクセスしない。
 * No production modifications.
 * 本番環境は変更しない。
 * Does not change the final commit size limit.
 * 最終コミットのサイズ上限は変更しない。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { Miniflare, convertV4MiniflareOptions } from "miniflare";

import { buildValidatedStagingPayloads } from "../src/lib/d1/video-staging-payload.ts";

import { buildVideoUpserts } from "../src/lib/d1/video-sql.ts";

const STATUS = "ルーキー";

const DATABASE_ID = "00000000-0000-4000-8000-000000000001";

const SCHEMA_PATH = new URL("../../backend/migrations/0001_create_videos.sql", import.meta.url);

function createVideo(index) {
  return {
    contentId: `sm${10000000 + index}`,
    title: `Performance Video ${index}`,
    userId: 12345,
    userName: "Performance Test Singer",
    startTime: "2026-12-01T12:00:00Z",
    description: `Test description ${index}`,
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

async function createDatabase() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch() { return new Response('OK'); } }",
      compatibilityDate: "2026-12-25",
      d1Databases: {
        DB: DATABASE_ID,
      },
    }),
  );

  try {
    const db = await mf.getD1Database("DB");

    // Only the videos schema is necessary for this isolated upsert performance experiment.
    // この独立した UPSERT 性能実験には videos スキーマのみが必要。
    const sql = readFileSync(SCHEMA_PATH, "utf8");

    // Migration 0001 contains ordinary CREATE TABLE / CREATE INDEX statements, without trigger bodies.
    // マイグレーション 0001 には通常の CREATE TABLE / CREATE INDEX 文があり、トリガー本体は含まれない。
    //
    // Remove full-line SQL comments and execute each complete statement individually.
    // SQL コメントだけの行を除き、完全な文を一つずつ実行する。
    const statements = sql
      .split(/\r?\n/)
      .filter((line) => !/^\s*--/.test(line))
      .join("\n")
      .split(";")
      .map((statement) => statement.trim())
      .filter(Boolean);

    for (const statement of statements) {
      await db.prepare(statement).run();
    }

    return { mf, db };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

/**
 * Measure real video upsert statements in one D1 batch.
 * 実際の動画 UPSERT 文の性能を一つの D1 バッチで測定する。
 *
 * These measurements help establish a safe initial batch size.
 * 測定結果を安全な初期バッチサイズの決定に役立てる。
 * They do not include staging verification, HTTP overhead, or final commit registration.
 * ステージングの検証、HTTP のオーバーヘッド、最終コミットの登録は測定に含めない。
 */
async function measureUpsertBatch(videoCount) {
  const { mf, db } = await createDatabase();

  try {
    const input = Array.from({ length: videoCount }, (_, index) => createVideo(index));

    const validationStarted = performance.now();

    const collection = buildValidatedStagingPayloads(input, STATUS);

    const validated = collection.batches.flatMap((batch) => batch.videos);

    assert.equal(validated.length, videoCount);

    const statements = buildVideoUpserts(validated);

    assert.equal(statements.length, videoCount);

    // Check individual statement limits.
    // 文ごとの上限を確認する。
    // D1's parameter and SQL length limits apply to each statement separately.
    // D1 のパラメータ数と SQL 長の上限は各文に個別に適用される。
    const encoder = new TextEncoder();

    let maxParameters = 0;
    let maxSqlBytes = 0;

    for (const statement of statements) {
      const parameterCount = statement.params.length;
      const sqlBytes = encoder.encode(statement.sql).byteLength;

      assert.ok(parameterCount <= 100, "Exceeded D1 per-statement parameter limit");

      assert.ok(sqlBytes <= 100000, "Exceeded D1 per-statement SQL length limit");

      maxParameters = Math.max(maxParameters, parameterCount);

      maxSqlBytes = Math.max(maxSqlBytes, sqlBytes);
    }

    const validationMs = performance.now() - validationStarted;

    const prepared = statements.map(({ sql, params }) => db.prepare(sql).bind(...params));

    const executionStarted = performance.now();

    // Exactly one transactional batch.
    // トランザクションとして実行するバッチは一つだけ。
    await db.batch(prepared);

    const executionMs = performance.now() - executionStarted;

    const result = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM videos
         WHERE status = ?`,
      )
      .bind(STATUS)
      .first();

    assert.equal(result.count, videoCount);

    const metrics = {
      videos: videoCount,
      statements: statements.length,
      maxParameters,
      maxSqlBytes,
      validationMs: Number(validationMs.toFixed(1)),
      executionMs: Number(executionMs.toFixed(1)),
    };

    console.log(`BE3 D1 batch benchmark: ${JSON.stringify(metrics)}`);

    return metrics;
  } finally {
    await mf.dispose();
  }
}

test("executes 100 video upserts in one D1 batch", async () => {
  const result = await measureUpsertBatch(100);

  assert.equal(result.videos, 100);
});

test("executes 500 video upserts in one D1 batch", async () => {
  const result = await measureUpsertBatch(500);

  assert.equal(result.videos, 500);
});

test("executes 1000 video upserts in one D1 batch", async () => {
  const result = await measureUpsertBatch(1000);

  assert.equal(result.videos, 1000);
});
