/**
 * BE3: Coordinate registration and ordered staging chunk uploads.
 * BE3: 登録とステージングチャンクの順次アップロードを調整する。
 *
 * This module never verifies, commits, or deletes videos.
 * このモジュールは動画の検証、コミット、削除を行わない。
 */

import { registerStagingCollection } from "./video-staging-registration-retry.ts";
import type { StagingRegistration } from "./video-staging-registration.ts";
import { uploadStagingChunk } from "./video-staging-retry.ts";
import type { StagingChunk } from "./video-staging.ts";
import { getStagingRunStatus } from "./video-staging-status.ts";

type CoordinatorDatabase = Parameters<typeof registerStagingCollection>[0] &
  Parameters<typeof uploadStagingChunk>[0] &
  Parameters<typeof getStagingRunStatus>[0];

interface CoordinatorDependencies {
  register: typeof registerStagingCollection;
  upload: typeof uploadStagingChunk;
  getStatus: typeof getStagingRunStatus;
}

const defaultDependencies: CoordinatorDependencies = {
  register: registerStagingCollection,
  upload: uploadStagingChunk,
  getStatus: getStagingRunStatus,
};

export interface StagingUploadRequest {
  registration: StagingRegistration;
  chunks: StagingChunk[];
}

export interface StagingUploadResult {
  runId: string;
  registrationOutcome: "registered" | "already_registered";
  uploadedChunks: number;
  alreadyReceivedChunks: number;
  state: "pending";
}

/**
 * Validate all chunk identities before touching the database.
 * DB 操作の前に全チャンクの識別情報を検証する。
 */
function validateUploadRequest(input: StagingUploadRequest): void {
  if (!input || !input.registration || !Array.isArray(input.chunks)) {
    throw new Error("Invalid staging upload request");
  }

  const { registration, chunks } = input;

  if (chunks.length !== registration.expectedChunkCount) {
    throw new Error("Staging chunk count mismatch");
  }

  let videoCount = 0;
  const seenIds = new Set<string>();

  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index];

    if (
      !chunk ||
      chunk.runId?.toLowerCase() !== registration.runId?.toLowerCase() ||
      chunk.chunkIndex !== index ||
      !Array.isArray(chunk.videos) ||
      chunk.videos.length === 0 ||
      chunk.videos.length > 1000
    ) {
      throw new Error("Invalid staging chunk sequence");
    }

    for (const video of chunk.videos) {
      if (
        !video ||
        typeof video.contentId !== "string" ||
        !video.contentId ||
        seenIds.has(video.contentId)
      ) {
        throw new Error("Invalid or duplicate staging video ID");
      }

      seenIds.add(video.contentId);
    }

    videoCount += chunk.videos.length;
  }

  if (videoCount !== registration.expectedVideoCount) {
    throw new Error("Staging video count mismatch");
  }
}

/**
 * Register a pending run and upload chunks sequentially.
 * pending の実行を登録し、チャンクを順番にアップロードする。
 *
 * Interrupted uploads may resume with identical metadata.
 * 中断したアップロードは同一メタデータで再開できる。
 *
 * Existing verified or committed runs must not receive chunks.
 * verified または committed の実行にはチャンクを追加しない。
 */
export async function uploadStagingCollection(
  database: CoordinatorDatabase,
  input: StagingUploadRequest,
  dependencies: CoordinatorDependencies = defaultDependencies,
): Promise<StagingUploadResult> {
  validateUploadRequest(input);

  const registration = await dependencies.register(database, input.registration);

  const status = await dependencies.getStatus(database, registration.runId);

  if (!status || status.state !== "pending") {
    throw new Error("Staging collection is not pending");
  }

  let uploadedChunks = 0;
  let alreadyReceivedChunks = 0;

  for (const chunk of input.chunks) {
    // Stop immediately if an upload fails.
    // アップロードが失敗した場合は直ちに停止する。
    const result = await dependencies.upload(database, chunk);

    if (result.outcome === "inserted") {
      uploadedChunks++;
    } else {
      alreadyReceivedChunks++;
    }
  }

  return {
    runId: registration.runId,
    registrationOutcome: registration.outcome,
    uploadedChunks,
    alreadyReceivedChunks,
    state: "pending",
  };
}
