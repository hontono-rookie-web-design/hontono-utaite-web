/**
 * BE3: Read and verify a frozen staging collection.
 * BE3: 変更を禁止したステージングデータを読み取り、検証する。
 *
 * Read-only. Does not authorize or execute a sync.
 * 読み取り専用で、同期の許可や実行は行わない。
 *
 * Checks the manifest, chunk hashes, video positions, video identities and staging revision.
 * マニフェスト、チャンクのハッシュ、動画の位置と識別情報、ステージングリビジョンを確認する。
 */

import type { StagedCollectionVerification } from "./video-staging-verification.ts";

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
}

interface QueryResult {
  results: Record<string, unknown>[];
}

interface SnapshotDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<QueryResult[]>;
}

export interface VerifiedStagingSnapshot {
  verification: StagedCollectionVerification;
  videos: unknown[];
}

export class StagingSnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingSnapshotError";
  }
}

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const HASH_PATTERN = /^[0-9a-f]{64}$/;

function fail(message: string): never {
  throw new StagingSnapshotError(message);
}

function integer(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Load a complete, verified collection from D1.
 * 完全な検証済み収集データを D1 から読み込む。
 *
 * Staging triggers must prohibit changes to the collection after it becomes verified.
 * 検証済みになった収集データの変更はステージングのトリガーで禁止すること。
 *
 * The resulting verification object is intended for the guarded final registration statement.
 * 検証結果のオブジェクトはガード付きの最終登録文で使用する想定。
 */
export async function loadVerifiedStagingSnapshot(
  database: SnapshotDatabase,
  inputRunId: string,
): Promise<VerifiedStagingSnapshot> {
  if (typeof inputRunId !== "string" || !RUN_ID_PATTERN.test(inputRunId)) {
    return fail("Invalid staging run ID");
  }

  const runId = inputRunId.toLowerCase();

  const queries = [
    database
      .prepare(
        `SELECT
           run_id,
           status,
           source,
           state,
           expected_video_count,
           expected_chunk_count,
           video_ids_sha256,
           staging_revision
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(runId),

    database
      .prepare(
        `SELECT
           chunk_index,
           video_count,
           chunk_sha256
         FROM video_sync_staging_chunks
         WHERE run_id = ?
         ORDER BY chunk_index ASC`,
      )
      .bind(runId),

    database
      .prepare(
        `SELECT
           chunk_index,
           video_index,
           video_id,
           payload_json
         FROM video_sync_staging_videos
         WHERE run_id = ?
         ORDER BY chunk_index ASC, video_index ASC`,
      )
      .bind(runId),
  ];

  const results = await database.batch(queries);

  if (results.length !== 3 || !results.every((result) => Array.isArray(result.results))) {
    return fail("Incomplete staging snapshot query");
  }

  const runs = results[0].results;
  const chunks = results[1].results;
  const rows = results[2].results;

  if (runs.length !== 1) {
    return fail("Staging collection not found");
  }

  const run = runs[0];

  if (
    run.run_id !== runId ||
    run.source !== "niconico" ||
    run.state !== "verified" ||
    typeof run.status !== "string" ||
    run.status.length === 0
  ) {
    return fail("Staging collection is not verified");
  }

  if (
    !integer(run.expected_video_count) ||
    run.expected_video_count <= 0 ||
    !integer(run.expected_chunk_count) ||
    run.expected_chunk_count <= 0 ||
    !integer(run.staging_revision) ||
    run.staging_revision < 0 ||
    typeof run.video_ids_sha256 !== "string" ||
    !HASH_PATTERN.test(run.video_ids_sha256)
  ) {
    return fail("Invalid staging manifest");
  }

  if (chunks.length !== run.expected_chunk_count || rows.length !== run.expected_video_count) {
    return fail("Incomplete staged collection");
  }

  const videos: unknown[] = [];
  const videoIds: string[] = [];
  const seenIds = new Set<string>();

  let position = 0;

  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const chunk = chunks[chunkIndex];

    if (
      chunk.chunk_index !== chunkIndex ||
      !integer(chunk.video_count) ||
      chunk.video_count <= 0 ||
      chunk.video_count > 1000 ||
      typeof chunk.chunk_sha256 !== "string" ||
      !HASH_PATTERN.test(chunk.chunk_sha256)
    ) {
      return fail("Invalid staging chunk metadata");
    }

    const serializedVideos: string[] = [];

    for (let videoIndex = 0; videoIndex < chunk.video_count; videoIndex++) {
      const row = rows[position++];

      if (
        !row ||
        row.chunk_index !== chunkIndex ||
        row.video_index !== videoIndex ||
        typeof row.video_id !== "string" ||
        typeof row.payload_json !== "string"
      ) {
        return fail("Invalid staged video ordering");
      }

      let payload: unknown;

      try {
        payload = JSON.parse(row.payload_json);
      } catch {
        return fail("Invalid staged video JSON");
      }

      if (
        !payload ||
        typeof payload !== "object" ||
        Array.isArray(payload) ||
        (payload as Record<string, unknown>).contentId !== row.video_id
      ) {
        return fail("Staged video identity mismatch");
      }

      if (seenIds.has(row.video_id)) {
        return fail("Duplicate staged video ID");
      }

      seenIds.add(row.video_id);
      videoIds.push(row.video_id);
      serializedVideos.push(row.payload_json);
      videos.push(payload);
    }

    const chunkDigest = await sha256(`[${serializedVideos.join(",")}]`);

    if (chunkDigest !== chunk.chunk_sha256) {
      return fail("Staging chunk checksum mismatch");
    }
  }

  if (position !== rows.length) {
    return fail("Unexpected staged video records");
  }

  const idsDigest = await sha256(JSON.stringify(videoIds.sort()));

  if (idsDigest !== run.video_ids_sha256) {
    return fail("Staging collection fingerprint mismatch");
  }

  return {
    verification: {
      runId,
      status: run.status,
      videoCount: run.expected_video_count,
      chunkCount: run.expected_chunk_count,
      videoIdsSha256: run.video_ids_sha256,
      stagingRevision: run.staging_revision,
    },
    videos,
  };
}
