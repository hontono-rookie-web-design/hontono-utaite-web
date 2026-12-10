import VoteContent from "./VoteContent";

export const dynamic = "force-static";
export const revalidate = 1800;

export default function Page() {
  return <VoteContent />;
}
