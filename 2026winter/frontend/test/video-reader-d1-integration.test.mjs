/**
 * BE3: Integration tests for the read-only D1 video adapter.
 * BE3: 読み取り専用 D1 動画アダプターの統合テスト。
 *
 * Uses an isolated local Miniflare database.
 * 独立したローカル Miniflare データベースを使用する。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { Miniflare, convertV4MiniflareOptions } from "miniflare";

import { fetchVideosD1, VideoReadError } from "../src/lib/d1/video-reader.ts";

const DATABASE_ID = "00000000-0000-4000-8000-000000000001";

const SCHEMA_PATH = new URL("../../backend/migrations/0001_create_videos.sql", import.meta.url);

async function createDatabase() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch() { return new Response('OK'); } }",
      compatibilityDate: "2026-12-06",
      d1Databases: {
        DB: DATABASE_ID,
      },
    }),
  );

  try {
    const db = await mf.getD1Database("DB");

    const schema = readFileSync(SCHEMA_PATH, "utf8");

    // BE3: Apply the actual initial video schema.
    // BE3: 実際の初期動画スキーマを適用する。
    const statements = schema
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

async function seedVideos(db) {
  const videos = [
    {
      id: "sm91000001",
      title: "Visible Rookie",
      status: "ルーキー",
      excluded: 0,
      deleted: 0,
      prelimGroup: 2,
      prelimRank: 1,
      finalGroup: 4,
      finalRank: 3,
    },
    {
      id: "sm91000002",
      title: "Excluded Rookie",
      status: "ルーキー",
      excluded: 1,
      deleted: 0,
      prelimGroup: 2,
      prelimRank: 2,
      finalGroup: null,
      finalRank: null,
    },
    {
      id: "sm91000003",
      title: "Deleted Rookie",
      status: "ルーキー",
      excluded: 0,
      deleted: 1,
      prelimGroup: 3,
      prelimRank: 2,
      finalGroup: null,
      finalRank: null,
    },
    {
      id: "sm91000004",
      title: "Other Status",
      status: "その他",
      excluded: 0,
      deleted: 0,
      prelimGroup: null,
      prelimRank: null,
      finalGroup: null,
      finalRank: null,
    },
    {
      id: "sm91000005",
      title: "Unassigned Rookie",
      status: "ルーキー",
      excluded: 0,
      deleted: 0,
      prelimGroup: null,
      prelimRank: null,
      finalGroup: null,
      finalRank: null,
    },
  ];

  for (const video of videos) {
    await db
      .prepare(
        `INSERT INTO videos (
          video_id, title, user_id, user_name,
          posted_at, description, video_url, thumbnail_url,
          status, excluded, deleted,
          prelim_group_id, prelim_rank,
          final_group_id, final_rank
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        video.id,
        video.title,
        "12345",
        "Test Singer",
        "2026-12-01T12:00:00Z",
        "Test description",
        `https://www.nicovideo.jp/watch/${video.id}`,
        "https://example.com/thumbnail.jpg",
        video.status,
        video.excluded,
        video.deleted,
        video.prelimGroup,
        video.prelimRank,
        video.finalGroup,
        video.finalRank,
      )
      .run();
  }
}

test("D1 reader matches the video sheet contract", async () => {
  const { mf, db } = await createDatabase();

  try {
    await seedVideos(db);

    // BE3: Only visible videos from the requested status.
    // BE3: 指定区分の公開対象動画のみを取得する。
    const videos = await fetchVideosD1(db, "ルーキー");

    assert.deepEqual(
      videos.map((video) => video.videoId),
      ["sm91000001", "sm91000005"],
    );

    assert.equal(videos[0].title, "Visible Rookie");
    assert.equal(videos[0].creatorId, "12345");
    assert.equal(videos[0].creator, "Test Singer");
    assert.equal(videos[0].publishedAt, "2026-12-01T12:00:00Z");

    assert.equal(videos[0].videoUrl, "https://www.nicovideo.jp/watch/sm91000001");

    assert.equal(videos[0].group, undefined);
    assert.equal(videos[0].rank, undefined);

    // BE3: Preliminary voting columns.
    // BE3: 予選の投票カラム。
    const prelim = await fetchVideosD1(db, "ルーキー", {
      group_id: "prelim_group_id",
      rank: "prelim_rank",
    });

    assert.equal(prelim[0].group, 2);
    assert.equal(prelim[0].rank, 1);
    assert.equal(prelim[1].group, undefined);
    assert.equal(prelim[1].rank, undefined);

    // BE3: Final voting columns.
    // BE3: 決勝の投票カラム。
    const finals = await fetchVideosD1(db, "ルーキー", {
      group_id: "final_group_id",
      rank: "final_rank",
    });

    assert.equal(finals[0].group, 4);
    assert.equal(finals[0].rank, 3);

    // BE3: Status filtering and empty results.
    // BE3: 参加区分による絞り込みと空の結果。
    const other = await fetchVideosD1(db, "その他");
    assert.deepEqual(
      other.map((video) => video.videoId),
      ["sm91000004"],
    );

    assert.deepEqual(await fetchVideosD1(db, "未登録"), []);

    // BE3: Reject invalid status and unsupported stage columns.
    // BE3: 不正な参加区分と未許可のカラムを拒否する。
    await assert.rejects(fetchVideosD1(db, ""), VideoReadError);

    await assert.rejects(
      fetchVideosD1(db, "ルーキー", {
        group_id: "video_id",
        rank: "prelim_rank",
      }),
      VideoReadError,
    );
  } finally {
    await mf.dispose();
  }
});
