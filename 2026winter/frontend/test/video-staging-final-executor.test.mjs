import assert from "node:assert/strict";
import test from "node:test";

import {
  executeFinalStagingSync,
  FinalSyncExecutionError,
} from "../src/lib/d1/video-staging-final-executor.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";
const STATUS = "ルーキー";
const COLLECTED_AT = "2026-12-26T12:00:00.000Z";

const VIDEO = {
  contentId: "sm10000001",
  title: "Test Video",
  userId: 12345,
  userName: "Singer",
  startTime: COLLECTED_AT,
  description: "Description",
  lengthSeconds: 180,
  viewCounter: 100,
  likeCounter: 10,
  commentCounter: 5,
  mylistCounter: 2,
  thumbnailUrl: null,
  status: STATUS,
  excluded: false,
};

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

  return Buffer.from(digest).toString("hex");
}

async function createMockDatabase({
  initialState = "verified",
  failBatch = false,
  commitBeforeError = false,
  skipCommit = false,
  revision = 0,
} = {}) {
  const fingerprint = await sha256(JSON.stringify([VIDEO.contentId]));

  const serializedVideo = JSON.stringify(VIDEO);

  const chunkHash = await sha256(`[${serializedVideo}]`);

  let state = initialState;

  const calls = {
    commitBatches: 0,
    snapshotReads: 0,
    revisionReads: 0,
  };

  function retryRow() {
    const exists = state !== "missing";
    const committed = state === "committed";

    return {
      staging_run_id: exists ? RUN_ID : null,
      staging_state: exists ? state : null,
      staging_status: exists ? STATUS : null,
      staging_source: exists ? "niconico" : null,
      staging_collected_at: exists ? COLLECTED_AT : null,
      expected_video_count: exists ? 1 : null,
      staging_fingerprint: exists ? fingerprint : null,

      completed_run_id: committed ? RUN_ID : null,
      completed_status: committed ? STATUS : null,
      completed_source: committed ? "niconico" : null,
      completed_collected_at: committed ? COLLECTED_AT : null,
      completed_video_count: committed ? 1 : null,
      completed_fingerprint: committed ? fingerprint : null,
    };
  }

  const database = {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            sql,
            params,

            async first() {
              if (/LEFT JOIN video_sync_runs/i.test(sql)) {
                return retryRow();
              }

              if (/FROM video_sync_state/i.test(sql)) {
                calls.revisionReads++;
                return { revision };
              }

              throw new Error(`Unexpected query: ${sql}`);
            },
          };
        },
      };
    },

    async batch(statements) {
      const firstSql = statements[0]?.sql ?? "";

      if (/^\s*SELECT\b/i.test(firstSql)) {
        calls.snapshotReads++;

        return [
          {
            results: [
              {
                run_id: RUN_ID,
                status: STATUS,
                source: "niconico",
                state: "verified",
                expected_video_count: 1,
                expected_chunk_count: 1,
                video_ids_sha256: fingerprint,
                staging_revision: 2,
              },
            ],
          },
          {
            results: [
              {
                chunk_index: 0,
                video_count: 1,
                chunk_sha256: chunkHash,
              },
            ],
          },
          {
            results: [
              {
                chunk_index: 0,
                video_index: 0,
                video_id: VIDEO.contentId,
                payload_json: serializedVideo,
              },
            ],
          },
        ];
      }

      calls.commitBatches++;

      assert.match(firstSql, /INSERT INTO video_sync_runs/);

      if (!skipCommit && (!failBatch || commitBeforeError)) {
        state = "committed";
      }

      if (failBatch) {
        throw new Error("Simulated D1 response failure");
      }

      return statements.map(() => ({
        success: true,
        results: [],
      }));
    },
  };

  return {
    database,
    calls,
    fingerprint,
  };
}

test("executes one final commit batch", async () => {
  const { database, calls, fingerprint } = await createMockDatabase();

  const result = await executeFinalStagingSync(database, RUN_ID);

  assert.deepEqual(result, {
    runId: RUN_ID,
    outcome: "committed",
    videoCount: 1,
    videoIdsSha256: fingerprint,
  });

  assert.equal(calls.snapshotReads, 1);
  assert.equal(calls.revisionReads, 1);
  assert.equal(calls.commitBatches, 1);
});

test("recognizes a previously committed run", async () => {
  const { database, calls } = await createMockDatabase({
    initialState: "committed",
  });

  const result = await executeFinalStagingSync(database, RUN_ID);

  assert.equal(result.outcome, "already_committed");
  assert.equal(calls.snapshotReads, 0);
  assert.equal(calls.commitBatches, 0);
});

test("recovers from a lost commit response", async () => {
  const { database, calls } = await createMockDatabase({
    failBatch: true,
    commitBeforeError: true,
  });

  const result = await executeFinalStagingSync(database, RUN_ID);

  assert.equal(result.outcome, "already_committed");
  assert.equal(calls.commitBatches, 1);
});

test("does not hide a failed transaction", async () => {
  const { database } = await createMockDatabase({
    failBatch: true,
  });

  await assert.rejects(executeFinalStagingSync(database, RUN_ID), /Simulated D1 response failure/);
});

test("does not report success without committed state", async () => {
  const { database } = await createMockDatabase({
    skipCommit: true,
  });

  await assert.rejects(executeFinalStagingSync(database, RUN_ID), /did not reach committed state/);
});

test("rejects pending collections before loading videos", async () => {
  const { database, calls } = await createMockDatabase({
    initialState: "pending",
  });

  await assert.rejects(executeFinalStagingSync(database, RUN_ID), FinalSyncExecutionError);

  assert.equal(calls.snapshotReads, 0);
  assert.equal(calls.commitBatches, 0);
});

test("rejects missing collections before database writes", async () => {
  const { database, calls } = await createMockDatabase({
    initialState: "missing",
  });

  await assert.rejects(executeFinalStagingSync(database, RUN_ID), /not ready: missing/);

  assert.equal(calls.commitBatches, 0);
});

test("rejects missing synchronization state", async () => {
  const { database, calls } = await createMockDatabase({
    revision: null,
  });

  await assert.rejects(
    executeFinalStagingSync(database, RUN_ID),
    /Missing or invalid synchronization revision/,
  );

  assert.equal(calls.commitBatches, 0);
});

test("rejects invalid run IDs without database writes", async () => {
  const { database, calls } = await createMockDatabase();

  await assert.rejects(executeFinalStagingSync(database, "invalid"), /Invalid final retry run ID/);

  assert.equal(calls.commitBatches, 0);
});
