/**
 * BE3: Preflight checks for final D1 commit statements.
 * BE3: D1 の最終コミット用 SQL 文の事前チェック。
 *
 * SQL validation only. Does not access D1.
 * SQL の検証のみを行い、D1 にはアクセスしない。
 *
 * Per-statement limits follow documented D1 limits.
 * 文ごとの上限は D1 のドキュメントに従う。
 * Collection-wide limits remain a separate policy.
 * 収集データ全体の上限は別途定める。
 */

import type { D1Statement } from "./video-sql.ts";

export const D1_MAX_SQL_BYTES = 100_000;
export const D1_MAX_BOUND_PARAMETERS = 100;

export interface StagingCommitBudget {
  statementCount: number;
  parameterCount: number;
  sqlBytes: number;
  maxStatementParameters: number;
  maxStatementSqlBytes: number;
}

export class StagingCommitBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingCommitBudgetError";
  }
}

/**
 * Validate statement structure and measure the batch.
 * 文の構造を検証し、バッチの規模を測定する。
 *
 * Does not authorize a collection size or guarantee that execution will fit within Worker time limits.
 * 収集データのサイズを承認したり、Worker の制限時間内の実行を保証したりはしない。
 *
 * The caller must enforce the collection-size policy and execute all final statements atomically.
 * 呼び出し元は収集データのサイズ制限を適用し、最終処理のすべての文をアトミックに実行すること。
 */
export function inspectStagingCommitBudget(statements: D1Statement[]): StagingCommitBudget {
  if (!Array.isArray(statements) || statements.length === 0) {
    throw new StagingCommitBudgetError("Final commit batch is empty");
  }

  const encoder = new TextEncoder();

  let parameterCount = 0;
  let sqlBytes = 0;
  let maxStatementParameters = 0;
  let maxStatementSqlBytes = 0;

  for (const [index, statement] of statements.entries()) {
    if (
      !statement ||
      typeof statement.sql !== "string" ||
      statement.sql.trim().length === 0 ||
      !Array.isArray(statement.params)
    ) {
      throw new StagingCommitBudgetError(`Invalid final commit statement ${index}`);
    }

    const params = statement.params.length;
    const bytes = encoder.encode(statement.sql).byteLength;

    if (params > D1_MAX_BOUND_PARAMETERS) {
      throw new StagingCommitBudgetError(`Statement ${index} exceeds D1 parameter limit`);
    }

    if (bytes > D1_MAX_SQL_BYTES) {
      throw new StagingCommitBudgetError(`Statement ${index} exceeds D1 SQL size limit`);
    }

    for (const value of statement.params) {
      if (
        value !== null &&
        typeof value !== "string" &&
        (typeof value !== "number" || !Number.isFinite(value))
      ) {
        throw new StagingCommitBudgetError(`Statement ${index} contains invalid parameter`);
      }
    }

    parameterCount += params;
    sqlBytes += bytes;

    maxStatementParameters = Math.max(maxStatementParameters, params);

    maxStatementSqlBytes = Math.max(maxStatementSqlBytes, bytes);
  }

  return {
    statementCount: statements.length,
    parameterCount,
    sqlBytes,
    maxStatementParameters,
    maxStatementSqlBytes,
  };
}
