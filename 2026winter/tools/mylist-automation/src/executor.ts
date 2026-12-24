import type { MylistClient } from "./client.js";
import type { MylistPlan } from "./types.js";

/**
 * マイリス作成計画を実行する。
 */
export async function executeMylistPlans(
  plans: MylistPlan[],
  client: MylistClient,
): Promise<void> {
  for (const plan of plans) {
    const mylist = await client.createMylist(
      plan.name,
      plan.isPublic,
    );

    console.log(`マイリス作成: ${mylist.name}`);
    console.log(`マイリスID: ${mylist.id}`);

    for (const videoId of plan.videoIds) {
      await client.addVideo(mylist.id, videoId);

      console.log(`動画登録: ${videoId}`);
    }

    console.log("登録完了");
  }
}