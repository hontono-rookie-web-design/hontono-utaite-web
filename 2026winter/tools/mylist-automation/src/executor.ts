import type { MylistClient } from "./client.js";
import type { MylistPlan } from "./types.js";
import type {
  MylistExecutionResult,
} from "./logger.js";
import { VideoRegistrationError } from "./errors.js";

/**
 * マイリス作成処理全体の実行結果
 */
export interface ExecutionResult {
  mylists: MylistExecutionResult[];
  fatalError?: string;
}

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
): Promise<ExecutionResult> {
  const results: MylistExecutionResult[] = [];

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