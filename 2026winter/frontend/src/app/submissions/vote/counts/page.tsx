import { CONFIG } from "@/config/config";
import VoteCountsTable from "@/components/vote/VoteCountsTable";
import { fetchVoteCountsSheet } from "@/lib/fetchSheet";
import { formatDate } from "@/lib/formatDate";

// 投票ページのSSGには影響させず、投票数ページのみISRで更新する。
export const dynamic = "force-static";

// 集計データの更新頻度に合わせ、6時間ごとに再検証する。
export const revalidate = 21600;

type CountStage = {
  heading: string;
  sheet: string;
  label: string;
};

const STAGES: CountStage[] = [
  {
    heading: "予選",
    sheet: CONFIG.votecountssheets.preliminaries.name,
    label: "Disc",
  },
  {
    heading: "決勝",
    sheet: CONFIG.votecountssheets.finals.name,
    label: "Best",
  },
];

export default async function VoteCountsPage() {
  const results = await Promise.all(
    STAGES.map((stage) => fetchVoteCountsSheet(stage.sheet)),
  );

  return (
    <main className="mx-auto w-full max-w-[1000px] p-4 sm:p-6">
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-bold sm:text-4xl">
          人気投票 投票数
        </h1>

        <p className="mt-3 text-sm text-base-content/70">
          各グループの投票数を掲載しています。
        </p>
      </div>

      <div className="space-y-8">
        {STAGES.map((stage, index) => {
          const data = results[index];

          const summary = data.updatedAt
            ? `投票数 途中経過（${formatDate(data.updatedAt)}時点）`
            : "投票数 途中経過";

          return (
            <section
              key={stage.sheet}
              aria-label={`${stage.heading}の投票数`}
            >
              <h2 className="mb-3 text-xl font-bold">
                {stage.heading}
              </h2>

              <VoteCountsTable
                voteCounts={data.voteCounts}
                label={stage.label}
                summary={summary}
                layout="horizontal"
              />
            </section>
          );
        })}
      </div>
    </main>
  );
}
