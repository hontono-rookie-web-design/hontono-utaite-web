/**
 * BE3: Safely read JSON bodies for the internal sync API.
 * BE3: 内部同期 API の JSON 本文を安全に読み取る。
 *
 * Authentication must happen before calling this function.
 * この関数を呼び出す前に認証を済ませること。
 * No D1 operations are performed here.
 * ここでは D1 を操作しない。
 */

export const MAX_VIDEO_SYNC_BODY_BYTES = 1024 * 1024;

export class VideoSyncBodyError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);

    this.name = "VideoSyncBodyError";
    this.status = status;
  }
}

export async function readVideoSyncJsonBody(request: Request): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type");

  if (!contentType || !/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw new VideoSyncBodyError(415, "Unsupported content type");
  }

  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new VideoSyncBodyError(400, "Invalid content length");
    }

    if (Number(contentLength) > MAX_VIDEO_SYNC_BODY_BYTES) {
      throw new VideoSyncBodyError(413, "Request body too large");
    }
  }

  if (!request.body) {
    throw new VideoSyncBodyError(400, "Empty request body");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      totalBytes += value.byteLength;

      if (totalBytes > MAX_VIDEO_SYNC_BODY_BYTES) {
        void reader.cancel().catch(() => {});

        throw new VideoSyncBodyError(413, "Request body too large");
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    throw new VideoSyncBodyError(400, "Empty request body");
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed: unknown;

  try {
    const text = new TextDecoder("utf-8", {
      fatal: true,
    }).decode(bytes);

    parsed = JSON.parse(text);
  } catch {
    throw new VideoSyncBodyError(400, "Invalid JSON body");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new VideoSyncBodyError(400, "JSON body must be an object");
  }

  return parsed as Record<string, unknown>;
}
