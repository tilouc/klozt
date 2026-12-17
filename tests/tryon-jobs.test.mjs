import assert from "node:assert/strict";
import test from "node:test";
import {
  advanceTryOnJobStep,
  createTryOnJob,
  failTryOnJob,
  inferVtonCategory,
  markTryOnJobRunning,
  MAX_OUTFIT_PIECES,
  sweepStaleTryOnJobs,
  TRYON_JOB_TIMEOUT_MS,
} from "../src/lib/tryon-jobs.js";

test("inferVtonCategory classifies tops, bottoms, one-pieces, and auto cleanly", () => {
  assert.equal(inferVtonCategory("Carhartt Detroit Jacket"), "tops");
  assert.equal(inferVtonCategory("Double Knee Cargo Pants"), "bottoms");
  assert.equal(inferVtonCategory("Silk Slip Dress"), "one-pieces");
  assert.equal(inferVtonCategory("Mystery Archive Item"), "auto");
  assert.equal(inferVtonCategory("Any Title", "", "outerwear"), "tops");
  assert.equal(inferVtonCategory("Any Title", "", "bottoms"), "bottoms");
});

test("try-on job state machine handles single and multi-piece outfits (capped to 3) and watchdog timeouts", () => {
  assert.equal(createTryOnJob({ items: [], baseAvatarUrl: "https://a.jpg" }), null);
  assert.equal(createTryOnJob({ garmentImageUrl: "https://g.jpg", baseAvatarUrl: "" }), null);

  const job = createTryOnJob(
    {
      baseAvatarUrl: "https://avatar.jpg",
      items: [
        { imageUrl: "https://g1.jpg", title: "Boxy Hoodie" },
        { imageUrl: "https://g2.jpg", title: "Cargo Pants" },
        { imageUrl: "https://g3.jpg", title: "Work Jacket" },
        { imageUrl: "https://g4.jpg", title: "Extra Fourth Item" },
      ],
    },
    1000,
  );

  assert.equal(job.kind, "multi");
  assert.equal(job.totalSteps, MAX_OUTFIT_PIECES);
  assert.equal(job.items[0].category, "tops");
  assert.equal(job.items[1].category, "bottoms");
  assert.equal(job.status, "queued");

  const running = markTryOnJobRunning(job, 2000);
  assert.equal(running.status, "running");

  const step1 = advanceTryOnJobStep(running, "https://out-1.jpg", 3000);
  assert.equal(step1.status, "running");
  assert.equal(step1.completedSteps, 1);
  assert.equal(step1.currentAvatarUrl, "https://out-1.jpg");
  assert.equal(step1.resultUrl, null);

  const step2 = advanceTryOnJobStep(step1, "https://out-2.jpg", 4000);
  const step3 = advanceTryOnJobStep(step2, "https://out-3.jpg", 5000);
  assert.equal(step3.status, "completed");
  assert.equal(step3.completedSteps, 3);
  assert.equal(step3.resultUrl, "https://out-3.jpg");

  // watchdog sweeps stale running jobs but leaves fresh & completed jobs untouched
  const stale = markTryOnJobRunning(
    createTryOnJob({ garmentImageUrl: "https://g.jpg", baseAvatarUrl: "https://a.jpg" }, 1000),
    1000,
  );
  const fresh = markTryOnJobRunning(
    createTryOnJob({ garmentImageUrl: "https://g.jpg", baseAvatarUrl: "https://a.jpg" }, 1000 + TRYON_JOB_TIMEOUT_MS),
    1000 + TRYON_JOB_TIMEOUT_MS,
  );
  const { jobs: swept, changed } = sweepStaleTryOnJobs(
    [stale, fresh, step3],
    1000 + TRYON_JOB_TIMEOUT_MS + 1000,
  );
  assert.equal(changed, true);
  assert.equal(swept[0].status, "failed");
  assert.match(swept[0].error, /timed out/);
  assert.equal(swept[1].status, "running");
  assert.equal(swept[2].status, "completed");

  const failed = failTryOnJob(fresh, "FAL_KEY Exhausted", 9999);
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, "fal_key exhausted");
});
