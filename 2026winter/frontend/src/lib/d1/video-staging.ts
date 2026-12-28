
/**
 * BE3: Stage one Niconico collection chunk in D1.
 * BE3: ニコニコの収集データの 1 チャンクを D1 にステージングする。
 *
 * The collection run must already exist in video_sync_staging_runs.
 * 収集の実行記録が video_sync_staging_runs にあらかじめ存在する必要がある。
 *
 * This module never modifies the main videos table.
 * このモジュールはメインの videos テーブルを変更しない。
 */

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
}

interface StagingDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<unknown>;
}

export interface StagingVideo {
  contentId: string;
  [key: string]: unknown;
}

export interface StagingChunk {
  runId: string;
  chunkIndex: number;
  videos: StagingVideo[];
}

export interface StagingChunkResult {
  runId: string;
  chunkIndex: number;
  videoCount: number;
  chunkSha256: string;
}

const MAX_CHUNK_VIDEOS = 1000;
const MAX_CHUNK_BYTES = 900 * 1024;

const RUN_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const encoder = new TextEncoder();

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(value),
  );

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Insert one chunk and all its videos in a single batch.
 * 一つのバッチで 1 チャンクとその全動画を挿入する。
 *
 * Repeated uploads fail rather than silently overwriting previously staged data.
 * 再アップロード時はステージング済みのデータを暗黙に上書きせず、処理を失敗させる。
 */
export async function stageVideoChunk(
  database: StagingDatabase,
  input: StagingChunk,
): Promise<StagingChunkResult> {
  if (
    !input ||
    typeof input.runId !== "string" ||
    !RUN_ID_PATTERN.test(input.runId)
  ) {
    throw new Error("Invalid staging run ID");
  }

  if (
    !Number.isSafeInteger(input.chunkIndex) ||
    input.chunkIndex < 0
  ) {
    throw new Error("Invalid staging chunk index");
  }

  if (
    !Array.isArray(input.videos) ||
    input.videos.length === 0 ||
    input.videos.length > MAX_CHUNK_VIDEOS
  ) {
    throw new Error("Invalid staging chunk video count");
  }

  const seenIds = new Set<string>();

  const serializedVideos: {
    videoId: string;
    payloadJson: string;
  }[] = [];

  for (const video of input.videos) {
    if (
      !video ||
      typeof video !== "object" ||
      Array.isArray(video) ||
      typeof video.contentId !== "string" ||
      video.contentId.length === 0 ||
      seenIds.has(video.contentId)
    ) {
      throw new Error("Invalid or duplicate staging video ID");
    }

    seenIds.add(video.contentId);

    let payloadJson: string;

    try {
      payloadJson = JSON.stringify(video);

      if (typeof payloadJson !== "string") {
        throw new Error("Invalid JSON");
      }
    } catch {
      throw new Error("Invalid staging video JSON");
    }

    serializedVideos.push({
      videoId: video.contentId,
      payloadJson,
    });
  }

  // Measure the complete chunk records, including JSON punctuation and UTF-8 multibyte characters.
  // JSON の区切り記号や UTF-8 のマルチバイト文字も含め、チャンクのレコード全体を計測する。
  const canonicalJson = `[${serializedVideos
    .map((video) => video.payloadJson)
    .join(",")}]`;

  if (
    encoder.encode(canonicalJson).byteLength >
    MAX_CHUNK_BYTES
  ) {
    throw new Error("Staging chunk exceeds byte limit");
  }

  const chunkSha256 = await sha256(canonicalJson);
  const runId = input.runId.toLowerCase();

  const prepared: PreparedStatement[] = [];

  // Only an existing pending collection may receive chunks.
  // 既存の pending 状態の収集データのみチャンクを受け付ける。
  // This condition executes inside the batch.
  // この条件はバッチ内で評価する。
  //
  // If the INSERT creates no row, subsequent video inserts must fail their foreign-key constraint.
  // INSERT で行が作成されなければ後続の動画挿入は外部キー制約違反で失敗する必要がある。
  prepared.push(
    database
      .prepare(
        `
        INSERT INTO video_sync_staging_chunks
          (run_id, chunk_index, video_count, chunk_sha256)
        SELECT run_id, ?, ?, ?
        FROM video_sync_staging_runs
        WHERE run_id = ?
          AND state = 'pending'
          AND expected_chunk_count > ?
        `,
      )
      .bind(
        input.chunkIndex,
        serializedVideos.length,
        chunkSha256,
        runId,
        input.chunkIndex,
      ),
  );

  // Store explicit positions within the chunk.
  // チャンク内の位置を明示的に保存する。
  // Each chunk starts at video_index = 0.
  // 各チャンクは video_index = 0 から始まる。
  for (
    let videoIndex = 0;
    videoIndex < serializedVideos.length;
    videoIndex++
  ) {
    const video = serializedVideos[videoIndex];

    prepared.push(
      database
        .prepare(
          `
          INSERT INTO video_sync_staging_videos
            (
              run_id,
              chunk_index,
              video_index,
              video_id,
              payload_json
            )
          VALUES (?, ?, ?, ?, ?)
          `,
        )
        .bind(
          runId,
          input.chunkIndex,
          videoIndex,
          video.videoId,
          video.payloadJson,
        ),
    );
  }

  // The staging chunk, all video records, and all database constraints execute in one atomic transaction.
  // チャンクと全動画レコードのステージング、全 DB 制約のチェックを一つのアトミックなトランザクションで行う。
  await database.batch(prepared);

  return {
    runId,
    chunkIndex: input.chunkIndex,
    videoCount: serializedVideos.length,
    chunkSha256,
  };
}
