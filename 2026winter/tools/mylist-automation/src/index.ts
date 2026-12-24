import { loadVideos, removeDuplicateVideos } from "./videos.js";
import { createMylistPlans } from "./grouping.js";
import { parseConfig } from "./config.js";
import { MockMylistClient } from "./mock-client.js";
import { executeMylistPlans } from "./executor.js";

/**
 * マイリス作成自動化ツールのエントリーポイント
 */
async function main(): Promise<void> {
  const config = parseConfig();

  console.log("マイリス作成自動化ツールを起動しました。");
  console.log(
    `実行モード: ${config.mock ? "モック" : "ドライラン"}`,
  );
  console.log(`入力ファイル: ${config.inputPath}`);
  console.log(`マイリス名の接頭辞: ${config.namePrefix}`);
  console.log(
    `マイリスごとの動画数上限: ${config.maxVideosPerMylist}件`,
  );

  const videos = await loadVideos(config.inputPath);
  const uniqueVideos = removeDuplicateVideos(videos);

  const plans = createMylistPlans(videos, {
    namePrefix: config.namePrefix,
    maxVideosPerMylist: config.maxVideosPerMylist,
  });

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

  if (config.mock) {
    console.log("\nモック実行を開始します。");

    const client = new MockMylistClient();

    await executeMylistPlans(plans, client);

    const mylists = client.getMylists();
    const registeredVideos = mylists.reduce(
      (total, mylist) => total + mylist.videoIds.length,
      0,
    );

    console.log("\n--------------------");
    console.log("モック実行が完了しました。");
    console.log(`作成したマイリス数: ${mylists.length}件`);
    console.log(`登録した動画数: ${registeredVideos}件`);
    console.log("実際のマイリスは作成されていません。");

    return;
  }

  console.log("\nドライランが完了しました。");
  console.log("実際のマイリスは作成されていません。");
}

main().catch((error: unknown) => {
  console.error("処理中にエラーが発生しました:", error);
  process.exitCode = 1;
});