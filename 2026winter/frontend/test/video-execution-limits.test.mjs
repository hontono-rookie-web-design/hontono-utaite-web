import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_SYNC_STATEMENTS,
  MAX_D1_BOUND_PARAMETERS,
  validateVideoExecutionLimits,
} from "../src/lib/d1/video-execution-limits.ts";

function statement(params = []) {
  return {
    sql: "SELECT 1",
    params,
  };
}

test("accepts a normal batch", () => {
  assert.doesNotThrow(() => validateVideoExecutionLimits([statement(), statement(["sm001"])]));
});

test("rejects an empty batch", () => {
  assert.throws(() => validateVideoExecutionLimits([]), /Invalid synchronization batch size/);
});

test("rejects excessive statement counts", () => {
  const statements = Array.from({ length: MAX_SYNC_STATEMENTS + 1 }, () => statement());

  assert.throws(
    () => validateVideoExecutionLimits(statements),
    /Invalid synchronization batch size/,
  );
});

test("rejects excessive bound parameters", () => {
  const params = Array(MAX_D1_BOUND_PARAMETERS + 1).fill("value");

  assert.throws(
    () => validateVideoExecutionLimits([statement(params)]),
    /Invalid D1 bound parameter count/,
  );
});

test("rejects empty SQL statements", () => {
  assert.throws(
    () => validateVideoExecutionLimits([{ sql: "  ", params: [] }]),
    /Empty SQL statement/,
  );
});

test("accepts boundary values", () => {
  const statements = Array.from({ length: MAX_SYNC_STATEMENTS }, () => statement());

  statements[0] = statement(Array(MAX_D1_BOUND_PARAMETERS).fill("value"));

  assert.doesNotThrow(() => validateVideoExecutionLimits(statements));
});
