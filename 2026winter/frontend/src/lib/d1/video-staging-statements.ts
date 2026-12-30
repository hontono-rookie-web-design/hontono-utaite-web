/**
 * BE3: Assemble upsert-only statements from a verified staging snapshot.
 * BE3: 検証済みのステージングスナップショットから UPSERT 文のみを組み立てる。
 *
 * SQL generation only. No database execution.
 * SQL の生成のみを行い、データベースでは実行しない。
 *
 * This is not the complete atomic commit protocol.
 * アトミックなコミット手順の一部のみを扱う。
 */

import type { VerifiedStagingSnapshot } from "./video-staging-snapshot.ts";
import { buildValidatedStagingPayloads } from "./video-staging-payload.ts";
import { buildVideoUpserts, type D1Statement } from "./video-sql.ts";

/**
 * Temporary conservative limit for the initial single-transaction implementation.
 * 初期の単一トランザクション実装向けの暫定的で保守的な上限。
 *
 * Larger collections must fail closed until the final transaction's actual D1 limits are established.
 * 最終トランザクションの実際の D1 上限が確定するまで、上限を超える収集データは拒否すること。
 */
export const MAX_INITIAL_COMMIT_VIDEOS = 100;

export interface StagingUpsertStatements {
  status: string;
  videoCount: number;
  upserts: D1Statement[];
}

export class StagingStatementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingStatementError";
  }
}

/**
 * Build validated video upserts from staged records.
 * ステージング済みレコードから検証済みの動画 UPSERT 文を構築する。
 *
 * Never accepts a separately supplied video payload.
 * 別途指定された動画ペイロードは受け付けない。
 * Never generates deletion statements.
 * 削除文は一切生成しない。
 *
 * The caller must obtain the snapshot using loadVerifiedStagingSnapshot().
 * 呼び出し元は loadVerifiedStagingSnapshot() でスナップショットを取得すること。
 */
export function buildStagingUpsertStatements(
  snapshot: VerifiedStagingSnapshot,
): StagingUpsertStatements {
  if (!snapshot || !snapshot.verification || !Array.isArray(snapshot.videos)) {
    throw new StagingStatementError("Invalid verified staging snapshot");
  }

  const { verification, videos } = snapshot;

  if (
    typeof verification.status !== "string" ||
    verification.status.length === 0 ||
    !Number.isSafeInteger(verification.videoCount) ||
    verification.videoCount <= 0 ||
    videos.length !== verification.videoCount
  ) {
    throw new StagingStatementError("Verified staging collection count mismatch");
  }

  // Never split a final commit into independent batches.
  // 最終コミットを独立したバッチに分割しないこと。
  // A larger collection needs a separately validated all-or-nothing execution strategy.
  // より大きな収集データには全件成功または全件失敗を保証する別途検証済みの実行方法が必要。
  if (videos.length > MAX_INITIAL_COMMIT_VIDEOS) {
    throw new StagingStatementError(
      "Verified staging collection exceeds initial atomic commit limit",
    );
  }

  const collection = buildValidatedStagingPayloads(videos, verification.status);

  if (
    collection.videoCount !== verification.videoCount ||
    collection.status !== verification.status
  ) {
    throw new StagingStatementError("Validated staging collection mismatch");
  }

  // All validated records originate from the supplied verified snapshot. No external payload is merged.
  // 検証済みレコードはすべて指定された検証済みスナップショットに由来し、外部ペイロードは統合しない。
  const validatedVideos = collection.batches.flatMap((batch) => batch.videos);

  if (validatedVideos.length !== verification.videoCount) {
    throw new StagingStatementError("Validated staging video count mismatch");
  }

  const upserts = buildVideoUpserts(validatedVideos);

  if (upserts.length !== verification.videoCount) {
    throw new StagingStatementError("Staging upsert statement count mismatch");
  }

  return {
    status: verification.status,
    videoCount: verification.videoCount,
    upserts,
  };
}
