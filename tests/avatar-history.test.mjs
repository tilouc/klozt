import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_AVATAR_HISTORY,
  pushAvatarHistory,
  rollbackAvatarHistory,
} from "../src/lib/avatar-history.js";
import { isHeicFile } from "../src/lib/image-prep.js";

test("pushAvatarHistory deduplicates, caps to last 3 avatars, and rollbackAvatarHistory restores target", () => {
  let history = [];
  history = pushAvatarHistory(history, { id: "a1", imageUrl: "data:image/jpeg;base64,1", kind: "upload" }, 100);
  history = pushAvatarHistory(history, { id: "a2", imageUrl: "https://fal.media/studio-1.jpg", kind: "studio" }, 200);
  history = pushAvatarHistory(history, { id: "a3", imageUrl: "data:image/jpeg;base64,3", kind: "upload" }, 300);
  history = pushAvatarHistory(history, { id: "a4", imageUrl: "https://fal.media/studio-2.jpg", kind: "studio" }, 400);

  assert.equal(history.length, MAX_AVATAR_HISTORY);
  assert.deepEqual(history.map((e) => e.id), ["a4", "a3", "a2"]);

  // pushing duplicate moves it to front without duplicating
  history = pushAvatarHistory(history, { id: "a2-dup", imageUrl: "https://fal.media/studio-1.jpg", kind: "studio" }, 500);
  assert.equal(history.length, 3);
  assert.equal(history[0].imageUrl, "https://fal.media/studio-1.jpg");

  // rollback selects target and promotes it to index 0
  const { selected, history: rolled } = rollbackAvatarHistory(history, "a3");
  assert.equal(selected?.id, "a3");
  assert.equal(rolled[0].id, "a3");
});

test("isHeicFile detects iPhone HEIC/HEIF files by extension or MIME type", () => {
  assert.equal(isHeicFile({ name: "IMG_1024.HEIC", type: "" }), true);
  assert.equal(isHeicFile({ name: "photo.heif", type: "" }), true);
  assert.equal(isHeicFile({ name: "upload", type: "image/heic" }), true);
  assert.equal(isHeicFile({ name: "photo.jpg", type: "image/jpeg" }), false);
});
