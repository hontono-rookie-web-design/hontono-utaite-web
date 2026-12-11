
import { Link as LinkIcon } from "lucide-react";

export default function RelatedLinks() {
  // 左側：今回のイベント関連リンク
  const currentEventLinks = [
    {
      title: "本当のルーキー歌い手祭り2026冬 TwiPla",
      desc: "イベント詳細・参加要項はこちら",
      url: "https://twipla.jp/events/741530",
    },
    {
      title: "本当のルーキー歌い手祭り公式X",
      desc: "最新情報やQ&Aを発信しています。",
      url: "https://x.com/hontono_utaite",
    },
    {
      title: "本当のルーキー歌い手祭り公式Discord",
      desc: "質問や交流はこちらでどうぞ。",
      url: "https://discord.com/invite/ku8kqgKqwy",
    },
  ];

  // 右側：関連イベント・企画
  // 新しいリンクはこの配列に追加してください
  const relatedEventLinks = [
    {
      title: "本当の投稿祭 関連リンク集",
      desc: "関連イベントや企画の情報をまとめています。",
      url: "https://lit.link/honto_ROOKIE",
    },
    {
      title: "本当のルーキー投稿祭",
      desc: "関連投稿祭の詳細はこちら",
      url: "https://twipla.jp/events/731912", // Replace with verified URL
    },
        {
      title: "本当のNEXTAGE祭",
      desc: "関連投稿祭の詳細はこちら",
      url: "https://twipla.jp/events/704387", // Replace with verified URL
    },
        {
      title: "本当のルーキー打ち上げ祭",
      desc: "関連投稿祭の詳細はこちら",
      url: "https://note.com/muk_20240901", // Replace with verified URL
    },
    

    // 以下に関連イベントのリンクを追加
    // {
    //   title: "本当のルーキー祭り",
    //   desc: "ボカロP向け投稿祭の詳細はこちら",
    //   url: "確認済みの公式URL",
    // },
    // {
    //   title: "本当のNEXTAGE祭",
    //   desc: "関連投稿祭の詳細はこちら",
    //   url: "確認済みの公式URL",
    // },
    // {
    //   title: "本当のルーキー打ち上げ祭",
    //   desc: "関連企画の情報はこちら",
    //   url: "確認済みの公式URL",
    // },
  ];

  return (
    <section id="links" className="w-full py-12 bg-slate-50">
      <div className="max-w-4xl mx-auto px-6">
        <div className="flex items-center gap-3 mb-8">
          <LinkIcon className="text-primary w-8 h-8" />
          <h3 className="text-2xl md:text-3xl font-bold text-slate-800">
            関連リンク
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* 左側：本イベント関連 */}
          <div className="space-y-4">
            <h4 className="font-semibold text-slate-700 border-b border-white pb-2">
              本イベント関連
            </h4>

            {currentEventLinks.map((link) => (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="block p-4 bg-white rounded-xl shadow-sm border border-slate-100 hover:border-primary/50 hover:shadow-md transition-all"
              >
                <div className="font-bold text-secondary text-sm mb-1">
                  {link.title}
                </div>
                <div className="text-xs text-slate-500">
                  {link.desc}
                </div>
              </a>
            ))}
          </div>

          {/* 右側：関連イベント・企画 */}
          <div className="space-y-4">
            <h4 className="font-semibold text-slate-700 border-b border-white pb-2">
              関連イベント・企画
            </h4>

            {relatedEventLinks.map((link) => (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="block p-4 bg-white rounded-xl shadow-sm border border-slate-100 hover:border-secondary/50 hover:shadow-md transition-all"
              >
                <div className="font-bold text-secondary text-sm mb-1">
                  {link.title}
                </div>
                <div className="text-xs text-slate-500">
                  {link.desc}
                </div>
              </a>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
