import assert from "node:assert/strict";
import test from "node:test";

import { verifyVideoSyncAuthorization } from "../src/lib/d1/video-sync-auth.ts";

const secret = "a".repeat(64);
const wrongSecret = "b".repeat(64);

test("accepts the correct bearer token", async () => {
  assert.equal(await verifyVideoSyncAuthorization(`Bearer ${secret}`, secret), true);
});

test("rejects an incorrect bearer token", async () => {
  assert.equal(await verifyVideoSyncAuthorization(`Bearer ${wrongSecret}`, secret), false);
});

test("rejects missing authorization", async () => {
  assert.equal(await verifyVideoSyncAuthorization(null, secret), false);
});

test("rejects missing Worker secret", async () => {
  assert.equal(await verifyVideoSyncAuthorization(`Bearer ${secret}`, undefined), false);
});

test("rejects malformed authorization", async () => {
  const invalidHeaders = [
    secret,
    `Basic ${secret}`,
    `bearer ${secret}`,
    "Bearer ",
    `Bearer ${secret} extra`,
    `Bearer ${"a".repeat(63)}`,
  ];

  for (const header of invalidHeaders) {
    assert.equal(await verifyVideoSyncAuthorization(header, secret), false);
  }
});

test("rejects malformed configured secrets", async () => {
  assert.equal(await verifyVideoSyncAuthorization(`Bearer ${secret}`, "short-secret"), false);
});

test("accepts equivalent hexadecimal casing", async () => {
  const uppercaseSecret = "ABCDEF".repeat(10) + "ABCD";
  const lowercaseToken = uppercaseSecret.toLowerCase();

  assert.equal(
    await verifyVideoSyncAuthorization(`Bearer ${lowercaseToken}`, uppercaseSecret),
    true,
  );
});
