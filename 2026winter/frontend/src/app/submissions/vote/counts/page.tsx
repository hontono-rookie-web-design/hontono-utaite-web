import { CONFIG } from "@/config/config";
import { formatDate } from "@/lib/formatDate";
import { parseVoteCounts, type VoteCountsSheet } from "@/lib/parseVoteCounts";
import VoteCountsTable from "@/components/vote/VoteCountsTable";

// 投票ページのSSGには影響させず、投票数ページのみISRで更新する。
export const dynamic = "force-static";
export const revalidate = 900;

type CountStage = {
  heading: string;
  sheet: string;
  label: string;
};

const STAGES: CountStage[] = [
  { heading: "予選", sheet: "予選", label: "Disc" },
  { heading: "決勝", sheet: "決勝", label: "Best" },
];

async function loadVoteCounts(
  spreadsheetId: string,
  sheet: string,
): Promise<VoteCountsSheet> {
  if (!spreadsheetId) {
    throw new Error(
      "VoteCountsPage: SPREADSHEET_ID_VOTECOUNTS is not configured",
    );
  }

  const url = `https://opensheet.elk.sh/${encodeURIComponent(spreadsheetId)}/${encodeURIComponent(sheet)}`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(
      `VoteCountsPage: OpenSheet returned ${response.status} for ${sheet}`,
    );
  }

  const json: unknown = await response.json();
  const data = parseVoteCounts(json);

  if (data.voteCounts.length === 0) {
    throw new Error(`VoteCountsPage: no vote counts found for ${sheet}`);
  }

  return data;
}

export default async function VoteCountsPage() {
  const spreadsheetId = CONFIG.votecountssheets.spreadsheetId;
  const results = await Promise.all(
    STAGES.map((stage) => loadVoteCounts(spreadsheetId, stage.sheet)),
  );

  return (
    <main className="mx-auto w-full max-w-[1000px] p-4 sm:p-6">
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-bold sm:text-4xl">人気投票 投票数</h1>
        <p className="mt-3 text-sm text-base-content/70">
          各グループの投票数を掲載しています。
        </p>
      </div>

      <div className="space-y-8">
        {STAGES.map((stage, index) => {
          const data = results[index];
          const summary = data?.updatedAt
            ? `投票数 途中経過（${formatDate(data.updatedAt)}時点）`
            : "投票数 途中経過";

          return (
            <section key={stage.sheet} aria-label={`${stage.heading}の投票数`}>
              <h2 className="mb-3 text-xl font-bold">{stage.heading}</h2>
              {data && data.voteCounts.length > 0 ? (
                <VoteCountsTable
                  voteCounts={data.voteCounts}
                  label={stage.label}
                  summary={summary}
                  layout="horizontal"
                />
              ) : (
                <p className="rounded-md border border-base-300 p-3 text-sm text-base-content/70">
                  投票数を取得できませんでした。
                </p>
              )}
            </section>
          );
        })}
      </div>
    </main>
  );
}
