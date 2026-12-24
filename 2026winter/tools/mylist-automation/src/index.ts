import { loadVideos, removeDuplicateVideos } from "./videos.js";
import { createMylistPlans } from "./grouping.js";

/**
 * マイリス作成自動化ツールのエントリーポイント
 */
async function main(): Promise<void> {
  console.log("マイリス作成自動化ツールを起動しました。");

  const videos = await loadVideos("data/videos.example.json");
  const uniqueVideos = removeDuplicateVideos(videos);
  const plans = createMylistPlans(videos);

  console.log(`読み込んだ動画数: ${videos.length}件`);
  console.log(`重複動画数: ${videos.length - uniqueVideos.length}件`);
  console.log(`登録対象動画数: ${uniqueVideos.length}件`);
  console.log(`作成予定マイリス数: ${plans.length}件`);

  for (const plan of plans) {
    console.log("\n--------------------");
    console.log(`マイリス名: ${plan.name}`);
    console.log(`グループ: ${plan.group}`);
    console.log(`公開設定: ${plan.isPublic ? "公開" : "非公開"}`);
    console.log(`動画数: ${plan.videoIds.length}件`);

    for (const videoId of plan.videoIds) {
      console.log(`- ${videoId}`);
    }
  }
}

main().catch((error: unknown) => {
  console.error("処理中にエラーが発生しました:", error);
  process.exitCode = 1;
});