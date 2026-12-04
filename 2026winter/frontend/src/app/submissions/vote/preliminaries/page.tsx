import VoteContent from "./VoteContent";

export const dynamic = "force-static";
export const revalidate = 60;

export default function Page() {
  return <VoteContent />;
}
