/**
 * BE3: Atomically publish a prepared video collection.
 * BE3: 準備済み動画コレクションをアトミックに公開する。
 *
 * Internal use only. No public HTTP endpoint.
 * 内部専用。公開 HTTP エンドポイントは設けない。
 *
 * Publication changes one active collection reference.
 * 公開処理ではアクティブなコレクション参照のみ変更する。
 *
 * The caller must separately verify the staging source and collection contents.
 * 呼び出し元はステージング元とコレクション内容を別途検証すること。
 */

type D1Value = string | number | null;

interface PreparedStatement {
  bind(...values: D1Value[]): PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
}

export interface CollectionPublicationDatabase {
  prepare(sql: string): PreparedStatement;
}

export interface CollectionPublicationRequest {
  eventId: string;
  status: string;
  collectionId: string;
  expectedRevision: number | null;
}

export interface CollectionPublicationResult {
  eventId: string;
  status: string;
  collectionId: string;
  revision: number;
}

export class CollectionPublicationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CollectionPublicationError";
  }
}

function validateRequest(input: CollectionPublicationRequest): void {
  if (
    !input ||
    typeof input.eventId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(input.eventId) ||
    typeof input.collectionId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(input.collectionId) ||
    typeof input.status !== "string" ||
    input.status.trim().length === 0 ||
    (input.expectedRevision !== null &&
      (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision <= 0))
  ) {
    throw new CollectionPublicationError("Invalid publication request");
  }
}

/**
 * Atomically switch the active version using optimistic concurrency.
 * 楽観的同時実行制御でアクティブなバージョンを切り替える。
 *
 * expectedRevision = null:
 * expectedRevision = null：
 * Publish the first collection for an event and status.
 * イベント・参加区分の初回公開。
 *
 * expectedRevision > 0:
 * expectedRevision > 0：
 * Replace an existing active collection only at that revision.
 * 指定リビジョンと一致する場合のみ公開先を変更する。
 *
 * The database triggers independently enforce readiness.
 * 準備完了状態は DB トリガーでも検証する。
 */
export async function publishVersionedCollection(
  database: CollectionPublicationDatabase,
  input: CollectionPublicationRequest,
): Promise<CollectionPublicationResult> {
  validateRequest(input);

  let row: Record<string, unknown> | null;

  if (input.expectedRevision === null) {
    // BE3: Initial publication succeeds only when no active row exists.
    // BE3: 初回公開はアクティブな行が存在しない場合のみ成功する。
    row = await database
      .prepare(
        `
        INSERT INTO video_active_collections
          (event_id, status, collection_id, revision)
        VALUES (?, ?, ?, 1)
        ON CONFLICT(event_id, status) DO NOTHING
        RETURNING revision
        `,
      )
      .bind(input.eventId, input.status, input.collectionId)
      .first();
  } else {
    // BE3: The revision comparison and pointer change are one SQL operation.
    // BE3: リビジョン比較と公開先変更を一つの SQL 操作で実行する。
    row = await database
      .prepare(
        `
        UPDATE video_active_collections
        SET collection_id = ?,
            revision = revision + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE event_id = ?
          AND status = ?
          AND revision = ?
        RETURNING revision
        `,
      )
      .bind(input.collectionId, input.eventId, input.status, input.expectedRevision)
      .first();
  }

  // BE3: Never report success if the publication was not applied.
  // BE3: 公開先が変更されていない場合は成功を返さない。
  if (
    !row ||
    typeof row.revision !== "number" ||
    !Number.isSafeInteger(row.revision) ||
    row.revision <= 0
  ) {
    throw new CollectionPublicationError("Publication was rejected or revision has changed");
  }

  return {
    eventId: input.eventId,
    status: input.status,
    collectionId: input.collectionId,
    revision: row.revision,
  };
}
