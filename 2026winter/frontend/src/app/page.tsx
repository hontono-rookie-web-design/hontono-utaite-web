import Hero from "@/components/Hero";

import Footer from "@/components/Footer";
import Contact from "@/components/sections/Contact";
import RelatedLinks from "@/components/sections/RelatedLinks";
import ParticipationCardEntry from "@/components/sections/ParticipationCardEntry";
import Sponsors from "@/components/sections/Sponsors";

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-between">
      <Hero />

      {/* FE25: 無名歌唱ステージ参加作品マイリスト */}
      <section className="w-full px-4 py-10 text-center">
        <h2 className="text-2xl md:text-3xl font-bold text-base-content">
          無名歌唱ステージ開催中！
        </h2>

        <a
          href="https://www.nicovideo.jp/user/139136981/mylist/79767688"
          target="_blank"
          rel="noopener noreferrer"
          className="mt-6 inline-block rounded-xl bg-gradient-to-r from-cta-start via-cta-middle to-cta-end px-7 py-3.5 font-bold text-cta-content shadow-md transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cta-middle"
        >
          参加作品のマイリストを見る ↗
        </a>
      </section>

      <ParticipationCardEntry />

      <RelatedLinks />

      <Sponsors />

      <Contact />

      <Footer />
    </main>
  );
}