import assert from "node:assert/strict";
import test from "node:test";

import {
  inspectStagingCommitBudget,
  StagingCommitBudgetError,
  D1_MAX_BOUND_PARAMETERS,
  D1_MAX_SQL_BYTES,
} from "../src/lib/d1/video-staging-commit-budget.ts";

test("measures a valid commit batch", () => {
  const result = inspectStagingCommitBudget([
    {
      sql: "INSERT INTO videos (video_id) VALUES (?)",
      params: ["sm123"],
    },
    {
      sql: "UPDATE video_sync_state SET revision = ?",
      params: [1],
    },
  ]);

  assert.equal(result.statementCount, 2);
  assert.equal(result.parameterCount, 2);
  assert.ok(result.sqlBytes > 0);
  assert.equal(result.maxStatementParameters, 1);
});

test("rejects empty batches", () => {
  assert.throws(() => inspectStagingCommitBudget([]), StagingCommitBudgetError);
});

test("accepts the parameter limit boundary", () => {
  const result = inspectStagingCommitBudget([
    {
      sql: "SELECT ?",
      params: Array(D1_MAX_BOUND_PARAMETERS).fill(1),
    },
  ]);

  assert.equal(result.maxStatementParameters, D1_MAX_BOUND_PARAMETERS);
});

test("rejects excessive parameters", () => {
  assert.throws(
    () =>
      inspectStagingCommitBudget([
        {
          sql: "SELECT ?",
          params: Array(D1_MAX_BOUND_PARAMETERS + 1).fill(1),
        },
      ]),
    /parameter limit/,
  );
});

test("rejects excessive SQL length", () => {
  assert.throws(
    () =>
      inspectStagingCommitBudget([
        {
          sql: "SELECT '" + "a".repeat(D1_MAX_SQL_BYTES) + "'",
          params: [],
        },
      ]),
    /SQL size limit/,
  );
});

test("rejects invalid parameters", () => {
  assert.throws(
    () =>
      inspectStagingCommitBudget([
        {
          sql: "SELECT ?",
          params: [Infinity],
        },
      ]),
    /invalid parameter/,
  );
});

test("measures multiple statements independently", () => {
  const result = inspectStagingCommitBudget([
    { sql: "SELECT ?", params: [1] },
    { sql: "SELECT ?, ?", params: [2, 3] },
  ]);

  assert.equal(result.statementCount, 2);
  assert.equal(result.parameterCount, 3);
  assert.equal(result.maxStatementParameters, 2);
});
