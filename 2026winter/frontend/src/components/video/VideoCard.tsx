"use client";

import Image from "next/image";

type Video = {
  title: string;
  author: string;
  videoUrl: string;
  thumbnailUrl: string;
};

export default function VideoCard({ video }: { video: Video }) {
  return (
    <a
      href={video.videoUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="block w-[250px]"
    >
      <div
        className="
          group relative flex aspect-square w-[250px] cursor-pointer
          flex-col overflow-hidden rounded-[5px] border border-base-300
          p-[10px] shadow-[0_4px_10px_var(--color-video-shadow)]
          transition-[transform,box-shadow] duration-200 ease-in-out
          hover:-translate-y-2 hover:scale-[1.02]
          hover:shadow-[0_8px_10px_var(--color-video-shadow-hover)]
        "
      >
        <Image
          src={video.thumbnailUrl}
          alt={video.title}
          width={640}
          height={360}
          className="pointer-events-none block aspect-video w-full shrink-0 rounded-[5px] object-cover"
          unoptimized
        />

        <div className="mt-2 min-w-0">
          <h3 className="line-clamp-2 min-h-[2.6em] break-words text-base leading-[1.3] font-bold">
            {video.title}
          </h3>

          <p className="mt-1 truncate text-xs text-base-content/80">
            {video.author}
          </p>
        </div>
      </div>
    </a>
  );
}