"use client";

import { useState } from "react";

export type VoteCount = {
  group: number;
  count: number | null;
};

/* =========================
   開閉状態の保持
   モジュール変数はソフトナビゲーション（Disc切り替え）をまたいで残るため、
   ページが作り直されても直前の開閉状態を引き継げる（リロード時は閉に戻る）
========================= */
let lastOpen = false;

const CHUNK_SIZE = 10;

/* グループ番号の範囲で10件ずつに分ける（欠番があってもタイトルと中身がずれない） */
function chunkByGroupRange(voteCounts: VoteCount[]) {
  const chunks = new Map<number, VoteCount[]>();

  for (const item of [...voteCounts].sort((a, b) => a.group - b.group)) {
    const key = Math.floor((item.group - 1) / CHUNK_SIZE);
    const chunk = chunks.get(key);
    if (chunk) {
      chunk.push(item);
    } else {
      chunks.set(key, [item]);
    }
  }

  return [...chunks.values()];
}

/* =========================
   投票数 途中経過（折りたたみ＋表）
========================= */
export default function VoteCountsTable({
  voteCounts,
  label,
  summary,
}: {
  voteCounts: VoteCount[];
  label: string;
  summary: string;
}) {
  const [open, setOpen] = useState(() => lastOpen);

  if (voteCounts.length === 0) return null;

  const chunks = chunkByGroupRange(voteCounts);

  return (
    <details
      open={open}
      onToggle={(e) => {
        lastOpen = e.currentTarget.open;
        setOpen(lastOpen);
      }}
      className="rounded-md border border-b border-gray-500 bg-white"
    >
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-semibold text-gray-700">
        {summary}
      </summary>

      <div className="flex flex-wrap justify-center gap-2 p-2">
        {chunks.map((chunk) => {
          const start = chunk[0].group;
          const end = chunk[chunk.length - 1].group;

          return (
            <table key={start} className="border-collapse  w-20 md:w-24 text-xs">
              <caption className="text-center font-semibold text-gray-700 mb-1">
                {label} {start}~{end}
              </caption>
              <thead>
                <tr className="border-b border-white bg-blue-200 text-gray-600">
                  <th className="whitespace-nowrap border-r border-white font-medium text-center py-0.5">{label} No.</th>
                  <th className="whitespace-nowrap font-medium text-center py-0.5">投票数</th>
                </tr>
              </thead>
              <tbody>
                {chunk.map((item) => (
                  <tr key={item.group} className="border-b bg-blue-50 border-white">
                    <td className="border-r border-white py-0.5 text-center tabular-nums">{item.group}</td>
                    <td className="py-0.5 text-center tabular-nums">
                      {item.count === null ? "—" : item.count.toLocaleString("ja-JP")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          );
        })}
      </div>
    </details>
  );
}
