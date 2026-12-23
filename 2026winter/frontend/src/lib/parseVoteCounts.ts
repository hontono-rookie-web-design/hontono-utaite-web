
export type VoteCount = {
  group: number;
  count: number | null;
};

export type VoteCountsSheet = {
  voteCounts: VoteCount[];
  updatedAt?: string;
};

type SheetRow = Record<string, unknown>;

const GROUP_COLUMN = "グループID";

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const number = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(number) ? number : null;
}

export function parseVoteCounts(data: unknown): VoteCountsSheet {
  if (!Array.isArray(data)) {
    throw new Error("Invalid vote counts response");
  }

  const rows = data.filter(
    (row): row is SheetRow =>
      typeof row === "object" &&
      row !== null &&
      !Array.isArray(row),
  );

  const headers = new Set(rows.flatMap((row) => Object.keys(row)));
  headers.delete(GROUP_COLUMN);

  let latestColumn: string | undefined;
  let latestTime = -Infinity;

  for (const header of headers) {
    const time = Date.parse(header);

    if (Number.isFinite(time) && time > latestTime) {
      latestColumn = header;
      latestTime = time;
    }
  }

  if (!latestColumn) {
    return { voteCounts: [] };
  }

  const voteCounts = rows
    .map((row) => ({
      group: toNumber(row[GROUP_COLUMN]) ?? 0,
      count: toNumber(row[latestColumn]),
    }))
    .filter((item) => Number.isInteger(item.group) && item.group > 0)
    .sort((a, b) => a.group - b.group);

  return {
    voteCounts,
    updatedAt: latestColumn,
  };
}
