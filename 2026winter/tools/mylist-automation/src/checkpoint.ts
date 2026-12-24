import { mkdir, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import type { MylistPlan } from "./types.js";
import type { MylistExecutionResult } from "./logger.js";

/**
 * 実行途中の進捗情報
 */
export interface ExecutionCheckpoint {
  version: 1;
  mode: "mock";
  startedAt: string;
  updatedAt: string;
  status: "running" | "completed" | "partial" | "aborted";
  plans: MylistPlan[];
  mylists: MylistExecutionResult[];
  fatalError?: string;
}

/**
 * 実行途中の進捗をJSONファイルに保存する。
 */
export async function saveCheckpoint(
  checkpoint: ExecutionCheckpoint,
  outputDirectory = "logs",
): Promise<string> {
  await mkdir(outputDirectory, { recursive: true });

  const timestamp = checkpoint.startedAt.replace(/[:.]/g, "-");

  const filePath = join(
    outputDirectory,
    `checkpoint-${timestamp}.json`,
  );

  const temporaryPath = `${filePath}.tmp`;

  await writeFile(
    temporaryPath,
    JSON.stringify(checkpoint, null, 2) + "\n",
    "utf-8",
  );

  await rename(temporaryPath, filePath);

  return filePath;
}