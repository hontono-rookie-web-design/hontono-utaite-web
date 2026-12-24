import type { MylistClient } from "./client.js";
import type { MylistPlan } from "./types.js";
import type { MylistExecutionResult } from "./logger.js";
import { VideoRegistrationError } from "./errors.js";

/**
 * マイリス作成処理全体の実行結果
 */
export interface ExecutionResult {
  mylists: MylistExecutionResult[];
  fatalError?: string;
}

/**
 * 実行途中の進捗を通知する関数
 */
export type ProgressHandler = (
  results: MylistExecutionResult[],
) => Promise<void>;

/**
 * エラーの内容を文字列として取得する。
 */
function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : String(error);
}

/**
 * マイリス作成計画を実行する。
 */
export async function executeMylistPlans(
  plans: MylistPlan[],
  client: MylistClient,
  onProgress?: ProgressHandler,
): Promise<ExecutionResult> {
  const results: MylistExecutionResult[] = [];

  async function notifyProgress(): Promise<void> {
    await onProgress?.(structuredClone(results));
  }

  try {
    for (const plan of plans) {
      const mylist = await client.createMylist(
        plan.name,
        plan.isPublic,
      );

      const result: MylistExecutionResult = {
        mylistId: mylist.id,
        name: mylist.name,
        isPublic: mylist.isPublic,
        registeredVideoIds: [],
        failedVideos: [],
      };

      results.push(result);

      await notifyProgress();

      console.log(`マイリス作成: ${mylist.name}`);
      console.log(`マイリスID: ${mylist.id}`);

      for (const videoId of plan.videoIds) {
        try {
          await client.addVideo(mylist.id, videoId);

          result.registeredVideoIds.push(videoId);

          console.log(`動画登録: ${videoId}`);
        } catch (error: unknown) {
          if (!(error instanceof VideoRegistrationError)) {
            throw error;
          }

          result.failedVideos.push({
            videoId,
            reason: error.message,
          });

          console.warn(
            `動画登録失敗: ${videoId} (${error.message})`,
          );
        }

        await notifyProgress();
      }

      console.log("マイリスの処理完了");
    }

    return { mylists: results };
  } catch (error: unknown) {
    const fatalError = getErrorMessage(error);

    console.error(`実行中断: ${fatalError}`);

    return {
      mylists: results,
      fatalError,
    };
  }
}