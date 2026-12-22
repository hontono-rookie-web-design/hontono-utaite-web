export const CONFIG = {
  event: {
    name: "本当のルーキー歌い手祭り2026冬",
  },

  ranking: {
    prelim_cutoff: 1,
    final_cutoff: null,
  },

  videosheets: {
    spreadsheetId: process.env.SPREADSHEET_ID_VIDEOS!,
    status: {
      rookie: { name: "ルーキー" },
    },
    stage: {
      preliminaries: { group_id: "prelim_group_id", rank: "prelim_rank", name: "予選" },
      finals: { group_id: "final_group_id", rank: "final_rank", name: "決勝" },
    },
  },

  voteformssheets: {
    spreadsheetId: process.env.SPREADSHEET_ID_VOTEFORM!,
    preliminaries: { name: "予選" },
    finals: { name: "決勝" },
  },

  // 人気投票の投票数（途中経過）
  votecountssheets: {
    spreadsheetId: process.env.SPREADSHEET_ID_VOTECOUNTS!,
    preliminaries: { name: "予選" },
    finals: { name: "決勝" },
  },

  images: {
    // トップのロゴ画像。現在は仮画像なので、本番画像は同名で上書きする（サイズが違う場合は width/height も変更）。
    logo: {
      src: "/images/2026winter_logo.png",
      width: 2000,
      height: 1300,
    },
    // OGP / Twitter カード用画像。現在は仮画像なので、本番画像は同名で上書きする（サイズが違う場合は width/height も変更）。
    ogp: {
      src: "/images/2026winter_ogp.png",
      width: 1200,
      height: 630,
    },
  },

  googleAnalyticsId: process.env.NEXT_PUBLIC_GOOGLE_ANALYTICS_ID || "",

  siteUrl: process.env.NEXT_PUBLIC_SITE_URL || "",
};
