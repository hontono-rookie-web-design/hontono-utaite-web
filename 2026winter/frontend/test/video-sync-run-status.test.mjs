import assert from "node:assert/strict";
import test from "node:test";

import { getCompletedVideoSyncRun } from "../src/lib/d1/video-sync-run-status.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";
const DIGEST = "a".repeat(64);

function validRow(overrides = {}) {
  return {
    run_id: RUN_ID,
    status: "ルーキー",
    source: "niconico",
    collected_at: "2026-12-26T12:00:00.000Z",
    created_at: "2026-12-26 12:00:05",
    video_ids_sha256: DIGEST,
    video_count: 3200,
    ...overrides,
  };
}

function createDatabase(row) {
  const calls = [];

  const database = {
    prepare(sql) {
      return {
        bind(...params) {
          calls.push({ sql, params });

          return {
            async first() {
              return row;
            },
          };
        },
      };
    },
  };

  return { database, calls };
}

test("returns a completed run with collection metadata", async () => {
  const { database } = createDatabase(validRow());

  const result = await getCompletedVideoSyncRun(database, RUN_ID);

  assert.deepEqual(result, {
    runId: RUN_ID,
    status: "ルーキー",
    source: "niconico",
    collectedAt: "2026-12-26T12:00:00.000Z",
    createdAt: "2026-12-26 12:00:05",
    videoIdsSha256: DIGEST,
    videoCount: 3200,
  });
});

test("allows legacy records without fingerprints", async () => {
  const { database } = createDatabase(
    validRow({
      video_ids_sha256: null,
      video_count: null,
    }),
  );

  const result = await getCompletedVideoSyncRun(database, RUN_ID);

  assert.equal(result.videoIdsSha256, null);
  assert.equal(result.videoCount, null);
});

test("returns null for an unknown run", async () => {
  const { database } = createDatabase(null);

  assert.equal(await getCompletedVideoSyncRun(database, RUN_ID), null);
});

test("rejects invalid run IDs before database access", async () => {
  const { database, calls } = createDatabase(validRow());

  await assert.rejects(getCompletedVideoSyncRun(database, "invalid"), /Invalid video sync run ID/);

  assert.equal(calls.length, 0);
});

test("rejects mismatched database run IDs", async () => {
  const { database } = createDatabase(
    validRow({
      run_id: "d4976aa3-786f-43d9-a80c-ea1c4050b9a7",
    }),
  );

  await assert.rejects(
    getCompletedVideoSyncRun(database, RUN_ID),
    /Invalid completed video sync run metadata/,
  );
});

test("rejects unsupported synchronization sources", async () => {
  const { database } = createDatabase(validRow({ source: "unknown" }));

  await assert.rejects(
    getCompletedVideoSyncRun(database, RUN_ID),
    /Invalid completed video sync run metadata/,
  );
});

test("rejects malformed collection timestamps", async () => {
  const { database } = createDatabase(validRow({ collected_at: "invalid" }));

  await assert.rejects(
    getCompletedVideoSyncRun(database, RUN_ID),
    /Invalid completed video sync run metadata/,
  );
});

test("rejects malformed creation timestamps", async () => {
  const { database } = createDatabase(validRow({ created_at: "not-a-date" }));

  await assert.rejects(
    getCompletedVideoSyncRun(database, RUN_ID),
    /Invalid completed video sync run metadata/,
  );
});

test("rejects incomplete fingerprint metadata", async () => {
  for (const overrides of [
    { video_ids_sha256: DIGEST, video_count: null },
    { video_ids_sha256: null, video_count: 5 },
  ]) {
    const { database } = createDatabase(validRow(overrides));

    await assert.rejects(
      getCompletedVideoSyncRun(database, RUN_ID),
      /Incomplete completed video sync fingerprint metadata/,
    );
  }
});

test("rejects malformed fingerprints", async () => {
  for (const fingerprint of ["invalid", "g".repeat(64), "A".repeat(64)]) {
    const { database } = createDatabase(
      validRow({
        video_ids_sha256: fingerprint,
      }),
    );

    await assert.rejects(
      getCompletedVideoSyncRun(database, RUN_ID),
      /Invalid completed video sync fingerprint metadata/,
    );
  }
});

test("rejects invalid video counts", async () => {
  for (const count of [0, -1, 1.5, "3200"]) {
    const { database } = createDatabase(validRow({ video_count: count }));

    await assert.rejects(
      getCompletedVideoSyncRun(database, RUN_ID),
      /Invalid completed video sync fingerprint metadata/,
    );
  }
});

test("uses a parameterized read-only query", async () => {
  const { database, calls } = createDatabase(validRow());

  await getCompletedVideoSyncRun(database, RUN_ID);

  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /^\s*SELECT\b/i);
  assert.match(calls[0].sql, /WHERE run_id = \?/);
  assert.match(calls[0].sql, /video_ids_sha256/);
  assert.match(calls[0].sql, /video_count/);
  assert.deepEqual(calls[0].params, [RUN_ID]);
});
