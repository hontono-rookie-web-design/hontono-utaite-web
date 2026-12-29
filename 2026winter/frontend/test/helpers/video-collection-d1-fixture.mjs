/**
 * BE3: Shared isolated D1 fixtures for versioned collection tests.
 * BE3: バージョン付きコレクションテスト用の独立した D1 共通フィクスチャ。
 *
 * Applies migrations 0001–0009; never accesses remote D1.
 * マイグレーション 0001～0009 を適用し、リモート D1 には接続しない。
 */

import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

import { Miniflare, convertV4MiniflareOptions } from "miniflare";

import {
  appendVersionedVideoBatch,
  registerVersionedCollection,
} from "../../src/lib/d1/video-collection-writer.ts";
import { finalizeVersionedCollection } from "../../src/lib/d1/video-collection-finalizer.ts";

export const EVENT_ID = "2026winter";
export const STATUS = "ルーキー";

const DATABASE_ID = "00000000-0000-4000-8000-000000000001";
const MIGRATIONS_DIR = new URL("../../../backend/migrations/", import.meta.url);
const COLLECTED_AT = "2026-12-01T12:00:00Z";

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Split statements while keeping multi-statement trigger bodies intact.
 * トリガー本体を分割せずに SQL 文を分離する。
 */
function splitMigrationStatements(sql) {
  const statements = [];
  const current = [];
  let insideTrigger = false;

  for (const line of sql.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("--")) continue;

    if (/^CREATE\s+(?:TEMP\s+)?TRIGGER\b/i.test(trimmed)) {
      insideTrigger = true;
    }
    current.push(line);
    const complete = insideTrigger ? /^END\s*;\s*$/i.test(trimmed) : trimmed.endsWith(";");
    if (complete) {
      statements.push(current.join("\n"));
      current.length = 0;
      insideTrigger = false;
    }
  }

  if (current.length !== 0) throw new Error("Incomplete BE3 migration statement");
  return statements;
}

export async function createDatabase() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch() { return new Response('OK'); } }",
      compatibilityDate: "2026-12-06",
      d1Databases: { DB: DATABASE_ID },
    }),
  );

  try {
    const db = await mf.getD1Database("DB");
    // BE3: Discover actual migration filenames instead of guessing their names.
    // BE3: ファイル名を推測せず実際のマイグレーションを検出する。
    const migrations = readdirSync(MIGRATIONS_DIR)
      .filter((name) => /^000[1-9]_.*\.sql$/.test(name))
      .sort();
    if (
      migrations.length !== 9 ||
      migrations.some((name, index) => !name.startsWith(String(index + 1).padStart(4, "0") + "_"))
    ) {
      throw new Error("Expected migrations 0001 through 0009");
    }
    for (const filename of migrations) {
      const sql = readFileSync(new URL(filename, MIGRATIONS_DIR), "utf8");
      for (const statement of splitMigrationStatements(sql)) {
        await db.prepare(statement).run();
      }
    }
    return { mf, db };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

export function createTestVideo(index, status = STATUS) {
  return {
    contentId: `sm${91000000 + index}`,
    title: `Test Video ${index}`,
    userId: 12345,
    userName: "Test Singer",
    startTime: COLLECTED_AT,
    description: `Description ${index}`,
    lengthSeconds: 180,
    viewCounter: 1000,
    likeCounter: 10,
    commentCounter: 5,
    mylistCounter: 3,
    thumbnailUrl: "https://example.com/thumbnail.jpg",
    status,
    excluded: false,
  };
}

/**
 * Seed one frozen staging run corresponding to the supplied videos.
 * 指定された動画に対応する検証済みステージング実行を作成する。
 */
export async function seedVerifiedStaging(db, videos, status = STATUS) {
  if (!Array.isArray(videos) || videos.length < 1 || videos.length > 1000) {
    throw new Error("Invalid staging fixture video count");
  }
  if (videos.some((video) => video.status !== status)) {
    throw new Error("Staging fixture status mismatch");
  }

  const runId = randomUUID();
  const fingerprint = sha256(JSON.stringify(videos.map((v) => v.contentId).sort()));
  const chunkHash = sha256(JSON.stringify(videos));

  await db
    .prepare(
      `INSERT INTO video_sync_staging_runs
      (run_id, status, source, collected_at,
       expected_video_count, expected_chunk_count, video_ids_sha256)
     VALUES (?, ?, 'niconico', ?, ?, 1, ?)`,
    )
    .bind(runId, status, COLLECTED_AT, videos.length, fingerprint)
    .run();

  await db
    .prepare(
      `INSERT INTO video_sync_staging_chunks
      (run_id, chunk_index, video_count, chunk_sha256)
     VALUES (?, 0, ?, ?)`,
    )
    .bind(runId, videos.length, chunkHash)
    .run();

  for (const [index, video] of videos.entries()) {
    await db
      .prepare(
        `INSERT INTO video_sync_staging_videos
        (run_id, chunk_index, video_index, video_id, payload_json)
       VALUES (?, 0, ?, ?, ?)`,
      )
      .bind(runId, index, video.contentId, JSON.stringify(video))
      .run();
  }

  await db
    .prepare(
      `UPDATE video_sync_staging_runs
     SET state = 'verified'
     WHERE run_id = ? AND state = 'pending'`,
    )
    .bind(runId)
    .run();
  return runId;
}

/**
 * Create a collection, optionally finalizing through verified staging.
 * コレクションを作成し、必要に応じて検証済みステージングで確定する。
 */
export async function createTestCollection(
  db,
  collectionId,
  { eventId = EVENT_ID, status = STATUS, count = 2, ready = true } = {},
) {
  const videos = Array.from({ length: count }, (_, index) => createTestVideo(index, status));
  await registerVersionedCollection(db, {
    collectionId,
    eventId,
    status,
    expectedVideoCount: count,
  });
  for (let index = 0; index < videos.length; index += 50) {
    await appendVersionedVideoBatch(db, collectionId, videos.slice(index, index + 50));
  }
  if (ready) {
    const runId = await seedVerifiedStaging(db, videos, status);
    await finalizeVersionedCollection(db, { collectionId, eventId, runId });
  }
  return videos;
}
