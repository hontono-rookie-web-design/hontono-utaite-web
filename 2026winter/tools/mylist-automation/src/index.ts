import { loadVideos } from "./videos.js";

/**
 * マイリス作成自動化ツールのエントリーポイント
 */
async function main(): Promise<void> {
  console.log("マイリス作成自動化ツールを起動しました。");

  const videos = await loadVideos("data/videos.example.json");

  console.log(`読み込んだ動画数: ${videos.length}件`);

  for (const video of videos) {
    console.log(`[${video.group}] ${video.videoId}`);
  }
}

main().catch((error: unknown) => {
  console.error("処理中にエラーが発生しました:", error);
  process.exitCode = 1;
});