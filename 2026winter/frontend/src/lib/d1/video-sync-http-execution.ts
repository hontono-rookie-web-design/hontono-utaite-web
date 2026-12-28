/**
 * BE3: Connect the internal HTTP handler to the final D1 executor.
 * BE3: 内部 HTTP ハンドラーと D1 最終同期実行処理を接続する。
 *
 * Execution is disabled by default.
 * 実行はデフォルトで無効化する。
 *
 * Database bindings and execution permission must be
 * supplied by trusted server-side code.
 * データベースバインディングと実行許可は、
 * 信頼できるサーバー側コードから指定すること。
 */

import { executeFinalStagingSync } from "./video-staging-final-executor.ts";

import type { VideoSyncHttpExecution } from "./video-sync-http.ts";

type FinalSyncDatabase = Parameters<typeof executeFinalStagingSync>[0];

type FinalSyncExecutor = typeof executeFinalStagingSync;

export interface FinalStagingHttpExecutionOptions {
  enabled?: boolean;
  database?: FinalSyncDatabase;
}

/**
 * Create a server-controlled execution dependency.
 * サーバー側で制御する実行依存関係を生成する。
 *
 * Never derive the enabled flag from an HTTP request.
 * enabled フラグを HTTP リクエストから取得してはならない。
 */
export function createFinalStagingHttpExecution(
  options: FinalStagingHttpExecutionOptions = {},
  executor: FinalSyncExecutor = executeFinalStagingSync,
): VideoSyncHttpExecution {
  const enabled = options.enabled === true && options.database !== undefined;

  const database = options.database;

  return {
    enabled,

    async execute(runId: string) {
      // Fail closed when execution is not configured.
      // 実行設定が不完全な場合は安全側で拒否する。
      if (!enabled || !database) {
        throw new Error("Final synchronization execution is disabled");
      }

      // Only the run ID is forwarded to the existing executor.
      // 既存の実行処理には実行 ID のみを渡す。
      return executor(database, runId);
    },
  };
}
