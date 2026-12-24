import {
  mkdir,
  writeFile,
  rename,
  readFile,
} from "node:fs/promises";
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

/**
 * オブジェクト形式を確認する。
 */
function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

/**
 * 文字列の配列であることを確認する。
 */
function isStringArray(
  value: unknown,
): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === "string")
  );
}

/**
 * チェックポイントの形式を検証する。
 */
export function isExecutionCheckpoint(
  value: unknown,
): value is ExecutionCheckpoint {
  if (!isRecord(value)) {
    return false;
  }

  if (
    value.version !== 1 ||
    value.mode !== "mock" ||
    typeof value.startedAt !== "string" ||
    typeof value.updatedAt !== "string" ||
    !["running", "completed", "partial", "aborted"]
      .includes(String(value.status)) ||
    !Array.isArray(value.plans) ||
    !Array.isArray(value.mylists) ||
    (
      value.fatalError !== undefined &&
      typeof value.fatalError !== "string"
    )
  ) {
    return false;
  }

  const validPlans = value.plans.every(
    (plan: unknown) =>
      isRecord(plan) &&
      typeof plan.name === "string" &&
      typeof plan.group === "string" &&
      typeof plan.isPublic === "boolean" &&
      isStringArray(plan.videoIds),
  );

  const validResults = value.mylists.every(
    (result: unknown) =>
      isRecord(result) &&
      typeof result.mylistId === "string" &&
      typeof result.name === "string" &&
      typeof result.isPublic === "boolean" &&
      isStringArray(result.registeredVideoIds) &&
      Array.isArray(result.failedVideos) &&
      result.failedVideos.every(
        (video: unknown) =>
          isRecord(video) &&
          typeof video.videoId === "string" &&
          typeof video.reason === "string",
      ),
  );

  return (
    validPlans &&
    validResults &&
    value.mylists.length <= value.plans.length
  );
}

/**
 * 保存されたチェックポイントを読み込む。
 */
export async function loadCheckpoint(
  filePath: string,
): Promise<ExecutionCheckpoint> {
  const content = await readFile(filePath, "utf-8");
  const data: unknown = JSON.parse(content);

  if (!isExecutionCheckpoint(data)) {
    throw new Error(
      "チェックポイントの形式が不正です。",
    );
  }

  return data;
}