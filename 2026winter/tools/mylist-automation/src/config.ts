import { parseArgs } from "node:util";

/**
 * ツールの実行設定
 */
export interface Config {
  inputPath: string;
  namePrefix: string;
  maxVideosPerMylist: number;
  mock: boolean;
}

/**
 * コマンドライン引数から実行設定を取得する。
 */
export function parseConfig(
  args: string[] = process.argv.slice(2),
): Config {
  const { values } = parseArgs({
    args,
    options: {
      input: {
        type: "string",
        default: "data/videos.example.json",
      },
      prefix: {
        type: "string",
        default: "DEV12 Test",
      },
      limit: {
        type: "string",
        default: "100",
      },
      mock: {
        type: "boolean",
        default: false,
      },
    },
    strict: true,
    allowPositionals: false,
  });

  const maxVideos = Number(values.limit);

  if (!Number.isSafeInteger(maxVideos) || maxVideos <= 0) {
    throw new Error(
      "マイリスごとの動画数は正の整数で指定してください。",
    );
  }

  if (values.prefix.trim() === "") {
    throw new Error("マイリス名の接頭辞を指定してください。");
  }

  if (values.input.trim() === "") {
    throw new Error("入力ファイルを指定してください。");
  }

  return {
    inputPath: values.input,
    namePrefix: values.prefix.trim(),
    maxVideosPerMylist: maxVideos,
    mock: values.mock,
  };
}