import assert from "node:assert/strict";
import test from "node:test";

import { validateDeletionSafety } from "../src/lib/d1/video-safety.ts";

test("allows synchronization without deletions", () => {
  const result = validateDeletionSafety(["sm001", "sm002"], ["sm001", "sm002"], {
    fetchComplete: true,
  });

  assert.deepEqual(result.missingIds, []);
  assert.equal(result.deletionRatio, 0);
});

test("detects missing videos", () => {
  const result = validateDeletionSafety(
    ["sm001", "sm002", "sm003", "sm004", "sm005"],
    ["sm001", "sm002", "sm003", "sm004"],
    { fetchComplete: true },
  );

  assert.deepEqual(result.missingIds, ["sm005"]);
  assert.equal(result.deletionRatio, 0.2);
});

test("rejects incomplete fetches", () => {
  assert.throws(
    () =>
      validateDeletionSafety(["sm001"], ["sm001"], {
        fetchComplete: false,
      }),
    /incomplete/,
  );
});

test("rejects empty fetch results", () => {
  assert.throws(
    () =>
      validateDeletionSafety(["sm001"], [], {
        fetchComplete: true,
      }),
    /empty fetch/,
  );
});

test("rejects excessive deletions", () => {
  assert.throws(
    () =>
      validateDeletionSafety(["sm001", "sm002", "sm003", "sm004", "sm005"], ["sm001"], {
        fetchComplete: true,
      }),
    /Too many missing videos/,
  );
});

test("rejects duplicate video IDs", () => {
  assert.throws(
    () =>
      validateDeletionSafety(["sm001"], ["sm001", "sm001"], {
        fetchComplete: true,
      }),
    /Duplicate video IDs/,
  );
});

test("rejects invalid deletion thresholds", () => {
  assert.throws(
    () =>
      validateDeletionSafety(["sm001"], ["sm001"], {
        fetchComplete: true,
        maxDeletionRatio: 1.5,
      }),
    /Invalid deletion ratio/,
  );
});

test("supports an initially empty database", () => {
  const result = validateDeletionSafety([], ["sm001"], {
    fetchComplete: true,
  });

  assert.equal(result.existingCount, 0);
  assert.equal(result.deletionRatio, 0);
});
