// Exercises the Entry store in-process, on a temporary data directory, without
// a build or a running server.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, test } from "vite-plus/test";

const root = path.resolve(import.meta.dirname, "../..");
const realDataDir = path.join(root, "data");
const realDataDirBefore = fs.existsSync(realDataDir) ? fs.readdirSync(realDataDir).sort() : null;

let tempRoot;
let store;
let dataDir;

beforeAll(async () => {
  // Migrations are read from ./drizzle relative to the working directory.
  process.chdir(root);
  process.env.PARALOG_LOG_LEVEL = "silent";
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "paralog-store-"));
  // Loaded here rather than imported above, so the log level is set first.
  store = Object.assign({}, ...await Promise.all([
    import("@/lib/db"),
    import("@/lib/attachment-links"),
    import("@/lib/journal"),
    import("@/lib/entry-events"),
    import("@/lib/notifications/scheduler"),
    import("@/lib/notifications/push"),
    import("@/lib/notifications/settings"),
    import("@/lib/settings"),
    import("@/lib/db/schema"),
    import("@/lib/changed-settings"),
    import("@/lib/entry-session/entry-session"),
  ]));
});

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(tempRoot, "data-"));
  store.useDataDir(dataDir);
});

afterEach(() => {
  store.useDataDir();
});

afterAll(() => {
  store?.useDataDir();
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
  assert.equal(refused.saved, false);
  assert.equal(refused.current.content, "Changed by another editor.\n");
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

const markedUp = "# A heading\n\n**Bold** words with [a link](https://example.com) and ![a photo](photo.png) and _emphasis_ in `code`.\n\n- list item";
const markedUpExcerpt = "A heading Bold words with a link and and emphasis in code. list item";

for (const [name, content, expected] of [
  ["marked-up Markdown", markedUp, markedUpExcerpt],
  ["long prose", `${"long ".repeat(100)}end`, "long ".repeat(36)],
]) {
  test(`Memories and Random memory give the same excerpt for the same Entry: ${name}`, () => {
    store.saveEntry("2025-07-11", content);
    const [memory] = store.getEntry("2026-07-11").memories;
    const random = store.randomMemory("2026-07-11", "all");
    assert.equal(memory.excerpt, expected.slice(0, 180));
    assert.deepEqual(random, memory);
  });
}

test("Tag and person pages keep a longer excerpt with the same stripping", () => {
  store.saveEntry("2025-07-11", `${markedUp}\n\nGood #picnic`);
  store.saveEntry("2025-07-12", `${"long ".repeat(100)}#picnic`);
  const [long, short] = store.entriesTagged("picnic");
  assert.equal(short.excerpt, `${markedUpExcerpt} Good #picnic`);
  assert.equal(long.excerpt.length, 220);
});

test("a Revision of a Template-only Entry reports zero words", () => {
  store.updateSettings({ template: "## Gratitude\n\n## Highlights\n" });
  store.saveEntry("2026-07-11", "## Gratitude\n\n## Highlights\n");
  store.saveEntry("2026-07-11", "## Gratitude\nWalked by the river.\n\n## Highlights\n");
  store.saveEntry("2026-07-11", "## Gratitude\nWalked by the river.\n\n## Highlights\nHome.\n");

  const [newer, older] = store.revisionsForDate("2026-07-11");
  assert.equal(older.words, 0);
  assert.equal(newer.words, 4);

  // The Template recorded at the first save decides, not the current one.
  store.updateSettings({ template: "" });
  assert.equal(store.revisionsForDate("2026-07-11")[1].words, 0);
});

test("saving publishes the change event once, and a refused save publishes nothing", () => {
  const changes = [];
  const unsubscribe = store.subscribeToEntryChanges((change) => changes.push(change.date));
  try {
    const first = store.saveEntry("2026-07-11", "One.");
    assert.deepEqual(changes, ["2026-07-11"]);
    fs.writeFileSync(entryFile("2026/07-July/2026-07-11-Saturday.md"), "Changed elsewhere.\n");
    assert.equal(store.saveEntry("2026-07-11", "Mine.", first.version).saved, false);
    assert.deepEqual(changes, ["2026-07-11"]);
  } finally {
    unsubscribe();
  }
});

test("a Day is a Written day only when the Entry holds prose of its own", () => {
  store.updateSettings({ template: "## Gratitude\n" });
  assert.equal(store.isWrittenDay("2026-07-10"), false, "no Entry");
  store.saveEntry("2026-07-11", "## Gratitude\n");
  assert.equal(store.isWrittenDay("2026-07-11"), false, "Template-only Entry");
  store.saveEntry("2026-07-12", "## Gratitude\nA walk.");
  assert.equal(store.isWrittenDay("2026-07-12"), true);
});

test("a Reminder set to the empty rule is suppressed on a Written day and sent for a Template-only Entry or no Entry", async () => {
  store.updateSettings({ template: "## Gratitude\n" });
  store.saveEntry("2026-07-11", "## Gratitude\nA walk.");
  store.saveEntry("2026-07-12", "## Gratitude\n");
  store.updateNotificationSettings({
    notificationTimezone: "UTC",
    notificationSchedules: [{ id: "evening", enabled: true, time: "22:00", weekdays: [0, 1, 2, 3, 4, 5, 6], rule: "empty", title: "Time to journal", body: "Write." }],
  });
  store.registerPushSubscription({ endpoint: "https://push.example/device", keys: { p256dh: "p", auth: "a" } });

  const sent = [];
  const send = async (_subscription, payload) => { sent.push(payload.url); };
  const evening = (day) => new Date(`${day}T22:30:00Z`);

  await store.runNotificationScheduler(evening("2026-07-11"), send);
  assert.deepEqual(sent, [], "a Written day is suppressed");
  await store.runNotificationScheduler(evening("2026-07-12"), send);
  assert.deepEqual(sent, ["/?date=2026-07-12"], "a Template-only Entry still gets its Reminder");
  await store.runNotificationScheduler(evening("2026-07-13"), send);
  assert.deepEqual(sent, ["/?date=2026-07-12", "/?date=2026-07-13"], "a Day with no Entry gets its Reminder");
});

test("reading never scans the data directory for hand-placed files", () => {
  fs.mkdirSync(entryFile("notes"), { recursive: true });
  fs.writeFileSync(entryFile("notes/2026-07-11.md"), "Placed by hand.\n");
  assert.equal(store.getEntry("2026-07-11").exists, false);
  assert.deepEqual(store.entriesForMonth("2026-07"), []);
});

// A session on the real store, joined the way app/api/entries does it.
async function editingSession(date) {
  const kept = new Map();
  const session = store.createEntrySession({
    date,
    isOnline: () => true,
    storage: { get length() { return kept.size; }, key: (index) => [...kept.keys()][index] ?? null, getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) },
    fetch: async (_url, init) => {
      if (init?.method !== "PUT") return Response.json(store.getEntry(date));
      const { content, baseVersion } = JSON.parse(init.body);
      const result = store.saveEntry(date, content, baseVersion);
      return result.saved ? Response.json(result) : Response.json({ entry: { ...store.getEntry(date), ...result.current } }, { status: 409 });
    },
  });
  await session.open(date);
  return session;
}

const settled = () => new Promise((resolve) => { setTimeout(resolve, 20); });

async function typedOverHandPlacedFile() {
  store.updateSettings({ template: "## Gratitude\n" });
  const file = entryFile("2026/07-July/2026-07-11-Saturday.md");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "Placed by hand.\n");
  const session = await editingSession("2026-07-11");
  assert.equal(session.getState().entry.exists, false, "opening the Day does not bring the file in");
  session.edit("Typed here.");
  await session.save();
  assert.equal(session.getState().conflict.content, "Placed by hand.\n");
  assert.equal(fs.readFileSync(file, "utf8"), "Placed by hand.\n", "the file is not overwritten unseen");
  await session.refreshRemote();
  assert.ok(session.getState().conflict, "the choice stays open");
  return { session, file };
}

test("keeping new writing over a hand-placed file saves it, with the file's text as a Revision", async () => {
  const { session, file } = await typedOverHandPlacedFile();
  session.keepMine();
  await settled();
  assert.equal(session.getState().saveState, "saved");
  assert.equal(fs.readFileSync(file, "utf8"), "Typed here.\n");
  const [revision] = store.revisionsForDate("2026-07-11");
  assert.equal(store.revisionForDate("2026-07-11", revision.id).content, "Placed by hand.\n");
  assert.equal(store.getEntry("2026-07-11").startingTemplate, "## Gratitude\n");
});

test("choosing a hand-placed file over new writing makes it the Day's Entry", async () => {
  const { session } = await typedOverHandPlacedFile();
  session.takeTheirs();
  await settled();
  await session.refreshRemote();
  assert.equal(session.getState().entry.content, "Placed by hand.\n");
  assert.equal(session.getState().saveState, "saved");
  assert.equal(store.getEntry("2026-07-11").exists, true);
});

const deleteCode = (attachmentPath, acknowledge) => {
  try { store.deleteAttachment(attachmentPath, acknowledge); return "deleted"; } catch (error) { return error.code; }
};

test("an Attachment linked from an Entry cannot be deleted, and one in a Revision asks first", async () => {
  for (const [index, name] of ["photo[1].png", "report (final).pdf", "plain.txt"].entries()) {
    const date = `2026-07-0${index + 1}`;
    const attachment = await store.saveAttachment(new File(["content"], name));
    store.saveEntry(date, `See ${store.attachmentMarkdown(attachment)}\n`);
    const listed = store.listAttachments().items.find((item) => item.path === attachment.path);
    assert.deepEqual(listed.references, [{ date, occurrences: 1 }], name);
    assert.equal(deleteCode(attachment.path), "referenced", name);

    store.saveEntry(date, "Gone.\n");
    assert.equal(deleteCode(attachment.path), "revision_warning", name);
    assert.ok(fs.existsSync(path.join(dataDir, attachment.path)));
    assert.equal(deleteCode(attachment.path, true), "deleted", name);
    assert.equal(fs.existsSync(path.join(dataDir, attachment.path)), false);
  }
  assert.equal(deleteCode("attachments/../journal.db"), "invalid");
  assert.equal(deleteCode("attachments/none.txt"), "not_found");
});

test("a journal indexed before links with brackets were read protects them after upgrading", async () => {
  const attachment = await store.saveAttachment(new File(["content"], "photo[1].png"));
  store.saveEntry("2026-07-01", `${store.attachmentMarkdown(attachment)}\n`);
  // What the previous version left behind: scanned, with no link found.
  store.db().$client.exec("DELETE FROM attachment_references; UPDATE entry_content_scans SET index_version = 2");
  assert.equal(deleteCode(attachment.path), "referenced");
});

test("the store leaves the real data directory alone", () => {
  store.saveEntry("2026-07-11", "Kept in the temporary directory.");
  assert.deepEqual(fs.existsSync(realDataDir) ? fs.readdirSync(realDataDir).sort() : null, realDataDirBefore);
});

test("changing one setting leaves every other setting as it was", () => {
  const before = store.allSettings();
  store.saveSettings({ widgetLayout: { ...before.widgetLayout, hidden: ["tags"] }, autoSave: false });
  // The browser sending everything it was given back must not change anything either.
  for (const values of [() => ({ propertyIcons: { mood: "brain" } }), store.allSettings]) {
    const saved = store.saveSettings(values());
    assert.deepEqual(saved.widgetLayout.hidden, ["tags"]);
    assert.equal(saved.autoSave, false);
    assert.deepEqual(saved.propertyIcons, { mood: "brain" });
    assert.deepEqual(saved.notificationSchedules, before.notificationSchedules);
  }
});

test("a save with one refused setting stores none of them", () => {
  const before = store.allSettings();
  const [reminder] = before.notificationSchedules;
  for (const refused of [
    { notificationSchedules: [{ ...reminder, title: " " }] },
    { notificationTimezone: "Nowhere/Land" },
    { saveFormat: "../YYYY-MM-DD.md" },
  ]) {
    assert.throws(() => store.saveSettings({ vimMode: true, template: "changed", notificationTimezone: "Europe/Paris", ...refused }));
    assert.deepEqual(store.allSettings(), before);
  }
});

test("settings of the wrong kind keep what is stored", () => {
  store.saveSettings({ template: "## Mine\n", vimMode: true, entryCursorPlacement: "after-properties" });
  const before = store.allSettings();
  assert.deepEqual(store.saveSettings({ template: 5, vimMode: "no", entryCursorPlacement: "middle", saveFormat: "  ", widgetLayout: null, unknown: 1 }), before);
});

test("a journal from before Widget layouts keeps its order and hidden Tags", () => {
  const set = (key, value) => store.db().insert(store.settingsTable).values({ key, value }).run();
  set("providerOrder", JSON.stringify(["github", "archive", "immich"]));
  set("showTagCloud", "false");
  const { widgetLayout } = store.allSettings();
  assert.deepEqual(widgetLayout.hidden, ["tags", "people"]);
  assert.deepEqual(widgetLayout.context.slice(0, 3), ["github", "archive", "immich"]);
});

test("a draft sends only the settings it changed", () => {
  const current = store.allSettings();
  assert.deepEqual(store.changedSettings(current, structuredClone(current)), {});
  assert.deepEqual(store.changedSettings(current, { ...current, vimMode: true }), { vimMode: true });
});
