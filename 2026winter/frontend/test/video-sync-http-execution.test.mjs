import assert from "node:assert/strict";
import test from "node:test";

import { handleVideoSyncHttpRequest } from "../src/lib/d1/video-sync-http.ts";

import { createFinalStagingHttpExecution } from "../src/lib/d1/video-sync-http-execution.ts";

const SECRET = "a".repeat(64);

const RUN_ID = "12345678-1234-4123-8123-123456789abc";

function request(runId = RUN_ID) {
  return new Request("https://example.test/api/internal/video-sync", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SECRET}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ runId }),
  });
}

test("disables execution by default", async () => {
  let calls = 0;

  const execution = createFinalStagingHttpExecution({ database: {} }, async () => {
    calls++;
    throw new Error("Must not execute");
  });

  const response = await handleVideoSyncHttpRequest(request(), SECRET, execution);

  assert.equal(response.status, 503);
  assert.equal(calls, 0);
});

test("requires a database even when enabled", async () => {
  let calls = 0;

  const execution = createFinalStagingHttpExecution({ enabled: true }, async () => {
    calls++;
    throw new Error("Must not execute");
  });

  const response = await handleVideoSyncHttpRequest(request(), SECRET, execution);

  assert.equal(response.status, 503);
  assert.equal(calls, 0);
});

test("forwards a validated run ID to the executor", async () => {
  const database = {};
  let receivedDatabase;
  let receivedRunId;

  const execution = createFinalStagingHttpExecution(
    {
      enabled: true,
      database,
    },
    async (db, runId) => {
      receivedDatabase = db;
      receivedRunId = runId;

      return {
        runId,
        outcome: "committed",
        videoCount: 5,
        videoIdsSha256: "b".repeat(64),
      };
    },
  );

  const response = await handleVideoSyncHttpRequest(
    request(RUN_ID.toUpperCase()),
    SECRET,
    execution,
  );

  assert.equal(response.status, 200);
  assert.equal(receivedDatabase, database);
  assert.equal(receivedRunId, RUN_ID);

  const result = await response.json();

  assert.equal(result.outcome, "committed");
  assert.equal(result.videoCount, 5);
});

test("rejects invalid requests before invoking the executor", async () => {
  let calls = 0;

  const execution = createFinalStagingHttpExecution(
    {
      enabled: true,
      database: {},
    },
    async () => {
      calls++;
      throw new Error("Must not execute");
    },
  );

  const response = await handleVideoSyncHttpRequest(request("invalid"), SECRET, execution);

  assert.equal(response.status, 400);
  assert.equal(calls, 0);
});

test("keeps executor errors internal", async () => {
  const execution = createFinalStagingHttpExecution(
    {
      enabled: true,
      database: {},
    },
    async () => {
      throw new Error("Sensitive D1 database information");
    },
  );

  const response = await handleVideoSyncHttpRequest(request(), SECRET, execution);

  assert.equal(response.status, 500);
  assert.equal((await response.text()).includes("Sensitive D1"), false);
});
