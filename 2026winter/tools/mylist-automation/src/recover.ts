import { readFile } from "node:fs/promises";
import { loadCheckpoint } from "./checkpoint.js";
import { createRecoveryPlans } from "./recovery.js";

/**
 * チェックポイントから復旧計画を表示する。
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length !== 1 || args[0].trim() === "") {
    throw new Error(
      "チェックポイントのファイルパスを指定してください。",
    );
  }

  const checkpoint = await loadCheckpoint(args[0]);
  const plans = createRecoveryPlans(checkpoint);

  console.log("復旧計画を生成しました。");
  console.log(`チェックポイント: ${args[0]}`);
  console.log(`前回の実行状態: ${checkpoint.status}`);
  console.log(`復旧対象マイリス数: ${plans.length}件`);

  if (plans.length === 0) {
    console.log("復旧対象はありません。");
    return;
  }

  for (const plan of plans) {
    console.log("\n--------------------");
    console.log(`マイリス名: ${plan.name}`);
    console.log(
      `既存マイリスID: ${plan.existingMylistId ?? "未作成"}`,
    );
    console.log(
      `登録済み: ${plan.skippedVideoIds.length}件`,
    );
    console.log(
      `再登録候補: ${plan.retryVideoIds.length}件`,
    );
    console.log(
      `未処理: ${plan.pendingVideoIds.length}件`,
    );

    for (const videoId of plan.retryVideoIds) {
      console.log(`[再登録候補] ${videoId}`);
    }

    for (const videoId of plan.pendingVideoIds) {
      console.log(`[未処理] ${videoId}`);
    }
  }

  console.log("\n復旧計画の確認が完了しました。");
  console.log("実際の復旧処理は実行されていません。");
}

main().catch((error: unknown) => {
  console.error("エラーが発生しました:", error);
  process.exitCode = 1;
});