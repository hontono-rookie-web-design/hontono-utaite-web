
import Link from "next/link";
import Image from "next/image";

export default function ParticipationCardEntry() {
  return (
    <section className="w-full px-4 py-12">
      <div className="mx-auto max-w-4xl rounded-xl bg-white p-8 text-center text-gray-900 shadow-md">
        <h2 className="mb-4 text-2xl font-bold">
          参加表明カードメーカー
        </h2>

        <p className="mb-6 text-gray-600">
          名前やプロフィール画像などを入力して、
          参加表明カードを簡単に作成できます！
        </p>

        <div className="flex flex-col items-center justify-center gap-8 md:flex-row md:gap-12">
          <Image
            src="/participation-card/template-utaite.png"
            alt="参加表明カードのサンプル"
            width={1200}
            height={1600}
            className="h-auto w-32 shrink-0 rounded-lg border border-gray-200 shadow-sm sm:w-40"
          />

          <Link
            href="/participation-card"
            className="inline-block rounded-xl bg-gradient-to-r from-[#0865FF] via-[#344AE0] to-[#4936A3] px-7 py-3.5 font-bold text-white shadow-md transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#344AE0]"
          >
            参加表明カードを作成する
          </Link>
        </div>
      </div>
    </section>
  );
}
