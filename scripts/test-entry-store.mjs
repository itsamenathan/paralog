// Exercises the Entry store in-process, on a temporary data directory, without
// `next build` or a running server. The store is TypeScript that uses "@/"
// aliases, so it is bundled the way the Import command is, then loaded here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { bundleForNode } from "./build-import.mjs";

const root = path.resolve(import.meta.dirname, "..");
const realDataDir = path.join(root, "data");
const realDataDirBefore = fs.existsSync(realDataDir) ? fs.readdirSync(realDataDir).sort() : null;

let bundleDir;
let tempRoot;
let store;
let dataDir;

before(async () => {
  // Migrations are read from ./drizzle relative to the working directory.
  process.chdir(root);
  process.env.PARALOG_LOG_LEVEL = "silent";
  // The bundle lives in the repository (gitignored) so better-sqlite3 and pino resolve from node_modules.
  fs.mkdirSync(path.join(root, ".test-data"), { recursive: true });
  bundleDir = fs.mkdtempSync(path.join(root, ".test-data", "entry-store-"));
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "paralog-store-"));
  const outfile = path.join(bundleDir, "store.mjs");
  await bundleForNode({
    outfile,
    stdin: {
      contents: 'export * from "@/lib/db"; export * from "@/lib/journal";',
      resolveDir: root,
      loader: "ts",
    },
  });
  store = await import(outfile);
});

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(tempRoot, "data-"));
  store.useDataDir(dataDir);
});

afterEach(() => {
  store.useDataDir();
});

after(() => {
  store?.useDataDir();
  fs.rmSync(bundleDir, { recursive: true, force: true });
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

const entryFile = (relative) => path.join(dataDir, relative);

test("the store opens on the given data directory with its own database and attachments directory", () => {
  assert.equal(store.dataDir(), dataDir);
  assert.equal(store.dbPath(), path.join(dataDir, "journal.db"));
  assert.equal(store.attachmentsDir(), path.join(dataDir, "attachments"));
  assert.equal(store.getEntry("2026-07-11").exists, false);
  assert.ok(fs.existsSync(path.join(dataDir, "journal.db")), "journal.db is created in the data directory");
  assert.deepEqual(store.dataLocations(dataDir), { dataDir, dbPath: store.dbPath(), attachmentsDir: store.attachmentsDir() });
});

test("two data directories do not share Entries", () => {
  store.saveEntry("2026-07-11", "First journal.\n");
  const other = fs.mkdtempSync(path.join(tempRoot, "data-"));
  store.useDataDir(other);
  assert.equal(store.getEntry("2026-07-11").exists, false);
  assert.deepEqual(store.entriesForMonth("2026-07"), []);
  store.useDataDir(dataDir);
  assert.equal(store.getEntry("2026-07-11").content, "First journal.\n");
});

test("the first save creates the Entry at the Save format path and records the starting Template", () => {
  store.updateSettings({ template: "## Gratitude\n" });
  const result = store.saveEntry("2026-07-11", "## Gratitude\nA good day.");
  assert.equal(result.saved, true);
  const file = entryFile("2026/07-July/2026-07-11-Saturday.md");
  assert.equal(fs.readFileSync(file, "utf8"), "## Gratitude\nA good day.\n");
  assert.equal(store.entryPath("2026-07-11"), file);

  // Changing the Template afterwards does not change the one the Entry started from.
  store.updateSettings({ template: "## Something else\n" });
  const entry = store.getEntry("2026-07-11");
  assert.equal(entry.exists, true);
  assert.equal(entry.startingTemplate, "## Gratitude\n");
  assert.equal(entry.template, "## Something else\n");
  assert.equal(entry.version, result.version);
});

test("a save with a stale base version is refused and leaves the file alone", () => {
  const first = store.saveEntry("2026-07-11", "One.", store.getEntry("2026-07-11").version);
  assert.equal(first.saved, true);
  const file = entryFile("2026/07-July/2026-07-11-Saturday.md");
  fs.writeFileSync(file, "Changed by another editor.\n");

  const refused = store.saveEntry("2026-07-11", "Mine.", first.version);
  assert.deepEqual(refused, { saved: false, conflict: true, date: "2026-07-11" });
  assert.equal(fs.readFileSync(file, "utf8"), "Changed by another editor.\n");

  // A save that would leave the file unchanged is not a Conflict, and one made on the current version is accepted.
  assert.equal(store.saveEntry("2026-07-11", "Changed by another editor.", first.version).saved, true);
  const current = store.getEntry("2026-07-11").version;
  assert.equal(store.saveEntry("2026-07-11", "Mine.", current).saved, true);
  assert.equal(fs.readFileSync(file, "utf8"), "Mine.\n");
});

test("a Revision is recorded when an Entry changes and pruned to its limit", () => {
  store.saveEntry("2026-07-11", "Draft 0");
  assert.deepEqual(store.revisionsForDate("2026-07-11"), []);
  for (let draft = 1; draft <= 53; draft += 1) store.saveEntry("2026-07-11", `Draft ${draft}`);

  const revisions = store.revisionsForDate("2026-07-11");
  assert.equal(revisions.length, 50);
  // Newest first: each Revision is what the Entry held before the next save.
  assert.equal(store.revisionForDate("2026-07-11", revisions[0].id).content, "Draft 52\n");
  assert.equal(store.revisionForDate("2026-07-11", revisions[49].id).content, "Draft 3\n");

  // Saving unchanged content records nothing more.
  store.saveEntry("2026-07-11", "Draft 53");
  assert.equal(store.revisionsForDate("2026-07-11").length, 50);
  assert.equal(store.revisionForDate("2026-07-11", revisions[0].id).content, "Draft 52\n");
});

test("a second save keeps the recorded path even after the Save format changes", () => {
  store.saveEntry("2026-07-11", "First.");
  const file = entryFile("2026/07-July/2026-07-11-Saturday.md");
  store.updateSettings({ saveFormat: "journal/YYYY-MM-DD.md" });
  store.saveEntry("2026-07-11", "Second.");
  assert.equal(fs.readFileSync(file, "utf8"), "Second.\n");
  assert.equal(fs.existsSync(entryFile("journal/2026-07-11.md")), false);

  // A Day without an Entry is placed with the new Save format.
  store.saveEntry("2026-07-12", "New day.");
  assert.equal(fs.readFileSync(entryFile("journal/2026-07-12.md"), "utf8"), "New day.\n");
  assert.equal(store.getEntry("2026-07-11").content, "Second.\n");
});

test("a Template-only Entry is not a Written day in entriesForMonth", () => {
  store.updateSettings({ template: "## Gratitude\n\n## Highlights\n" });
  store.saveEntry("2026-07-01", "## Gratitude\n\n## Highlights\n");
  store.saveEntry("2026-07-02", "## Gratitude\nWalked by the river.\n\n## Highlights\n");
  store.saveEntry("2026-08-01", "Another month.");

  const july = store.entriesForMonth("2026-07");
  assert.deepEqual(july.map((day) => day.date), ["2026-07-01", "2026-07-02"]);
  assert.equal(july[0].words, 0);
  assert.ok(july[1].words > 0);
  assert.deepEqual(store.entriesForMonth("2026-09"), []);
});

test("Memories skip Template-only Entries", () => {
  store.updateSettings({ template: "## Gratitude\n" });
  store.saveEntry("2024-07-11", "## Gratitude\n");
  store.saveEntry("2025-07-11", "## Gratitude\nPicnic with the family.");
  store.saveEntry("2023-07-12", "Not the same day.");

  const entry = store.getEntry("2026-07-11");
  assert.deepEqual(entry.previousYears, ["2025-07-11"]);
  assert.equal(entry.memories.length, 1);
  assert.equal(entry.memories[0].date, "2025-07-11");
  assert.match(entry.memories[0].excerpt, /Picnic with the family\./);
});

test("reading never scans the data directory for hand-placed files", () => {
  fs.mkdirSync(entryFile("notes"), { recursive: true });
  fs.writeFileSync(entryFile("notes/2026-07-11.md"), "Placed by hand.\n");
  assert.equal(store.getEntry("2026-07-11").exists, false);
  assert.deepEqual(store.entriesForMonth("2026-07"), []);
});

test("the store leaves the real data directory alone", () => {
  store.saveEntry("2026-07-11", "Kept in the temporary directory.");
  assert.deepEqual(fs.existsSync(realDataDir) ? fs.readdirSync(realDataDir).sort() : null, realDataDirBefore);
});
