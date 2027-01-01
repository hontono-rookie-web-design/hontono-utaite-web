
"use client";

import dynamic from "next/dynamic";

const EditorDemo = dynamic(
  () => import("@/components/editor/EditorDemo"),
  { ssr: false },
);

export default function EditorDemoPage() {
  return <EditorDemo />;
}
