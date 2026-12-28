/**
 * BE3: Validate final staging synchronization requests.
 * BE3: ステージング最終同期リクエストを検証する。
 *
 * Only a previously registered run ID is accepted.
 * 事前に登録された実行 ID のみを受け付ける。
 *
 * Video records and SQL statements must never be
 * provided by the HTTP caller.
 * 動画レコードや SQL 文を HTTP 呼び出し元から
 * 受け取ってはならない。
 *
 * Authentication and database verification are
 * handled separately.
 * 認証とデータベース検証は別の処理で実施する。
 */

export interface FinalStagingSyncRequest {
  runId: string;
}

export class FinalStagingSyncRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinalStagingSyncRequestError";
  }
}

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateFinalStagingSyncRequest(input: unknown): FinalStagingSyncRequest {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new FinalStagingSyncRequestError("Invalid final synchronization request");
  }

  const request = input as Record<string, unknown>;

  // Accept exactly one field to prevent callers
  // from supplying unverified video data.
  // 未検証の動画データを渡せないよう、
  // フィールドは一つだけ受け付ける。
  if (Object.keys(request).length !== 1 || !Object.hasOwn(request, "runId")) {
    throw new FinalStagingSyncRequestError("Unsupported final synchronization request fields");
  }

  if (typeof request.runId !== "string" || !RUN_ID_PATTERN.test(request.runId)) {
    throw new FinalStagingSyncRequestError("Invalid final synchronization run ID");
  }

  return {
    runId: request.runId.toLowerCase(),
  };
}
