/**
 * BE3: Compare a proposed chunk with D1 staging data.
 * BE3: 受け取ったチャンクを D1 のステージングデータと比較する。
 *
 * Read-only. Never inserts, updates, or deletes records.
 * 読み取り専用で、レコードの挿入・更新・削除は行わない。
 *
 * An identical result requires the stored chunk metadata and every ordered video payload to match.
 * 同一と判定するには保存済みのチャンクメタデータと全動画のペイロードが順序も含めて一致する必要がある。
 */

import type { StagingChunk } from "./video-staging.ts";

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
}

interface ComparisonDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<Array<{ results: Record<string, unknown>[] }>>;
}

export type StagingChunkComparison = "missing" | "identical" | "conflict";

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_CHUNK_VIDEOS = 1000;
const MAX_CHUNK_BYTES = 900 * 1024;

const encoder = new TextEncoder();

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Compare a proposed chunk with the stored records.
 * 受け取ったチャンクを保存済みレコードと比較する。
 *
 * "missing" means the run exists but this chunk has not yet been staged.
 * "missing" は実行記録が存在し、このチャンクが未登録であることを示す。
 *
 * "identical" means every ordered video record matches.
 * "identical" は全動画レコードが順序も含めて一致することを示す。
 *
 * "conflict" means existing records differ or are inconsistent with their stored metadata.
 * "conflict" は既存レコードが異なるか、保存済みメタデータと整合しないことを示す。
 *
 * Closed collections reject comparisons intended for upload retries.
 * 受付終了後の収集データでは再アップロード用の比較を拒否する。
 */
export async function compareStagedVideoChunk(
  database: ComparisonDatabase,
  input: StagingChunk,
): Promise<StagingChunkComparison> {
  if (!input || typeof input.runId !== "string" || !RUN_ID_PATTERN.test(input.runId)) {
    throw new Error("Invalid staging run ID");
  }

  if (!Number.isSafeInteger(input.chunkIndex) || input.chunkIndex < 0) {
    throw new Error("Invalid staging chunk index");
  }

  if (
    !Array.isArray(input.videos) ||
    input.videos.length === 0 ||
    input.videos.length > MAX_CHUNK_VIDEOS
  ) {
    throw new Error("Invalid staging chunk video count");
  }

  const expectedPayloads: string[] = [];
  const seenIds = new Set<string>();

  for (const video of input.videos) {
    if (
      !video ||
      typeof video !== "object" ||
      Array.isArray(video) ||
      typeof video.contentId !== "string" ||
      !video.contentId ||
      seenIds.has(video.contentId)
    ) {
      throw new Error("Invalid or duplicate staging video ID");
    }

    seenIds.add(video.contentId);

    try {
      const serialized = JSON.stringify(video);

      if (typeof serialized !== "string") {
        throw new Error("Invalid JSON");
      }

      expectedPayloads.push(serialized);
    } catch {
      throw new Error("Invalid staging video JSON");
    }
  }

  const expectedJson = `[${expectedPayloads.join(",")}]`;

  if (encoder.encode(expectedJson).byteLength > MAX_CHUNK_BYTES) {
    throw new Error("Staging chunk exceeds byte limit");
  }

  const expectedChecksum = await sha256(expectedJson);
  const runId = input.runId.toLowerCase();

  const queries = [
    database
      .prepare(
        `SELECT state, expected_chunk_count
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(runId),

    database
      .prepare(
        `SELECT video_count, chunk_sha256
         FROM video_sync_staging_chunks
         WHERE run_id = ? AND chunk_index = ?`,
      )
      .bind(runId, input.chunkIndex),

    database
      .prepare(
        `SELECT video_index, video_id, payload_json
         FROM video_sync_staging_videos
         WHERE run_id = ? AND chunk_index = ?
         ORDER BY video_index ASC`,
      )
      .bind(runId, input.chunkIndex),
  ];

  const results = await database.batch(queries);

  if (
    !Array.isArray(results) ||
    results.length !== 3 ||
    results.some((result) => !Array.isArray(result?.results))
  ) {
    throw new Error("Invalid staging comparison response");
  }

  const [runRows, chunkRows, videoRows] = results.map((result) => result.results);

  if (runRows.length !== 1) {
    throw new Error("Staging collection not found");
  }

  const run = runRows[0];

  if (run.state !== "pending") {
    throw new Error("Staging collection is not pending");
  }

  if (
    typeof run.expected_chunk_count !== "number" ||
    !Number.isSafeInteger(run.expected_chunk_count) ||
    input.chunkIndex >= run.expected_chunk_count
  ) {
    throw new Error("Staging chunk index is out of range");
  }

  if (chunkRows.length === 0) {
    if (videoRows.length !== 0) {
      return "conflict";
    }

    return "missing";
  }

  if (chunkRows.length !== 1) {
    return "conflict";
  }

  const chunk = chunkRows[0];

  if (
    chunk.video_count !== expectedPayloads.length ||
    chunk.chunk_sha256 !== expectedChecksum ||
    videoRows.length !== expectedPayloads.length
  ) {
    return "conflict";
  }

  const actualPayloads: string[] = [];

  for (let index = 0; index < videoRows.length; index++) {
    const row = videoRows[index];
    const expectedVideo = input.videos[index];

    if (
      row.video_index !== index ||
      row.video_id !== expectedVideo.contentId ||
      typeof row.payload_json !== "string" ||
      row.payload_json !== expectedPayloads[index]
    ) {
      return "conflict";
    }

    actualPayloads.push(row.payload_json);
  }

  // Check the stored checksum against the actual records, not merely against the incoming request.
  // 保存済みチェックサムを受信リクエストだけでなく実際のレコードとも照合する。
  const actualChecksum = await sha256(`[${actualPayloads.join(",")}]`);

  if (actualChecksum !== chunk.chunk_sha256) {
    return "conflict";
  }

  return "identical";
}
