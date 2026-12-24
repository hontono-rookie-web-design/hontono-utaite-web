import type {
  MylistPlan,
  MylistPlanOptions,
  Video,
} from "./types.js";
import { removeDuplicateVideos } from "./videos.js";

/**
 * マイリスごとの動画数の初期設定値。
 * ニコニコ動画の実際の上限とは異なる場合がある。
 */
const DEFAULT_MAX_VIDEOS = 100;

/**
 * 動画をグループごとに分類する。
 */
export function groupVideos(videos: Video[]): Map<string, Video[]> {
  const groups = new Map<string, Video[]>();

  for (const video of videos) {
    const group = groups.get(video.group) ?? [];

    group.push(video);
    groups.set(video.group, group);
  }

  return groups;
}

/**
 * グループごとにマイリスの作成計画を生成する。
 * 設定された動画数を超える場合は複数のマイリスに分割する。
 */
export function createMylistPlans(
  videos: Video[],
  options: MylistPlanOptions = {},
): MylistPlan[] {
  const maxVideos = options.maxVideosPerMylist ?? DEFAULT_MAX_VIDEOS;
  const namePrefix = options.namePrefix ?? "DEV12 Test";

  if (!Number.isSafeInteger(maxVideos) || maxVideos <= 0) {
    throw new Error("マイリスごとの動画数は正の整数で指定してください。");
  }

  const uniqueVideos = removeDuplicateVideos(videos);
  const groups = groupVideos(uniqueVideos);
  const plans: MylistPlan[] = [];

  for (const [group, groupItems] of groups) {
    const totalParts = Math.ceil(groupItems.length / maxVideos);

    for (let index = 0; index < totalParts; index++) {
      const start = index * maxVideos;
      const items = groupItems.slice(start, start + maxVideos);

      const partSuffix =
        totalParts > 1 ? ` - Part ${index + 1}` : "";

      plans.push({
        name: `${namePrefix} - Group ${group}${partSuffix}`,
        group,
        isPublic: false,
        videoIds: items.map((video) => video.videoId),
      });
    }
  }

  return plans;
}