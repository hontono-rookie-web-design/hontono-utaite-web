export enum EVENT_PHASES {
  BEFORE = "before", // 開催前

  ROOKIE = "rookie", // ルーキー投稿期間

  PRELIM = "prelim", // 予選投票期間
  PRELIM_COUNTING = "prelim_counting", // 予選集計中

  SEMIFINAL = "semifinal", // 準決勝投票期間
  SEMIFINAL_COUNTING = "semifinal_counting", // 準決勝集計中

  FINAL = "final", // 決勝
  FINAL_COUNTING = "final_counting", // 決勝集計中

  AFTER = "after", // 終了後
}

// Preserve the existing EventPhase type for compatibility.
export type EventPhase = `${EVENT_PHASES}`;

export function getCurrentPhase(): EventPhase {
  const env = process.env.EVENT_PHASE;

  if (
    env &&
    Object.values(EVENT_PHASES).some((phase) => phase === env)
  ) {
    return env as EventPhase;
  }

  return EVENT_PHASES.BEFORE;
}
