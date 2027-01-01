
"use client";

import { useRef, useState } from "react";
import {
  BlockNoteSchema,
  defaultBlockSpecs,
} from "@blocknote/core";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";

import styles from "./EditorDemo.module.css";

import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";

// FE5 PoC: Demo permission only.
// This is not real authentication.
const SESSION_KEY = "fe5-demo-editor";

// Disable media-related blocks.
const {
  image: _image,
  video: _video,
  audio: _audio,
  file: _file,
  ...textBlockSpecs
} = defaultBlockSpecs;

void _image;
void _video;
void _audio;
void _file;

const schema = BlockNoteSchema.create({
  blockSpecs: textBlockSpecs,
});

type EditorBlock = typeof schema.Block;

function getBlockText(block: EditorBlock): string {
  const content = block.content;

  if (!Array.isArray(content)) {
    return "";
  }

  function extractText(value: unknown): string {
    if (typeof value === "string") {
      return value;
    }

    if (Array.isArray(value)) {
      return value.map(extractText).join("");
    }

    if (typeof value === "object" && value !== null) {
      const item = value as Record<string, unknown>;

      if (typeof item.text === "string") {
        return item.text;
      }

      if ("content" in item) {
        return extractText(item.content);
      }
    }

    return "";
  }

  return extractText(content).trim();
}

type FeedbackRequest = {
  id: number;
  page: string;
  blockId: string | null;
  blockNumber: number | null;
  blockType: string | null;
  blockText: string;
  comment: string;
};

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
  const [showFeedback, setShowFeedback] = useState(false);
  const [feedbackTarget, setFeedbackTarget] = useState("page");
  const [feedbackComment, setFeedbackComment] = useState("");
  const [feedbackRequests, setFeedbackRequests] =
    useState<FeedbackRequest[]>([]);
  // Restore demo permission when the page loads.
  // EditorDemo is loaded client-side via dynamic import.
  const [canEdit, setCanEdit] = useState(() => {
    if (typeof window === "undefined") {
      return false;
    }

    return sessionStorage.getItem(SESSION_KEY) === "true";
  });

  const editor = useCreateBlockNote({
    schema,
    initialContent,
  });

  // Keep the last saved version in memory.
  const savedContent = useRef<EditorBlock[]>(
    structuredClone(editor.document),
  );

  function restoreSavedContent() {
    editor.replaceBlocks(
      editor.document,
      structuredClone(savedContent.current),
    );
  }

  function handleSave() {
    if (!canEdit) return;

    savedContent.current = structuredClone(editor.document);
    setEditing(false);
  }

  function handleCancel() {
    restoreSavedContent();
    setEditing(false);
  }

  function handleLogout() {
    // Discard any unsaved changes.
    restoreSavedContent();

    sessionStorage.removeItem(SESSION_KEY);

    setEditing(false);
    setCanEdit(false);
  }

  
function handleAddFeedback() {
  if (!canEdit || !feedbackComment.trim()) return;

  const blockIndex =
    feedbackTarget === "page"
      ? -1
      : editor.document.findIndex(
          (item: EditorBlock) => item.id === feedbackTarget,
        );

  const block =
    blockIndex >= 0
      ? editor.document[blockIndex]
      : undefined;

  const request: FeedbackRequest = {
    id: Date.now(),
    page: "/dev/editor-demo",
    blockId: block?.id ?? null,
    blockNumber: block ? blockIndex + 1 : null,
    blockType: block?.type ?? null,
    blockText: block ? getBlockText(block) : "",
    comment: feedbackComment.trim(),
  };

  setFeedbackRequests((previous) => [
    ...previous,
    request,
  ]);

  setFeedbackComment("");
  setShowFeedback(false);
}


  
async function handleCopyFeedback() {
  const markdown = [
    "# FE5 サイト修正・改善リクエスト",
    ...feedbackRequests.map((request, index) => {
      const target =
        request.blockNumber === null
          ? "ページ全体"
          : `ブロック ${request.blockNumber}（${request.blockType}）`;

      return [
        `## ${index + 1}. 修正・改善リクエスト`,
        "",
        `- ページ: ${request.page}`,
        `- 対象: ${target}`,
        ...(request.blockNumber !== null
          ? [
              `- 内容: ${request.blockText || "（テキストなし）"}`,
              `- ブロックID: ${request.blockId}`,
            ]
          : []),
        "",
        "### コメント",
        request.comment,
      ].join("\n");
    }),
  ].join("\n\n");

  try {
    await navigator.clipboard.writeText(markdown);
    window.alert("Markdownをコピーしました。");
  } catch {
    window.alert("コピーに失敗しました。");
  }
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

        {canEdit && (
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
              <>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={handleLogout}
                >
                  ログアウト
                </button>

                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setEditing(true)}
                >
                  編集
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <div
        className={`${styles.editorWrapper} rounded-xl border border-base-300 bg-base-100 p-4 sm:p-6`}
      >
        <BlockNoteView
          editor={editor}
          editable={editing && canEdit}
          theme="light"
        />
      </div>

      {canEdit && (
        <section className="mt-6 rounded-xl border border-base-300 bg-base-100 p-4 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold">
                修正・改善リクエスト
              </h2>
              <p className="text-sm opacity-70">
                直接編集できない箇所の修正依頼や改善案を記録できます。
              </p>
            </div>

            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setShowFeedback(!showFeedback)}
            >
              ＋ 修正依頼
            </button>
          </div>

          {showFeedback && (
            <div className="mb-4 space-y-3 rounded-lg bg-base-200 p-4">
              <div>
                <label
                  htmlFor="feedback-target"
                  className="mb-1 block text-sm font-medium"
                >
                  対象
                </label>
                
                <div>
                  <p className="mb-2 text-sm font-medium">
                    対象ブロックを選択
                  </p>

                  <div className="max-h-80 space-y-2 overflow-y-auto">
                    <button
                      type="button"
                      onClick={() => setFeedbackTarget("page")}
                      aria-pressed={feedbackTarget === "page"}
                      className={`w-full rounded-lg border p-3 text-left ${
                        feedbackTarget === "page"
                          ? "border-primary bg-primary/10"
                          : "border-base-300 bg-base-100"
                      }`}
                    >
                      <span className="font-medium">
                        ページ全体
                      </span>
                    </button>

                    {editor.document.map(
                      (block: EditorBlock, index: number) => {
                        const selected = feedbackTarget === block.id;
                        const text = getBlockText(block);

                        return (
                          <button
                            key={block.id}
                            type="button"
                            onClick={() => setFeedbackTarget(block.id)}
                            aria-pressed={selected}
                            className={`flex w-full items-start gap-3 rounded-lg border p-3 text-left ${
                              selected
                                ? "border-primary bg-primary/10"
                                : "border-base-300 bg-base-100"
                            }`}
                          >
                            <span className="rounded bg-base-200 px-2 py-1 text-xs">
                              {index + 1}
                            </span>

                            <span className="min-w-0 flex-1">
                              <span className="block text-xs opacity-60">
                                {block.type}
                              </span>

                              <span className="mt-1 block break-words text-sm">
                                {text || "（テキストなし）"}
                              </span>
                            </span>

                            {selected && (
                              <span className="text-primary">✓</span>
                            )}
                          </button>
                        );
                      },
                    )}
                  </div>
                </div>

              </div>

              <div>
                <label
                  htmlFor="feedback-comment"
                  className="mb-1 block text-sm font-medium"
                >
                  コメント
                </label>

                <textarea
                  id="feedback-comment"
                  className="textarea textarea-bordered w-full"
                  rows={3}
                  placeholder="修正したい内容や改善案を入力してください。"
                  value={feedbackComment}
                  onChange={(event) =>
                    setFeedbackComment(event.target.value)
                  }
                />
              </div>

              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!feedbackComment.trim()}
                onClick={handleAddFeedback}
              >
                リクエストを追加
              </button>
            </div>
          )}

          {feedbackRequests.length > 0 ? (
            <div className="space-y-3">
              {feedbackRequests.map((request) => (
                <div
                  key={request.id}
                  className="rounded-lg border border-base-300 p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div>
                        <p className="text-sm font-bold">
                          {request.blockNumber === null
                            ? "ページ全体"
                            : `ブロック ${request.blockNumber}（${request.blockType}）`}
                        </p>

                        {request.blockNumber !== null && (
                          <p className="mt-1 text-xs opacity-70">
                            {request.blockText || "（テキストなし）"}
                          </p>
                        )}
                      </div>
                      <p className="text-xs opacity-60">
                        {request.page}
                      </p>
                    </div>

                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() =>
                        setFeedbackRequests((previous) =>
                          previous.filter(
                            (item) => item.id !== request.id,
                          ),
                        )
                      }
                    >
                      削除
                    </button>
                  </div>

                  <p className="mt-2 whitespace-pre-wrap text-sm">
                    {request.comment}
                  </p>
                </div>
              ))}

              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={handleCopyFeedback}
              >
                Markdownをコピー
              </button>
            </div>
          ) : (
            <p className="text-sm opacity-60">
              まだリクエストはありません。
            </p>
          )}

          <p className="mt-4 text-xs opacity-60">
            ※ デモ版です。リクエストは一時的に保持され、
            ページを再読み込みすると消去されます。
          </p>
        </section>
      )}


      <p className="mt-4 text-sm opacity-60">
        ※ デモ版です。変更内容はサーバーには保存されません。
        ページを再読み込みすると初期状態に戻ります。
      </p>
    </main>
  );
}
