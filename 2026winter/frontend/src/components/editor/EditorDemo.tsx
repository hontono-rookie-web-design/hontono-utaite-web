
"use client";

import { useRef, useState } from "react";
import {
  BlockNoteSchema,
  defaultBlockSpecs,
} from "@blocknote/core";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";

import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";

import styles from "./EditorDemo.module.css";

// FE5 PoC: Disable media-related blocks.
const {
  image: _image,
  video: _video,
  audio: _audio,
  file: _file,
  ...textBlockSpecs
} = defaultBlockSpecs;

// Prevent ESLint from reporting unused destructured variables.
void _image;
void _video;
void _audio;
void _file;

// Create a schema containing only supported blocks.
const schema = BlockNoteSchema.create({
  blockSpecs: textBlockSpecs,
});

type EditorBlock = typeof schema.Block;

// Sample content for the demo page.
const initialContent: (typeof schema.PartialBlock)[] = [
  {
    type: "heading",
    props: { level: 1 },
    content: "本当のルーキー歌い手祭り",
  },
  {
    type: "paragraph",
    content: "FE5 ブロックエディタのテストページです。",
  },
  {
    type: "heading",
    props: { level: 2 },
    content: "イベントについて",
  },
  {
    type: "paragraph",
    content: "編集ボタンから文章を変更できます。",
  },
  {
    type: "bulletListItem",
    content: "見出し・段落の編集",
  },
  {
    type: "bulletListItem",
    content: "ブロックの追加・削除・並べ替え",
  },
  {
    type: "bulletListItem",
    content: "文字装飾・リンクの挿入",
  },
];

export default function EditorDemo() {
  const [editing, setEditing] = useState(false);

  // Initialize the editor with the custom schema.
  const editor = useCreateBlockNote({
    schema,
    initialContent,
  });

  // Store the last saved version in memory.
  // Changes are not persisted to a database or localStorage.
  const savedContent = useRef<EditorBlock[]>(
    structuredClone(editor.document),
  );

  function handleSave() {
    // Save a snapshot of the current document.
    savedContent.current = structuredClone(editor.document);
    setEditing(false);
  }

  function handleCancel() {
    // Restore the last saved document.
    editor.replaceBlocks(
      editor.document,
      structuredClone(savedContent.current),
    );
    setEditing(false);
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">
            FE5 Editor Demo
          </h1>
          <p className="mt-1 text-sm opacity-70">
            WordPress風ブロックエディタの試作
          </p>
        </div>

        <div className="flex gap-2">
          {editing ? (
            <>
              <button
                type="button"
                className="btn btn-outline"
                onClick={handleCancel}
              >
                キャンセル
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleSave}
              >
                保存
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setEditing(true)}
            >
              編集
            </button>
          )}
        </div>
      </div>

      <div className={`${styles.editorWrapper} rounded-xl border border-base-300 bg-base-100 p-4 sm:p-6`}>
      <BlockNoteView
          editor={editor}
          editable={editing}
          theme="light"
      />
      </div>

      <p className="mt-4 text-sm opacity-60">
        ※ デモ版です。変更内容はサーバーには保存されません。
        ページを再読み込みすると初期状態に戻ります。
      </p>
    </main>
  );
}
