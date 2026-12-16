
"use client";

import { formatDate } from "@/lib/formatDate";
import { parseVoteCounts, type VoteCountsSheet } from "@/lib/parseVoteCounts";
import { useEffect, useState } from "react";
import VoteCountsTable from "./VoteCountsTable";

type Props = {
  spreadsheetId: string;
  sheet: string;
  label: string;
};

export default function VoteCountsClient({
  spreadsheetId,
  sheet,
  label,
}: Props) {
  const [data, setData] = useState<VoteCountsSheet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function loadVoteCounts() {
      setLoading(true);
      setError(false);
      setData(null);

      if (!spreadsheetId) {
        setError(true);
        setLoading(false);
        return;
      }

      try {
        const url = `https://opensheet.elk.sh/${encodeURIComponent(spreadsheetId)}/${encodeURIComponent(sheet)}`;

        const response = await fetch(url, {
          signal: controller.signal,
          cache: "no-store",
        });

        if (!response.ok) {
          throw new Error(`OpenSheet returned ${response.status}`);
        }

        const json: unknown = await response.json();

        if (!controller.signal.aborted) {
          setData(parseVoteCounts(json));
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          console.error("Failed to fetch vote counts:", err);
          setError(true);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void loadVoteCounts();

    return () => controller.abort();
  }, [spreadsheetId, sheet]);

  if (loading) {
    return (
      <div className="text-sm text-base-content/70 py-2" role="status">
        投票数を読み込み中...
      </div>
    );
  }

  if (error) {
    return (
      <p className="text-sm text-base-content/70 py-2" role="alert">
        投票数を取得できませんでした。
      </p>
    );
  }

  if (!data || data.voteCounts.length === 0) {
    return null;
  }

  const summary = data.updatedAt
    ? `投票数 途中経過（${formatDate(data.updatedAt)}時点）`
    : "投票数 途中経過";

  return (
    <VoteCountsTable
      voteCounts={data.voteCounts}
      label={label}
      summary={summary}
      layout="horizontal"
    />
  );
}
