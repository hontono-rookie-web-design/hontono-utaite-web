import assert from "node:assert/strict";
import test from "node:test";

import { uploadStagingCollection } from "../src/lib/d1/video-staging-upload-coordinator.ts";

const RUN_ID = "12345678-1234-4123-8123-123456789abc";

function request() {
  return {
    registration: {
      runId: RUN_ID,
      status: "ルーキー",
      source: "niconico",
      collectedAt: "2026-12-29T00:00:00.000Z",
      expectedVideoCount: 2,
      expectedChunkCount: 2,
      videoIdsSha256: "a".repeat(64),
    },
    chunks: [
      {
        runId: RUN_ID,
        chunkIndex: 0,
        videos: [{ contentId: "sm100" }],
      },
      {
        runId: RUN_ID,
        chunkIndex: 1,
        videos: [{ contentId: "sm200" }],
      },
    ],
  };
}

function dependencies({
  state = "pending",
  outcomes = ["inserted", "inserted"],
  failAt = -1,
} = {}) {
  const calls = [];

  return {
    calls,

    async register(_db, registration) {
      calls.push("register");
      return {
        runId: registration.runId,
        outcome: "registered",
      };
    },

    async getStatus() {
      calls.push("status");
      return { state };
    },

    async upload(_db, chunk) {
      calls.push(`chunk:${chunk.chunkIndex}`);

      if (chunk.chunkIndex === failAt) {
        throw new Error("Upload failed");
      }

      return {
        outcome: outcomes[chunk.chunkIndex],
      };
    },
  };
}

test("uploads chunks sequentially", async () => {
  const deps = dependencies();

  const result = await uploadStagingCollection({}, request(), deps);

  assert.deepEqual(deps.calls, ["register", "status", "chunk:0", "chunk:1"]);

  assert.equal(result.uploadedChunks, 2);
  assert.equal(result.alreadyReceivedChunks, 0);
  assert.equal(result.state, "pending");
});

test("recognizes already received chunks", async () => {
  const deps = dependencies({
    outcomes: ["already_received", "inserted"],
  });

  const result = await uploadStagingCollection({}, request(), deps);

  assert.equal(result.uploadedChunks, 1);
  assert.equal(result.alreadyReceivedChunks, 1);
});

test("stops when a chunk upload fails", async () => {
  const deps = dependencies({ failAt: 0 });

  await assert.rejects(uploadStagingCollection({}, request(), deps), /Upload failed/);

  assert.deepEqual(deps.calls, ["register", "status", "chunk:0"]);
});

test("rejects non-pending runs", async () => {
  for (const state of ["verified", "committed"]) {
    const deps = dependencies({ state });

    await assert.rejects(uploadStagingCollection({}, request(), deps), /not pending/);

    assert.deepEqual(deps.calls, ["register", "status"]);
  }
});

test("rejects missing chunks before registration", async () => {
  const input = request();
  input.chunks.pop();

  const deps = dependencies();

  await assert.rejects(uploadStagingCollection({}, input, deps), /chunk count mismatch/);

  assert.deepEqual(deps.calls, []);
});

test("rejects incorrectly ordered chunks", async () => {
  const input = request();
  input.chunks.reverse();

  const deps = dependencies();

  await assert.rejects(uploadStagingCollection({}, input, deps), /Invalid staging chunk sequence/);

  assert.deepEqual(deps.calls, []);
});

test("rejects duplicate video IDs across chunks", async () => {
  const input = request();
  input.chunks[1].videos[0].contentId = "sm100";

  const deps = dependencies();

  await assert.rejects(uploadStagingCollection({}, input, deps), /duplicate staging video ID/);

  assert.deepEqual(deps.calls, []);
});

test("rejects a mismatched total video count", async () => {
  const input = request();
  input.registration.expectedVideoCount = 3;

  const deps = dependencies();

  await assert.rejects(uploadStagingCollection({}, input, deps), /video count mismatch/);

  assert.deepEqual(deps.calls, []);
});
