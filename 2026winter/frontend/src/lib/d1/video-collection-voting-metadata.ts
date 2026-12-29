/**
 * BE3: Preserve voting metadata across versioned collections.
 * BE3: バージョン付きコレクション間で投票メタデータを引き継ぐ。
 *
 * The revision guard and metadata copy share one D1 transaction.
 * リビジョン検証とメタデータ引き継ぎを一つの D1 トランザクションで実行する。
 *
 * Does not finalize or publish a collection.
 * コレクションの確定や公開は行わない。
 */

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
}

interface BatchResult {
  results: Record<string, unknown>[];
}

interface Database {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<BatchResult[]>;
}

export interface VotingMetadataCopyRequest {
  collectionId: string;
  eventId: string;
  status: string;
  expectedActiveRevision: number;
}

export interface VotingMetadataCopyResult {
  sourceCollectionId: string;
  destinationCollectionId: string;
  copiedVideoCount: number;
  activeRevision: number;
}

export class VotingMetadataCopyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VotingMetadataCopyError";
  }
}

const IDENTIFIER_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

function validateRequest(input: VotingMetadataCopyRequest): void {
  if (
    !input ||
    typeof input.collectionId !== "string" ||
    !IDENTIFIER_PATTERN.test(input.collectionId) ||
    typeof input.eventId !== "string" ||
    !IDENTIFIER_PATTERN.test(input.eventId) ||
    typeof input.status !== "string" ||
    input.status.length === 0 ||
    !Number.isSafeInteger(input.expectedActiveRevision) ||
    input.expectedActiveRevision < 1
  ) {
    throw new VotingMetadataCopyError("Invalid voting metadata copy request");
  }
}

/**
 * Copy voting fields from the active version to a preparing version.
 * 公開中の版から準備中の版へ投票項目をコピーする。
 *
 * D1 batch() executes the validation and copy transactionally.
 * D1 batch() により検証とコピーをトランザクション内で実行する。
 *
 * Existing destination assignments are never overwritten.
 * コピー先の既存設定値は上書きしない。
 */
export async function copyVotingMetadataFromActive(
  database: Database,
  input: VotingMetadataCopyRequest,
): Promise<VotingMetadataCopyResult> {
  validateRequest(input);

  // BE3: Identify the expected source before the transaction.
  // BE3: トランザクション開始前にコピー元を特定する。
  const active = await database
    .prepare(
      `SELECT a.collection_id, a.revision
       FROM video_active_collections AS a
       JOIN video_collection_versions AS v
         ON v.collection_id = a.collection_id
       WHERE a.event_id = ?
         AND a.status = ?
         AND a.revision = ?
         AND v.event_id = a.event_id
         AND v.status = a.status
         AND v.state = 'ready'`,
    )
    .bind(input.eventId, input.status, input.expectedActiveRevision)
    .first();

  if (
    !active ||
    typeof active.collection_id !== "string" ||
    active.collection_id === input.collectionId
  ) {
    throw new VotingMetadataCopyError("Active collection or revision is not valid");
  }

  const sourceCollectionId = active.collection_id;

  // BE3: Revalidate the active pointer and destination in the transaction.
  // BE3: トランザクション内で公開先とコピー先を再検証する。
  const guard = database
    .prepare(
      `SELECT a.collection_id
       FROM video_active_collections AS a
       JOIN video_collection_versions AS src
         ON src.collection_id = a.collection_id
       JOIN video_collection_versions AS dest
         ON dest.collection_id = ?
       WHERE a.event_id = ?
         AND a.status = ?
         AND a.collection_id = ?
         AND a.revision = ?
         AND src.state = 'ready'
         AND src.event_id = a.event_id
         AND src.status = a.status
         AND dest.event_id = a.event_id
         AND dest.status = a.status
         AND dest.state = 'preparing'
         AND dest.collection_id <> a.collection_id`,
    )
    .bind(
      input.collectionId,
      input.eventId,
      input.status,
      sourceCollectionId,
      input.expectedActiveRevision,
    );

  // BE3: The copy is guarded again within its own SQL statement.
  // BE3: コピー文自体でも同じ条件を再検証する。
  const copy = database
    .prepare(
      `UPDATE video_collection_items AS dest
       SET prelim_group_id = (
             SELECT src.prelim_group_id
             FROM video_collection_items AS src
             WHERE src.collection_id = ?
               AND src.video_id = dest.video_id
           ),
           final_group_id = (
             SELECT src.final_group_id
             FROM video_collection_items AS src
             WHERE src.collection_id = ?
               AND src.video_id = dest.video_id
           ),
           prelim_rank = (
             SELECT src.prelim_rank
             FROM video_collection_items AS src
             WHERE src.collection_id = ?
               AND src.video_id = dest.video_id
           ),
           final_rank = (
             SELECT src.final_rank
             FROM video_collection_items AS src
             WHERE src.collection_id = ?
               AND src.video_id = dest.video_id
           )
       WHERE dest.collection_id = ?
         AND dest.prelim_group_id IS NULL
         AND dest.final_group_id IS NULL
         AND dest.prelim_rank IS NULL
         AND dest.final_rank IS NULL

         AND EXISTS (
           SELECT 1
           FROM video_collection_items AS src
           WHERE src.collection_id = ?
             AND src.video_id = dest.video_id
         )

         AND EXISTS (
           SELECT 1
           FROM video_collection_versions AS v
           WHERE v.collection_id = dest.collection_id
             AND v.event_id = ?
             AND v.status = ?
             AND v.state = 'preparing'
         )

         AND EXISTS (
           SELECT 1
           FROM video_active_collections AS a
           JOIN video_collection_versions AS v
             ON v.collection_id = a.collection_id
           WHERE a.event_id = ?
             AND a.status = ?
             AND a.collection_id = ?
             AND a.revision = ?
             AND v.state = 'ready'
             AND v.event_id = a.event_id
             AND v.status = a.status
         )
       RETURNING video_id`,
    )
    .bind(
      sourceCollectionId,
      sourceCollectionId,
      sourceCollectionId,
      sourceCollectionId,
      input.collectionId,
      sourceCollectionId,
      input.eventId,
      input.status,
      input.eventId,
      input.status,
      sourceCollectionId,
      input.expectedActiveRevision,
    );

  // BE3: Both statements execute within one D1 batch transaction.
  // BE3: 両 SQL 文を一つの D1 バッチトランザクションで実行する。
  const results = await database.batch([guard, copy]);

  if (
    results.length !== 2 ||
    !Array.isArray(results[0]?.results) ||
    !Array.isArray(results[1]?.results)
  ) {
    throw new VotingMetadataCopyError("Incomplete voting metadata copy transaction");
  }

  // BE3: The transaction guard distinguishes stale revisions
  // from successful copies containing zero matching videos.
  // BE3: トランザクション内の検証により、古いリビジョンと
  // 共通動画がない正常なコピーを区別する。
  const verified = results[0].results;

  if (verified.length !== 1 || verified[0].collection_id !== sourceCollectionId) {
    throw new VotingMetadataCopyError("Active collection changed before metadata copy");
  }

  // BE3: Do not perform a post-commit revision check.
  // BE3: コミット後のリビジョン再検証は行わない。
  //
  // A later publication does not invalidate an already completed copy.
  // 後続の公開操作によって完了済みのコピーが無効になることはない。
  return {
    sourceCollectionId,
    destinationCollectionId: input.collectionId,
    copiedVideoCount: results[1].results.length,
    activeRevision: input.expectedActiveRevision,
  };
}
