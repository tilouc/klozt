import assert from "node:assert/strict";
import test from "node:test";
import {
  clearCache,
  fastFingerprintInput,
  getCachedValue,
  setCachedValue,
  withCache,
} from "../src/lib/cache.js";

test("withCache uses L1 LRU hits, coalesces concurrent singleflight requests, and respects TTL", async () => {
  await clearCache();

  let calls = 0;
  const slowFetcher = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 25));
    return { recommendedSize: "EU 43" };
  };

  // 5 concurrent identical requests coalesce into a SINGLE fetcher execution
  const parallel = await Promise.all(
    Array.from({ length: 5 }, () => withCache("klozt:cache:test-sf", slowFetcher)),
  );
  assert.equal(calls, 1);
  for (const res of parallel) {
    assert.deepEqual(res.value, { recommendedSize: "EU 43" });
  }

  // Subsequent warm hit comes directly from L1 memory with 0 extra fetcher calls
  let hitFired = false;
  const warm = await withCache("klozt:cache:test-sf", slowFetcher, {
    onHit: () => {
      hitFired = true;
    },
  });
  assert.equal(calls, 1);
  assert.equal(warm.fromCache, true);
  assert.equal(hitFired, true);

  // TTL expiry works cleanly
  await setCachedValue("klozt:cache:test-ttl", "fresh");
  assert.equal(await getCachedValue("klozt:cache:test-ttl", { ttlMs: 5000 }), "fresh");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await getCachedValue("klozt:cache:test-ttl", { ttlMs: 5 }), null);

  await clearCache();
});

test("fastFingerprintInput compresses huge data URLs deterministically while catching edits", () => {
  const bigA = "data:image/jpeg;base64," + "A".repeat(40000) + "MID1" + "B".repeat(40000);
  const bigB = "data:image/jpeg;base64," + "A".repeat(40000) + "MID2" + "B".repeat(40000);
  const fpA = fastFingerprintInput(bigA);
  const fpB = fastFingerprintInput(bigB);
  assert.ok(fpA.length < 11000, `expected compact fingerprint, got ${fpA.length}`);
  assert.notEqual(fpA, fpB);
  assert.equal(fastFingerprintInput("short-url"), "short-url");
});
