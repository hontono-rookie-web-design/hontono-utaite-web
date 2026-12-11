import { CONFIG } from "@/config/config";
import { unstable_rethrow } from "next/navigation";

type SheetRow = Record<string, unknown>;

const SHEET_INDEX = 1;

function asString(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function asOptionalNumber(value: unknown): number | undefined {
  if (value === "" || value == null) return undefined;

  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function isExcluded(value: unknown): boolean {
  return value === true || asString(value).toUpperCase() === "TRUE";
}

function isDeleted(value: unknown): boolean {
  return value === true || asString(value).toUpperCase() === "TRUE";
}

async function fetchSheetRows(
  spreadsheetId: string,
  label: string,
  revalidate: number | false = false,
  sheet: string | number = SHEET_INDEX,
): Promise<SheetRow[]> {
  if (!spreadsheetId) {
    throw new Error(`${label}: spreadsheet ID is not configured`);
  }

  try {
    // sheet はタブ番号（1始まり）またはタブ名
    const url = `https://opensheet.elk.sh/${spreadsheetId}/${encodeURIComponent(String(sheet))}`;
    const response = await fetch(url, { next: { revalidate } });

    if (!response.ok) {
      throw new Error(
        `${label}: request failed with status ${response.status}`,
      );
    }

    const data: unknown = await response.json();

    if (!Array.isArray(data)) {
      throw new Error(`${label}: unexpected response (not an array)`);
    }

    return data.filter(
      (row): row is SheetRow =>
        typeof row === "object" &&
        row !== null &&
        !Array.isArray(row),
    );
  } catch (error) {
    unstable_rethrow(error);
    console.error(`${label}: failed to fetch sheet`, error);
    throw error;
  }
}

export type VideoStage = {
  group_id: string;
  rank: string;
};

export type VideoSheetItem = {
  videoId: string;
  title: string;
  creatorId: string;
  creator: string;
  publishedAt: string;
  description: string;
  videoUrl: string;
  thumbnailUrl: string;
  group?: number;
  rank?: number;
};

export async function fetchVideosSheet(
  status: string,
  stage?: VideoStage,
): Promise<VideoSheetItem[]> {
  const data = await fetchSheetRows(
    CONFIG.videosheets.spreadsheetId,
    "fetchVideosSheet",
    300,
  );

  return data
    .filter((row) => asString(row.status) === status)
    .filter((row) => !isExcluded(row.excluded))
    .filter((row) => !isDeleted(row.deleted))
    .map((row) => ({
      videoId: asString(row.video_id),
      title: asString(row.title),
      creatorId: asString(row.user_id),
      creator: asString(row.user_name),
      publishedAt: asString(row.posted_at).replace(/^'/, ""),
      description: asString(row.description),
      videoUrl: asString(row.video_url),
      thumbnailUrl: asString(row.thumbnail_url),
      group: stage ? asOptionalNumber(row[stage.group_id]) : undefined,
      rank: stage ? asOptionalNumber(row[stage.rank]) : undefined,
    }));
}

export type VoteSheetItem = {
  group: number;
  formUrl: string;
  mylistUrl: string;
  voteStartsAt?: string;
  voteEndsAt?: string;
};

export async function fetchVotesSheet(stage: string): Promise<VoteSheetItem[]> {
  const data = await fetchSheetRows(
    CONFIG.voteformssheets.spreadsheetId,
    "fetchVotesSheet",
    60,
  );
  return data
    .filter((row) => asString(row.stage) === stage)
    .filter((row) => !isDeleted(row.deleted))
    .map((row) => ({
      group: asOptionalNumber(row.group_id) ?? 0,
      formUrl: asString(row.form_url),
      mylistUrl: asString(row.mylist_url),
      voteStartsAt: asString(row.vote_starts_at).replace(/^'/, "") || undefined,
      voteEndsAt: asString(row.vote_ends_at).replace(/^'/, "") || undefined,
    }))
    .filter((item) => item.group > 0);
}

export type VoteCount = {
  group: number;
  count: number | null;
};

export type VoteCountsSheet = {
  voteCounts: VoteCount[];
  updatedAt?: string;
};

const VOTE_COUNTS_GROUP_COLUMN = "グループID";

/**
 * 投票数シート（group_daily_aggregation の出力）から、最新の投票数を取得する。
 *
 * シートは横持ちで、A列がグループID、B列以降の見出しが取得日時（ISO 8601）。
 * 集計のたびに右端へ列が追加されるため、見出しのうち最も新しい日時の列を最新値とする。
 *
 * 投票数は補助的な情報なので、取得に失敗しても例外は投げず null を返す
 * （シートの不具合で投票ページ全体がエラーにならないようにする）。
 */
export async function fetchVoteCountsSheet(
  stage: string,
): Promise<VoteCountsSheet | null> {
  try {
    const data = await fetchSheetRows(
      CONFIG.votecountssheets.spreadsheetId,
      "fetchVoteCountsSheet",
      300,
      stage,
    );

    // 右端が空欄の行はキーが省略されることがあるため、全行の見出しを集める
    const headers = new Set(data.flatMap((row) => Object.keys(row)));
    headers.delete(VOTE_COUNTS_GROUP_COLUMN);

    let latestColumn: string | undefined;
    let latestTime = -Infinity;
    for (const header of headers) {
      const time = Date.parse(header);
      if (Number.isFinite(time) && time > latestTime) {
        latestColumn = header;
        latestTime = time;
      }
    }

    if (latestColumn === undefined) {
      return { voteCounts: [], updatedAt: undefined };
    }

    const voteCounts = data
      .map((row) => ({
        group: asOptionalNumber(row[VOTE_COUNTS_GROUP_COLUMN]) ?? 0,
        count:
          asOptionalNumber(asString(row[latestColumn]).replace(/,/g, "")) ??
          null,
      }))
      .filter((item) => item.group > 0)
      .sort((a, b) => a.group - b.group);

    return { voteCounts, updatedAt: latestColumn };
  } catch (error) {
    unstable_rethrow(error);
    // ID未設定の場合は fetchSheetRows 内で記録されないため、ここでも記録する
    console.warn("fetchVoteCountsSheet: vote counts are unavailable", error);
    return null;
  }
}
