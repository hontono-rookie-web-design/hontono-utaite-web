import { CONFIG } from "@/config/config";

export type VoteStage = "preliminaries" | "finals";

export const VOTE_CONFIG = {
  preliminaries: {
    discLabel: "Disc",
    phaseLabel: "予選",
    basePath: "/submissions/vote/preliminaries",
    videoStage: CONFIG.videosheets.stage.preliminaries,
    voteSheet: CONFIG.voteformssheets.preliminaries.name,
    cutoff: CONFIG.ranking.prelim_cutoff,
  },
  finals: {
    discLabel: "Best",
    phaseLabel: "決勝",
    basePath: "/submissions/vote/finals",
    videoStage: CONFIG.videosheets.stage.finals,
    voteSheet: CONFIG.voteformssheets.finals.name,
    cutoff: CONFIG.ranking.final_cutoff,
  },
} as const;