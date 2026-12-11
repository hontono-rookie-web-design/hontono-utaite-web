import { Link as LinkIcon } from "lucide-react";

export default function RelatedLinks() {
  const guidelineLinks = [
    {
      title: "本当のルーキー歌い手祭り2026冬Twipla",
      desc: "イベント詳細はこちら",
      url: "https://twipla.jp/events/741530",
    },
  ];

  const resourceLinks = [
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

  return (
    <section id="links" className="w-full py-12 bg-base-200">
      <div className="max-w-4xl mx-auto px-6">
        <div className="flex items-center gap-3 mb-8">
          <LinkIcon className="text-primary w-8 h-8" />
          <h3 className="text-2xl md:text-3xl font-bold text-base-content">関連リンク</h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-4">
            <h4 className="font-semibold text-base-content/90 border-b border-base-100 pb-2">
              各種募集要項
            </h4>

            {guidelineLinks.map((link, idx) => (
              <a
                key={idx}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="block p-4 bg-base-100 rounded-xl shadow-sm border border-base-300 hover:border-primary/50 hover:shadow-md transition-all"
              >
                <div className="font-bold text-secondary text-sm mb-1">{link.title}</div>

                <div className="text-xs text-base-content/70">{link.desc}</div>
              </a>
            ))}
          </div>

          <div className="space-y-4">
            <h4 className="font-semibold text-base-content/90 border-b border-base-100 pb-2">
              参加者向けリソース
            </h4>

            {resourceLinks.map((link, idx) => (
              <a
                key={idx}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="block p-4 bg-base-100 rounded-xl shadow-sm border border-base-300 hover:border-secondary/50 hover:shadow-md transition-all"
              >
                <div className="font-bold text-primary text-sm mb-1">{link.title}</div>

                <div className="text-xs text-base-content/70">{link.desc}</div>
              </a>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}