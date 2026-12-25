
"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

// FE5 PoC only. This is not real authentication.
const DEMO_PASSWORD = "fe5-demo";
const SESSION_KEY = "fe5-demo-editor";

export default function EditorDemoLoginPage() {
  const router = useRouter();

  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (password !== DEMO_PASSWORD) {
      setError("パスワードが正しくありません。");
      return;
    }

    // Simulate editor permission for this browser session.
    sessionStorage.setItem(SESSION_KEY, "true");

    router.replace("/dev/editor-demo");
  }

  return (
    <main className="mx-auto max-w-md px-4 py-16">
      <div className="rounded-xl border border-base-300 bg-base-100 p-6">
        <h1 className="mb-2 text-2xl font-bold">
          FE5 Demo Login
        </h1>

        <p className="mb-6 text-sm opacity-70">
          編集権限の動作確認用デモです。
        </p>

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label
              htmlFor="demo-password"
              className="mb-2 block text-sm font-medium"
            >
              テスト用パスワード
            </label>

            <input
              id="demo-password"
              type="password"
              className="input input-bordered w-full"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setError("");
              }}
              autoComplete="off"
              required
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-error">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="btn btn-primary w-full"
          >
            ログイン
          </button>
        </form>

        <p className="mt-4 text-xs opacity-60">
          ※ 認証を模擬した試作品です。
          実際のアクセス制御には使用できません。
        </p>
      </div>
    </main>
  );
}
