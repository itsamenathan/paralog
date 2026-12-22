import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { test } from "vite-plus/test";
import { MAX_UPLOAD_BYTES, refusedMessage, uploadAttachments } from "../../lib/attachment-upload.ts";
import { insertionPoints } from "../../lib/editor/insertion-points.ts";

const file = (name, size = 1) => Object.defineProperty(new File(["x"], name), "size", { value: size });

// Answers by file name, after a delay so later files can finish first.
const server = (answers) => async (_url, { body }) => {
  const { name } = body.get("file");
  const { delay = 0, answer } = answers[name] ?? {};
  await new Promise((resolve) => { setTimeout(resolve, delay); });
  if (!answer) return Response.json({ path: `attachments/${name}`, displayName: name }, { status: 201 });
  return answer();
};

test("files that fail keep their reasons and never cost the others", async () => {
  const names = ["slow.png", "refused.png", "gone.png", "proxy.png", "last.png"];
  const { uploaded, refused } = await uploadAttachments([...names.map((name) => file(name)), file("film.mov", MAX_UPLOAD_BYTES + 1)], {
    fetch: server({
      "slow.png": { delay: 20 },
      "refused.png": { answer: () => Response.json({ error: "Choose a file to upload." }, { status: 400 }) },
      "gone.png": { answer: () => { throw new TypeError("Failed to fetch"); } },
      "proxy.png": { answer: () => new Response("<h1>Bad gateway</h1>", { status: 502 }) },
    }),
  });
  assert.deepEqual(uploaded.map((item) => item.displayName), ["slow.png", "last.png"], "in the order they were given");
  assert.deepEqual(refused, [
    { name: "refused.png", reason: "Choose a file to upload." },
    { name: "gone.png", reason: "The server can’t be reached." },
    { name: "proxy.png", reason: "The server refused it." },
    { name: "film.mov", reason: "Files must be 25 MB or smaller." },
  ]);
});

test("at most three files are sent at once", async () => {
  let sending = 0;
  let most = 0;
  await uploadAttachments(Array.from({ length: 8 }, (_, index) => file(`${index}.png`)), {
    fetch: async () => {
      most = Math.max(most, ++sending);
      await new Promise((resolve) => { setTimeout(resolve, 2); });
      sending -= 1;
      return Response.json({});
    },
  });
  assert.equal(most, 3);
});

test("the message names what was refused and why", () => {
  const large = "Files must be 25 MB or smaller.";
  assert.equal(refusedMessage([]), "");
  assert.equal(refusedMessage([{ name: "a.mov", reason: large }]), `a.mov was not uploaded. ${large}`);
  assert.equal(refusedMessage([{ name: "a.mov", reason: large }, { name: "b.mov", reason: large }]), `2 files were not uploaded. ${large}`);
  assert.equal(refusedMessage([{ name: "a.mov", reason: large }, { name: "b.png", reason: "No." }]), `2 files were not uploaded. a.mov: ${large} b.png: No.`);
});

test("a place held for a link moves with the text written around it", () => {
  const points = insertionPoints();
  const state = EditorState.create({ doc: "First.\nLast." });
  const point = points.hold(7);
  points.move(state.changes([{ from: 0, insert: "Before. " }, { from: 12, insert: " After." }]));
  assert.equal(point.position, 15);
  points.release(point);
  points.move(EditorState.create({ doc: "x".repeat(30) }).changes({ from: 0, insert: "yy" }));
  assert.equal(point.position, 15);
});
