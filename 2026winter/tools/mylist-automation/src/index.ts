import { loadVideos, removeDuplicateVideos } from "./videos.js";
import { createMylistPlans } from "./grouping.js";
import { parseConfig } from "./config.js";
import { MockMylistClient } from "./mock-client.js";
import { executeMylistPlans } from "./executor.js";
import {
  saveExecutionReport,
  type ExecutionReport,
} from "./logger.js";
import {
  saveCheckpoint,
  type ExecutionCheckpoint,
} from "./checkpoint.js";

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

    const startedAt = new Date().toISOString();
    const client = new MockMylistClient();

    const checkpoint: ExecutionCheckpoint = {
      version: 1,
      mode: "mock",
      startedAt,
      updatedAt: startedAt,
      status: "running",
      plans,
      mylists: [],
    };

    const checkpointPath = await saveCheckpoint(checkpoint);

    console.log(`チェックポイント: ${checkpointPath}`);

    const execution = await executeMylistPlans(
      plans,
      client,
      async (results) => {
        checkpoint.updatedAt = new Date().toISOString();
        checkpoint.mylists = results;

        await saveCheckpoint(checkpoint);
      },
    );

    const results = execution.mylists;

    const registeredVideos = results.reduce(
      (total, result) =>
        total + result.registeredVideoIds.length,
      0,
    );

    const failedVideos = results.reduce(
      (total, result) =>
        total + result.failedVideos.length,
      0,
    );

    const unprocessedVideos =
      uniqueVideos.length -
      registeredVideos -
      failedVideos;

    const report: ExecutionReport = {
      mode: "mock",
      startedAt,
      finishedAt: new Date().toISOString(),
      status:
        execution.fatalError !== undefined
          ? "aborted"
          : failedVideos > 0
            ? "partial"
            : "completed",
      createdMylistCount: results.length,
      registeredVideoCount: registeredVideos,
      failedVideoCount: failedVideos,
      unprocessedVideoCount: unprocessedVideos,
      fatalError: execution.fatalError,
      mylists: results,
    };

    checkpoint.status = report.status;
    checkpoint.updatedAt = report.finishedAt;
    checkpoint.mylists = results;
    checkpoint.fatalError = execution.fatalError;

    const logPath = await saveExecutionReport(report);

    await saveCheckpoint(checkpoint);

    console.log("\n--------------------");
    console.log(`実行結果: ${report.status}`);
    console.log(`作成したマイリス数: ${results.length}件`);
    console.log(`登録成功: ${registeredVideos}件`);
    console.log(`登録失敗: ${failedVideos}件`);
    console.log(`未処理: ${unprocessedVideos}件`);
    console.log(`実行ログ: ${logPath}`);
    console.log(`チェックポイント: ${checkpointPath}`);
    console.log("実際のマイリスは作成されていません。");

    if (report.status !== "completed") {
      process.exitCode = 1;
    }

    return;
  }

  console.log("\nドライランが完了しました。");
  console.log("実際のマイリスは作成されていません。");
}

main().catch((error: unknown) => {
  console.error("処理中にエラーが発生しました:", error);
  process.exitCode = 1;
});