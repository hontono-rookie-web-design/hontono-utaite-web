/**
 * マイリスに登録する動画情報
 */
export interface Video {
  videoId: string;
  group: string;
}

/**
 * 作成予定のマイリス情報
 */
export interface MylistPlan {
  name: string;
  group: string;
  isPublic: boolean;
  videoIds: string[];
}

/**
 * マイリス作成計画の設定
 */
export interface MylistPlanOptions {
  maxVideosPerMylist?: number;
  namePrefix?: string;
}