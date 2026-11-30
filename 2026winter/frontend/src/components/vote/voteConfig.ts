import { CONFIG } from "@/config/config";
import { EVENT_PHASES } from "@/config/phase";

export type VoteStage = "preliminaries" | "finals";

export const VOTE_CONFIG = {
  preliminaries: {
    discLabel: "Disc",
    phaseLabel: "予選",
    basePath: "/submissions/vote/preliminaries",
    videoStage: CONFIG.videosheets.stage.preliminaries,
    voteSheet: CONFIG.voteformssheets.preliminaries.name,
    cutoff: CONFIG.ranking.prelim_cutoff,
    duringPhase: EVENT_PHASES.PRELIM,
    countingPhase: EVENT_PHASES.PRELIM_COUNTING,
  },
  finals: {
    discLabel: "Best",
    phaseLabel: "決勝",
    basePath: "/submissions/vote/finals",
    videoStage: CONFIG.videosheets.stage.finals,
    voteSheet: CONFIG.voteformssheets.finals.name,
    cutoff: CONFIG.ranking.final_cutoff,
    duringPhase: EVENT_PHASES.FINAL,
    countingPhase: EVENT_PHASES.FINAL_COUNTING,
  },
} as const;