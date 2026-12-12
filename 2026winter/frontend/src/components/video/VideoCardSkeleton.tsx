export default function VideoCardSkeleton() {
  return (
    <div
      className="
        relative flex aspect-square w-[250px] flex-col
        overflow-hidden rounded-[5px] border border-base-300
        p-[10px] shadow-[0_4px_10px_var(--color-video-shadow)]
      "
      aria-hidden="true"
    >
      <div className="aspect-video w-full shrink-0 animate-pulse rounded-[5px] bg-base-300" />

      <div className="mt-[10px] h-4 animate-pulse rounded bg-base-300" />

      <div className="mt-[6px] h-3 w-3/5 animate-pulse rounded bg-base-300" />
    </div>
  );
}