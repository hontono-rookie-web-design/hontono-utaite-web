import { readFile } from "node:fs/promises";
import type { Video } from "./types.js";

/**
 * ニコニコ動画の動画IDの形式を確認する。
 */
export function isValidVideoId(videoId: string): boolean {
  return /^(sm|nm|so)\d+$/.test(videoId);
}

/**
 * JSONファイルから動画情報を読み込み、検証する。
 */
export async function loadVideos(filePath: string): Promise<Video[]> {
  const content = await readFile(filePath, "utf-8");
  const data: unknown = JSON.parse(content);

  if (!Array.isArray(data)) {
    throw new Error("動画データは配列である必要があります。");
  }

  return data.map((item: unknown, index: number): Video => {
    if (typeof item !== "object" || item === null) {
      throw new Error(`${index + 1}件目の動画データが不正です。`);
    }

    if (
      !("videoId" in item) ||
      typeof item.videoId !== "string" ||
      !isValidVideoId(item.videoId)
    ) {
      throw new Error(`${index + 1}件目の動画IDが不正です。`);
    }

    if (
      !("group" in item) ||
      typeof item.group !== "string" ||
      item.group.trim() === ""
    ) {
      throw new Error(`${index + 1}件目のグループが不正です。`);
    }

    return {
      videoId: item.videoId,
      group: item.group.trim(),
    };
  });
}

/**
 * 同一グループ内の重複動画を除外する。
 */
export function removeDuplicateVideos(videos: Video[]): Video[] {
  const seen = new Set<string>();

  return videos.filter((video) => {
    const key = JSON.stringify([video.group, video.videoId]);

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}