export const CONFIG = {
  event: {
    name: "本当のルーキー歌い手祭り2026冬",
  },

  ranking: {
    prelim_cutoff: 3,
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

  images: {
    defaultIllustration: "/images/2026winter_logo.png",
    // トップのロゴ画像。現在は仮画像なので、本番画像は同名で上書きする（サイズが違う場合は width/height も変更）。
    logo: {
      src: "/images/2026winter_logo.png",
      width: 2000,
      height: 1300,
    },
    // OGP / Twitter カード用画像（1200x630）。現在は仮画像なので、本番画像は同名で上書きする。
    ogp: "/images/2026winter_ogp.png",
  },

  googleAnalyticsId: process.env.NEXT_PUBLIC_GOOGLE_ANALYTICS_ID || "",

  siteUrl: process.env.NEXT_PUBLIC_SITE_URL || "",
};
