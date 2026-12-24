import type { MylistClient } from "./client.js";
import type { MylistPlan } from "./types.js";
import type {
  MylistExecutionResult,
} from "./logger.js";

/**
 * マイリス作成計画を実行する。
 */
export async function executeMylistPlans(
  plans: MylistPlan[],
  client: MylistClient,
): Promise<MylistExecutionResult[]> {
  const results: MylistExecutionResult[] = [];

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
    };

    console.log(`マイリス作成: ${mylist.name}`);
    console.log(`マイリスID: ${mylist.id}`);

    for (const videoId of plan.videoIds) {
      await client.addVideo(mylist.id, videoId);

      result.registeredVideoIds.push(videoId);

      console.log(`動画登録: ${videoId}`);
    }

    results.push(result);

    console.log("登録完了");
  }

  return results;
}