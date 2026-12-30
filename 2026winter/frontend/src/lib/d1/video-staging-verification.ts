/**
 * BE3: Read-only verification of a staged video collection.
 * BE3: ステージング済みの動画収集データの読み取り専用検証。
 *
 * Does not change staging state or write to videos.
 * ステージング状態の変更も videos への書き込みも行わない。
 */

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
}

interface ReadDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<Array<{ results: Record<string, unknown>[] }>>;
}

export interface StagedCollectionVerification {
  runId: string;
  status: string;
  videoCount: number;
  chunkCount: number;
  videoIdsSha256: string;
  stagingRevision: number;
}

export class StagingVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingVerificationError";
  }
}

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

const encoder = new TextEncoder();

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Compare strings by Unicode code point, matching Python's sorted().
 * Python の sorted() と同じ Unicode コードポイント順で文字列を比較する。
 *
 * JavaScript's default sort compares UTF-16 code units instead.
 * JavaScript の標準 sort は代わりに UTF-16 コードユニットで比較する。
 */
function compareUnicodeCodePoints(left: string, right: string): number {
  const leftPoints = Array.from(left);
  const rightPoints = Array.from(right);

  const limit = Math.min(leftPoints.length, rightPoints.length);

  for (let index = 0; index < limit; index++) {
    const leftPoint = leftPoints[index].codePointAt(0)!;
    const rightPoint = rightPoints[index].codePointAt(0)!;

    if (leftPoint !== rightPoint) {
      return leftPoint < rightPoint ? -1 : 1;
    }
  }

  return Math.sign(leftPoints.length - rightPoints.length);
}

function requireRecord(value: unknown, description: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new StagingVerificationError(`Invalid ${description}`);
  }

  return value as Record<string, unknown>;
}

function requireInteger(value: unknown, description: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new StagingVerificationError(`Invalid ${description}`);
  }

  return value;
}

/**
 * Verify all staged chunks and their video records.
 * ステージング済みの全チャンクと各動画レコードを検証する。
 *
 * Video records are reconstructed using their explicit video_index values rather than SQLite row ordering.
 * 動画レコードは SQLite の行順に依存せず、明示された video_index の値で復元する。
 */
export async function verifyStagedVideoCollection(
  database: ReadDatabase,
  inputRunId: string,
): Promise<StagedCollectionVerification> {
  if (typeof inputRunId !== "string" || !RUN_ID_PATTERN.test(inputRunId)) {
    throw new StagingVerificationError("Invalid staging run ID");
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

  if (
    !Array.isArray(results) ||
    results.length !== 3 ||
    results.some((result) => !Array.isArray(result?.results))
  ) {
    throw new StagingVerificationError("Invalid staging database response");
  }

  const [runRows, chunkRows, videoRows] = results.map((result) => result.results);

  if (runRows.length !== 1) {
    throw new StagingVerificationError("Staging collection not found");
  }

  const run = requireRecord(runRows[0], "staging run");

  if (
    run.run_id !== runId ||
    run.source !== "niconico" ||
    run.state !== "pending" ||
    typeof run.status !== "string" ||
    !run.status
  ) {
    throw new StagingVerificationError("Invalid staging collection state or metadata");
  }

  const expectedVideoCount = requireInteger(run.expected_video_count, "expected video count");

  const expectedChunkCount = requireInteger(run.expected_chunk_count, "expected chunk count");

  const stagingRevision = requireInteger(run.staging_revision, "staging revision");

  if (stagingRevision < 0) {
    throw new StagingVerificationError("Invalid staging revision");
  }

  if (expectedVideoCount <= 0 || expectedChunkCount <= 0) {
    throw new StagingVerificationError("Invalid expected collection totals");
  }

  if (chunkRows.length !== expectedChunkCount) {
    throw new StagingVerificationError("Staging chunk count mismatch");
  }

  if (videoRows.length !== expectedVideoCount) {
    throw new StagingVerificationError("Staging video count mismatch");
  }

  const videosByChunk = new Map<
    number,
    {
      videoIndex: number;
      videoId: string;
      payloadJson: string;
    }[]
  >();

  const allVideoIds = new Set<string>();

  for (const rowValue of videoRows) {
    const row = requireRecord(rowValue, "staged video");

    const chunkIndex = requireInteger(row.chunk_index, "video chunk index");

    const videoIndex = requireInteger(row.video_index, "video index");

    if (videoIndex < 0) {
      throw new StagingVerificationError("Invalid staged video index");
    }

    if (typeof row.video_id !== "string" || !row.video_id || typeof row.payload_json !== "string") {
      throw new StagingVerificationError("Invalid staged video record");
    }

    let payload: unknown;

    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      throw new StagingVerificationError("Invalid staged video JSON");
    }

    const video = requireRecord(payload, "staged video payload");

    if (video.contentId !== row.video_id) {
      throw new StagingVerificationError("Staged video ID does not match payload");
    }

    if (allVideoIds.has(row.video_id)) {
      throw new StagingVerificationError("Duplicate staged video ID");
    }

    allVideoIds.add(row.video_id);

    const items = videosByChunk.get(chunkIndex) ?? [];

    items.push({
      videoIndex,
      videoId: row.video_id,
      payloadJson: row.payload_json,
    });

    videosByChunk.set(chunkIndex, items);
  }

  for (let index = 0; index < chunkRows.length; index++) {
    const chunk = requireRecord(chunkRows[index], "staging chunk");

    const chunkIndex = requireInteger(chunk.chunk_index, "chunk index");

    const expectedCount = requireInteger(chunk.video_count, "chunk video count");

    if (chunkIndex !== index) {
      throw new StagingVerificationError("Missing or unexpected staging chunk index");
    }

    const items = videosByChunk.get(index) ?? [];

    // All video positions must be consecutive, beginning at zero for each chunk.
    // 動画の位置はチャンクごとに 0 から始まる連番であること。
    for (let videoIndex = 0; videoIndex < items.length; videoIndex++) {
      if (items[videoIndex].videoIndex !== videoIndex) {
        throw new StagingVerificationError("Missing or unexpected staged video index");
      }
    }

    if (expectedCount <= 0 || expectedCount > 1000 || items.length !== expectedCount) {
      throw new StagingVerificationError("Staging chunk video count mismatch");
    }

    if (typeof chunk.chunk_sha256 !== "string" || !SHA256_PATTERN.test(chunk.chunk_sha256)) {
      throw new StagingVerificationError("Invalid staging chunk checksum");
    }

    const serializedChunk = `[${items.map((item) => item.payloadJson).join(",")}]`;

    const actualChecksum = await sha256(serializedChunk);

    if (actualChecksum !== chunk.chunk_sha256) {
      throw new StagingVerificationError("Staging chunk checksum mismatch");
    }
  }

  const expectedFingerprint = run.video_ids_sha256;

  if (typeof expectedFingerprint !== "string" || !SHA256_PATTERN.test(expectedFingerprint)) {
    throw new StagingVerificationError("Invalid collection fingerprint");
  }

  // Match Python's sorted() by comparing Unicode code points.
  // Unicode コードポイントで比較し、Python の sorted() と一致させる。
  const canonicalIds = JSON.stringify([...allVideoIds].sort(compareUnicodeCodePoints));

  const actualFingerprint = await sha256(canonicalIds);

  if (actualFingerprint !== expectedFingerprint) {
    throw new StagingVerificationError("Staging collection fingerprint mismatch");
  }

  return {
    runId,
    status: run.status,
    videoCount: expectedVideoCount,
    chunkCount: expectedChunkCount,
    videoIdsSha256: actualFingerprint,
    stagingRevision,
  };
}
