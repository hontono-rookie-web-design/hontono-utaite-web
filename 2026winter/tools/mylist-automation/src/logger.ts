import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * マイリスごとの実行結果
 */
export interface MylistExecutionResult {
  mylistId: string;
  name: string;
  isPublic: boolean;
  registeredVideoIds: string[];
}

/**
 * ツール全体の実行結果
 */
export interface ExecutionReport {
  mode: "mock";
  startedAt: string;
  finishedAt: string;
  createdMylistCount: number;
  registeredVideoCount: number;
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