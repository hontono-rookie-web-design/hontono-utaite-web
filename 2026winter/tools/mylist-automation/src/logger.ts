import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * 登録に失敗した動画の情報
 */
export interface FailedVideo {
  videoId: string;
  reason: string;
}

/**
 * マイリスごとの実行結果
 */
export interface MylistExecutionResult {
  mylistId: string;
  name: string;
  isPublic: boolean;
  registeredVideoIds: string[];
  failedVideos: FailedVideo[];
}

/**
 * ツール全体の実行結果
 */
export interface ExecutionReport {
  mode: "mock";
  startedAt: string;
  finishedAt: string;
  status: "completed" | "partial" | "aborted";
  createdMylistCount: number;
  registeredVideoCount: number;
  failedVideoCount: number;
  unprocessedVideoCount: number;
  fatalError?: string;
  mylists: MylistExecutionResult[];
}

/**
 * 実行結果をJSONファイルに保存する。
 */
export async function saveExecutionReport(
  report: ExecutionReport,
  outputDirectory = "logs",
): Promise<string> {
  await mkdir(outputDirectory, { recursive: true });

  const timestamp = report.startedAt.replace(/[:.]/g, "-");
  const filePath = join(
    outputDirectory,
    `execution-${timestamp}.json`,
  );

  await writeFile(
    filePath,
    JSON.stringify(report, null, 2) + "\n",
    { encoding: "utf-8", flag: "wx" },
  );

  return filePath;
}