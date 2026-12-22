import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "vite-plus/test";
import { REFRESH_INTERVAL_MS, RETRY_DELAYS_MS, createEntrySession } from "../../lib/entry-session/entry-session.ts";

// The Entry editing session is exercised through its interface only: in-memory
// device storage, a fake server that enforces baseVersion exactly like
// PUT /api/entries, and a fake clock. No browser, no real timers.

const DAY = "2026-07-11";
const OTHER_DAY = "2026-07-12";
const stored = (content) => content.endsWith("\n") ? content : `${content}\n`;
const versionOf = (content) => content === undefined ? "" : crypto.createHash("sha256").update(content).digest("base64url");

function memoryStorage() {
  const map = new Map();
  return {
    map,
    get length() { return map.size; },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

function fakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    setTimeout(callback, ms) { const id = nextId++; timers.set(id, { at: now + ms, callback }); return id; },
    clearTimeout(id) { timers.delete(id); },
    get pending() { return timers.size; },
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].callback();
        await settle();
      }
      now = target;
      await settle();
    },
  };
}

async function settle() {
  for (let index = 0; index < 20; index += 1) await new Promise((resolve) => setImmediate(resolve));
}

function fakeServer() {
  const files = new Map();
  const server = {
    files,
    requests: [],
    reachable: true,
    signedIn: true,
    // When set, GET answers like the service worker does after a network failure.
    offlineCopy: false,
    entry(date) {
      const content = files.get(date);
      return { date, content: content ?? "", exists: content !== undefined, version: versionOf(content), previousYears: [], memories: [], template: "", startingTemplate: "" };
    },
    // Writing from another device or a direct file edit.
    writeElsewhere(date, content) { files.set(date, stored(content)); },
    puts: () => server.requests.filter((request) => request.method === "PUT"),
    async fetch(url, init = {}) {
      const method = init.method ?? "GET";
      const date = new URL(url, "http://paralog.test").searchParams.get("date");
      server.requests.push({ method, date, body: init.body ? JSON.parse(init.body) : undefined });
      if (!server.reachable) throw new TypeError("Failed to fetch");
      if (!server.signedIn) return Response.json({ error: "Unauthorized" }, { status: 401 });
      if (method === "GET") return Response.json(server.entry(date), server.offlineCopy ? { headers: { "X-Paralog-Offline": "1" } } : undefined);
      const { content, baseVersion } = JSON.parse(init.body);
      const previous = files.get(date);
      const next = stored(content);
      // The same rule as saveEntry: refuse unless written on top of the current copy.
      if (baseVersion !== undefined && baseVersion !== versionOf(previous) && previous !== next) {
        return Response.json({ error: "This entry changed since it was opened.", conflict: true, entry: server.entry(date) }, { status: 409 });
      }
      files.set(date, next);
      return Response.json({ saved: true, date, version: versionOf(next) });
    },
  };
  return server;
}

function setup({ autoSave = true, storage = memoryStorage(), server = fakeServer(), date = DAY, isOnline = () => server.reachable, ...options } = {}) {
  const clock = fakeClock();
  const clearedOfflineCopies = [];
  const dayWords = [];
  const session = createEntrySession({
    date,
    storage,
    fetch: (url, init) => server.fetch(url, init),
    isOnline,
    clock,
    ...options,
    clearOfflineCopies: async () => { clearedOfflineCopies.push(true); },
    onDayWords: (day, words) => dayWords.push([day, words]),
  });
  if (autoSave !== "unloaded") session.setAutoSave(autoSave);
  return { session, server, storage, clock, clearedOfflineCopies, dayWords, state: () => session.getState() };
}

async function opened(options = {}) {
  const context = setup(options);
  await context.session.open(options.date ?? DAY);
  return context;
}

test("opening a Day shows its Entry and sends nothing", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "Written yesterday");
  const { session, clock, state } = await opened({ server });
  assert.equal(state().entry.content, "Written yesterday\n");
  assert.equal(state().saveState, "saved");
  assert.equal(state().pending, false);
  await session.open(OTHER_DAY);
  assert.equal(state().entry.exists, false);
  await clock.advance(10_000);
  assert.deepEqual(server.puts(), []);
});

test("autosave sends the Entry once typing pauses, and a keystroke restarts the pause", async () => {
  const { session, server, clock, state } = await opened();
  session.edit("hello");
  assert.equal(state().saveState, "unsaved");
  await clock.advance(500);
  session.edit("hello world");
  await clock.advance(849);
  assert.deepEqual(server.puts(), []);
  await clock.advance(1);
  assert.equal(server.puts().length, 1);
  assert.deepEqual(server.puts()[0].body, { content: "hello world", baseVersion: "" });
  assert.equal(state().saveState, "saved");
  assert.equal(state().pending, false);
  assert.equal(state().entry.version, versionOf("hello world\n"));
  assert.equal(server.files.get(DAY), "hello world\n");
});

test("with autosave off the Entry is sent only by the Save action", async () => {
  const { session, server, clock, state } = await opened({ autoSave: false });
  session.edit("not yet");
  await clock.advance(60_000);
  assert.deepEqual(server.puts(), []);
  assert.equal(state().saveState, "unsaved");
  assert.equal(await session.save(), true);
  assert.equal(server.puts().length, 1);
  assert.equal(state().saveState, "saved");
  assert.equal(server.files.get(DAY), "not yet\n");
});

test("a keystroke made while a save is in flight is still saved afterwards", async () => {
  const { session, server, clock, state } = await opened();
  session.edit("first");
  await clock.advance(850);
  assert.equal(state().saveState, "saved");
  const slow = Promise.withResolvers();
  const respond = server.fetch.bind(server);
  server.fetch = async (url, init) => { if (init?.method === "PUT") await slow.promise; return respond(url, init); };
  session.edit("first, second");
  await clock.advance(850);
  assert.equal(state().saveState, "saving");
  session.edit("first, second, third");
  slow.resolve();
  await settle();
  assert.equal(state().pending, true, "the third edit has not been saved yet");
  assert.equal(state().saveState, "unsaved");
  await clock.advance(850);
  assert.equal(server.files.get(DAY), "first, second, third\n");
  assert.equal(state().pending, false);
});

test("writing typed while the Day is still loading is kept", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "from the server");
  const { session, state } = setup({ server });
  const loading = session.open(DAY);
  session.edit("typed first");
  await loading;
  assert.equal(state().entry.content, "typed first");
  assert.equal(state().pending, true);
});

test("a save made on top of an outdated copy becomes a Conflict that the Owner settles with Keep mine", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "base");
  const { session, clock, state } = await opened({ server });
  session.edit("mine");
  server.writeElsewhere(DAY, "theirs");
  await session.save();
  assert.equal(state().conflict?.content, "theirs\n");
  assert.equal(state().entry.content, "mine");
  assert.equal(server.files.get(DAY), "theirs\n", "nothing is overwritten before the Owner chooses");
  await clock.advance(60_000);
  assert.equal(server.puts().length, 1, "autosave waits for the choice");

  session.keepMine();
  await settle();
  assert.deepEqual(server.puts()[1].body, { content: "mine", baseVersion: versionOf("theirs\n") });
  assert.equal(server.files.get(DAY), "mine\n");
  assert.equal(state().conflict, null);
  assert.equal(state().saveState, "saved");
});

test("a Conflict settled with Take theirs drops the unsaved writing and never sends it", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "base");
  const { session, clock, state, storage } = await opened({ server });
  session.edit("mine");
  server.writeElsewhere(DAY, "theirs");
  await session.save();
  session.takeTheirs();
  await clock.advance(60_000);
  assert.equal(state().entry.content, "theirs\n");
  assert.equal(state().pending, false);
  assert.equal(state().saveState, "saved");
  assert.equal(state().conflict, null);
  assert.equal(server.files.get(DAY), "theirs\n");
  assert.equal(JSON.parse(storage.getItem(`paralog:entry:${DAY}`)).pending, false);
});

test("a change made elsewhere is applied to a clean Entry", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "one");
  const { session, state } = await opened({ server });
  server.writeElsewhere(DAY, "two");
  await session.refreshRemote();
  assert.equal(state().entry.content, "two\n");
  assert.equal(state().conflict, null);
  assert.equal(state().saveState, "saved");
});

test("a change made elsewhere never replaces an unsaved edit; it waits as a Conflict", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "one");
  const { session, state } = await opened({ server });
  session.edit("one, and mine");
  server.writeElsewhere(DAY, "two");
  await session.refreshRemote();
  assert.equal(state().entry.content, "one, and mine");
  assert.equal(state().conflict?.content, "two\n");
  assert.deepEqual(server.puts(), []);
});

test("a refresh answered after this device's own autosave started is not a Conflict", async () => {
  const { session, server, clock, state } = await opened();
  session.edit("first");
  await clock.advance(850);
  session.edit("first, second");
  // The refresh (focus, the 30-second poll or a change event) reads the server
  // before the autosave lands, and its answer arrives after the save began.
  const answer = Promise.withResolvers();
  const respond = server.fetch.bind(server);
  server.fetch = async (url, init) => {
    if ((init?.method ?? "GET") !== "GET") return respond(url, init);
    const response = await respond(url, init);
    await answer.promise;
    return response;
  };
  const refresh = session.refreshRemote();
  await clock.advance(850);
  answer.resolve();
  await refresh;
  await settle();
  assert.equal(state().conflict, null);
  assert.equal(server.files.get(DAY), "first, second\n");
  assert.equal(state().entry.content, "first, second", "the stale answer does not take the writing back");
  assert.equal(state().saveState, "saved");
});

test("a refresh read while this device's save is still in flight is not a Conflict", async () => {
  const { session, server, clock, state } = await opened();
  session.edit("first");
  await clock.advance(850);
  const slow = Promise.withResolvers();
  const respond = server.fetch.bind(server);
  server.fetch = async (url, init) => { if (init?.method === "PUT") await slow.promise; return respond(url, init); };
  session.edit("first, second");
  await clock.advance(850);
  assert.equal(state().saveState, "saving");
  await session.refreshRemote();
  assert.equal(state().conflict, null);
  slow.resolve();
  await settle();
  assert.equal(state().conflict, null);
  assert.equal(server.files.get(DAY), "first, second\n");
});

test("a copy served from the offline cache is not treated as a change made elsewhere", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "current");
  const { session, state } = await opened({ server });
  server.writeElsewhere(DAY, "an older visit");
  server.offlineCopy = true;
  await session.refreshRemote();
  assert.equal(state().entry.content, "current\n");
  assert.equal(state().conflict, null);
});

test("an edit made offline is Pending on the device, then sent when the connection returns", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "base");
  let told = 0;
  const { session, clock, state, storage } = await opened({ server, onJournalChange: () => { told += 1; } });
  server.reachable = false;
  session.connectionChanged();
  assert.equal(state().online, false);
  session.edit("written on the train");
  await clock.advance(850);
  assert.equal(state().saveState, "offline");
  assert.equal(JSON.parse(storage.getItem(`paralog:entry:${DAY}`)).pending, true);
  assert.equal(server.files.get(DAY), "base\n");

  server.reachable = true;
  session.connectionChanged();
  await settle();
  assert.equal(server.files.get(DAY), "written on the train\n");
  assert.equal(state().saveState, "saved");
  assert.equal(state().online, true);
  assert.equal(JSON.parse(storage.getItem(`paralog:entry:${DAY}`)).pending, false);
  assert.equal(told, 1, "the calendar hears that Pending Entries were sent");
});

test("Pending Entries from an earlier visit are sent once when the journal starts", async () => {
  const storage = memoryStorage();
  const first = await opened({ storage });
  first.server.reachable = false;
  first.session.edit("left behind");
  await first.clock.advance(850);
  assert.equal(first.server.files.has(DAY), false);

  const server = fakeServer();
  const second = setup({ storage, server });
  second.session.start();
  await settle();
  assert.equal(server.puts().length, 1);
  assert.equal(server.files.get(DAY), "left behind\n");
});

test("previously opened Entries open without a connection", async () => {
  const storage = memoryStorage();
  const server = fakeServer();
  server.writeElsewhere(DAY, "kept for the train");
  await opened({ storage, server });

  server.reachable = false;
  const { state, session } = setup({ storage, server });
  await session.open(DAY);
  assert.equal(state().entry.content, "kept for the train\n");
  assert.equal(state().saveState, "saved");
  assert.equal(state().loading, false);
});

test("writing waiting from an older copy asks before replacing what the server now holds", async () => {
  const storage = memoryStorage();
  const server = fakeServer();
  server.writeElsewhere(DAY, "base");
  const first = await opened({ storage, server });
  server.reachable = false;
  first.session.edit("mine, offline");
  await first.clock.advance(850);
  server.reachable = true;
  server.writeElsewhere(DAY, "changed on the phone");

  const { session, state } = setup({ storage, server });
  await session.open(DAY);
  assert.equal(state().entry.content, "mine, offline");
  assert.equal(state().conflict?.content, "changed on the phone\n");
  assert.deepEqual(server.puts(), []);
});

test("a save whose reply was lost is this device's own writing, not a Conflict", async () => {
  const storage = memoryStorage();
  const server = fakeServer();
  server.writeElsewhere(DAY, "base");
  const first = await opened({ storage, server });
  // The save reaches the server but the page closes before the reply.
  const respond = server.fetch.bind(server);
  server.fetch = async (url, init) => { const response = await respond(url, init); if (init?.method === "PUT") throw new TypeError("reply lost"); return response; };
  first.session.edit("landed");
  await first.clock.advance(850);
  assert.equal(server.files.get(DAY), "landed\n");

  server.fetch = respond;
  const { session, state } = setup({ storage, server });
  await session.open(DAY);
  assert.equal(state().conflict, null);
  assert.equal(state().entry.content, "landed");
  await session.save();
  assert.equal(state().saveState, "saved");
});

test("writing sent again before the Day has loaded still recognizes the earlier save whose reply was lost", async () => {
  const { session, server, storage, clock } = await opened();
  // The first save lands, but the page closes before the reply.
  const answer = server.fetch;
  server.fetch = async (url, init) => {
    if (init?.method !== "PUT") return answer(url, init);
    await answer(url, init);
    return new Promise(() => {});
  };
  session.edit("Landed.");
  await clock.advance(850);
  assert.equal(server.files.get(DAY), "Landed.\n");
  session.edit("Landed. More.");
  session.dispose();

  // The reopened page sends what is Pending at once, and only then hears what the server holds.
  let answerLoad;
  let refuseSave;
  let held = true;
  server.fetch = async (url, init) => {
    const response = await answer(url, init);
    if (!held) return response;
    await new Promise((resolve) => { if (init?.method === "PUT") refuseSave = resolve; else answerLoad = resolve; });
    return response;
  };
  const reopened = setup({ storage, server });
  reopened.session.start();
  const loading = reopened.session.open(DAY);
  await settle();
  answerLoad();
  await loading;
  assert.equal(reopened.state().conflict, null);
  held = false;
  refuseSave();
  await settle();
  assert.equal(reopened.state().conflict, null);
  assert.equal(reopened.state().saveState, "saved");
  assert.equal(server.files.get(DAY), "Landed. More.\n");
});

test("an ended session keeps the writing and syncs it after signing in again", async () => {
  const { session, server, clock, state } = await opened();
  server.signedIn = false;
  session.edit("still mine");
  await clock.advance(850);
  assert.equal(state().signedOut, true);
  assert.equal(state().saveState, "signed-out");
  server.signedIn = true;
  await session.save();
  assert.equal(state().signedOut, false);
  assert.equal(server.files.get(DAY), "still mine\n");
});

test("signing out clears journal text from the device", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "private words");
  server.writeElsewhere(OTHER_DAY, "more private words");
  const { session, storage, clearedOfflineCopies } = await opened({ server });
  await session.open(OTHER_DAY);
  assert.ok(storage.getItem(`paralog:entry:${DAY}`));
  let loggedOut = false;
  assert.equal(await session.signOut({ confirmPending: () => assert.fail("nothing is waiting"), logout: async () => { loggedOut = true; } }), true);
  assert.equal(loggedOut, true);
  assert.deepEqual([...storage.map.keys()], []);
  assert.equal(clearedOfflineCopies.length, 1);
});

test("signing out with Pending writing asks first, and keeps that writing on the device", async () => {
  const { session, server, clock, storage, clearedOfflineCopies } = await opened();
  server.reachable = false;
  session.edit("not synced");
  await clock.advance(850);

  let asked = 0;
  assert.equal(await session.signOut({ confirmPending: (count) => { asked = count; return false; }, logout: async () => assert.fail("still signed in") }), false);
  assert.equal(asked, 1);
  assert.equal(clearedOfflineCopies.length, 0);

  assert.equal(await session.signOut({ confirmPending: () => true, logout: async () => undefined }), true);
  assert.equal(JSON.parse(storage.getItem(`paralog:entry:${DAY}`)).content, "not synced");
});

test("signing out sends writing that is still waiting while the session can save it", async () => {
  const { session, server, state } = await opened();
  session.edit("last words");
  assert.equal(state().pending, true);
  await session.signOut({ confirmPending: () => assert.fail("it was sent"), logout: async () => undefined });
  assert.equal(server.files.get(DAY), "last words\n");
});

// Bug 1: leaving a Day by Back/Forward did not flush a pending Entry, although choosing from the calendar did.
test("opening another Day sends the unsaved Entry first, with autosave on", async () => {
  const { session, server, state } = await opened();
  session.edit("typed just before Back");
  await session.open(OTHER_DAY);
  await settle();
  assert.equal(server.files.get(DAY), "typed just before Back\n");
  await session.open(DAY);
  assert.equal(state().entry.content, "typed just before Back\n");
  assert.equal(state().saveState, "saved");
});

test("opening another Day sends the unsaved Entry first, with autosave off", async () => {
  const { session, server, storage } = await opened({ autoSave: false });
  session.edit("typed just before Back");
  await session.open(OTHER_DAY);
  await settle();
  assert.equal(server.files.get(DAY), "typed just before Back\n");
  assert.equal(JSON.parse(storage.getItem(`paralog:entry:${DAY}`)).pending, false);
});

test("leaving a Day with a Conflict open keeps the writing on the device and sends nothing", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "base");
  const { session, storage } = await opened({ server, autoSave: false });
  session.edit("mine");
  server.writeElsewhere(DAY, "theirs");
  await session.refreshRemote();
  await session.open(OTHER_DAY);
  assert.equal(server.files.get(DAY), "theirs\n");
  assert.deepEqual(server.puts(), []);
  assert.equal(JSON.parse(storage.getItem(`paralog:entry:${DAY}`)).content, "mine");
});

test("opening a Day never saves it merely because it was navigated to", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "already there");
  const { session, clock } = await opened({ server });
  await session.open(OTHER_DAY);
  await session.open(DAY);
  await session.open(DAY);
  await clock.advance(60_000);
  assert.deepEqual(server.puts(), []);
});

// Bug 2: changing the calendar month re-sent every Pending Entry.
test("only starting, reconnecting or an explicit sync sends Pending Entries", async () => {
  const storage = memoryStorage();
  const first = await opened({ storage });
  first.server.reachable = false;
  first.session.edit("waiting");
  await first.clock.advance(850);

  const server = fakeServer();
  server.requests.length = 0;
  const { session, clock } = setup({ storage, server });
  session.start();
  await settle();
  assert.equal(server.puts().length, 1);
  // Reading the calendar for any month, opening Days and idling send nothing more.
  session.cache.calendar("2026-07");
  session.cache.calendar("2026-08");
  session.cache.calendar("2026-06");
  await session.open(OTHER_DAY);
  await clock.advance(120_000);
  assert.equal(server.puts().length, 1);
});

// Bug 3: before the settings loaded, the debounce treated autosave as off while the flush paths treated it as on.
test("until the settings load, autosave is on for the pause and for leaving the page", async () => {
  const pause = await opened({ autoSave: "unloaded" });
  pause.session.edit("typed before settings arrived");
  await pause.clock.advance(850);
  assert.equal(pause.server.files.get(DAY), "typed before settings arrived\n");

  const hide = await opened({ autoSave: "unloaded" });
  hide.session.edit("typed, then the tab was hidden");
  hide.session.pageHidden();
  await settle();
  assert.equal(hide.server.files.get(DAY), "typed, then the tab was hidden\n");
  assert.equal(hide.session.confirmsUnload(), false);
});

test("with autosave off, neither the pause nor hiding the page sends, and closing asks first", async () => {
  const { session, server, clock } = await opened({ autoSave: false });
  session.edit("held back");
  await clock.advance(60_000);
  session.pageHidden();
  await settle();
  assert.deepEqual(server.puts(), []);
  assert.equal(session.confirmsUnload(), true);
});

test("hiding the page does not send an Entry that is already queued", async () => {
  const { session, server, clock } = await opened();
  session.edit("once");
  await clock.advance(850);
  session.edit("once more");
  session.pageHidden();
  session.pageHidden();
  await settle();
  assert.equal(server.puts().length, 2);
});

test("the calendar is told the own-word count of a Day when it is saved", async () => {
  const { session, dayWords, clock } = await opened();
  session.edit("three little words");
  await clock.advance(850);
  assert.deepEqual(dayWords, [[DAY, 3]]);
});

test("a late change reaches the Day it was made for, not the one now open", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "Monday");
  server.writeElsewhere(OTHER_DAY, "Tuesday");
  const { session, clock, state } = await opened({ server });
  await session.open(OTHER_DAY);
  assert.equal(session.amend(DAY, (content) => `${content}[note](attachments/note.txt)\n`), true);
  await clock.advance(10_000);
  assert.equal(server.files.get(DAY), "Monday\n[note](attachments/note.txt)\n");
  assert.equal(server.files.get(OTHER_DAY), "Tuesday\n");
  assert.equal(state().entry.content, "Tuesday\n");
  assert.equal(state().saveState, "saved");
});

test("a late change keeps writing that was sent when its Day was left", async () => {
  const { session, server, clock } = await opened();
  session.edit("Typed on Monday");
  void session.open(OTHER_DAY);
  session.amend(DAY, (content) => `location\n${content}`);
  await clock.advance(10_000);
  assert.equal(server.files.get(DAY), "location\nTyped on Monday\n");
  assert.equal(server.files.has(OTHER_DAY), false);
});

test("a late change never overwrites writing made elsewhere", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "Monday");
  const { session, clock, state } = await opened({ server });
  await session.open(OTHER_DAY);
  server.writeElsewhere(DAY, "Monday from the phone");
  session.amend(DAY, (content) => `${content}late\n`);
  await clock.advance(10_000);
  assert.equal(server.files.get(DAY), "Monday from the phone\n");
  await session.open(DAY);
  assert.equal(state().conflict.content, "Monday from the phone\n");
  assert.equal(state().entry.content, "Monday\nlate\n");
});

test("a change for the open Day is an ordinary edit, and one for an unknown Day is refused", async () => {
  const { session, server, clock, state } = await opened();
  assert.equal(session.amend(DAY, () => "Here"), true);
  assert.equal(state().saveState, "unsaved");
  assert.equal(session.amend("2026-01-01", () => "Nowhere"), false);
  await clock.advance(10_000);
  assert.deepEqual([...server.files], [[DAY, "Here\n"]]);
});

// The browser says it is online while the server cannot be reached: a VPN that
// dropped, a restarting container.
const serverDown = () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "base");
  return { server, isOnline: () => true };
};

test("a save that failed is sent again by itself, waiting longer each time", async () => {
  const { server, isOnline } = serverDown();
  const { session, clock, state } = await opened({ server, isOnline });
  server.reachable = false;
  session.edit("typed while the server restarted");
  await clock.advance(850);
  assert.equal(state().saveState, "offline");
  assert.equal(server.puts().length, 1);
  await clock.advance(RETRY_DELAYS_MS[0]);
  assert.equal(server.puts().length, 2);
  await clock.advance(RETRY_DELAYS_MS[0]);
  assert.equal(server.puts().length, 2, "the second wait is longer");
  server.reachable = true;
  await clock.advance(RETRY_DELAYS_MS[1]);
  assert.equal(state().saveState, "saved");
  assert.equal(state().conflict, null);
  assert.equal(server.files.get(DAY), "typed while the server restarted\n");
});

test("looking for changes after a failed save sends it instead of reporting a Conflict", async () => {
  const { server, isOnline } = serverDown();
  const { session, clock, state } = await opened({ server, isOnline });
  server.reachable = false;
  session.edit("mine");
  await clock.advance(850);
  server.reachable = true;
  await session.refreshRemote();
  await settle();
  assert.equal(state().conflict, null);
  assert.equal(state().saveState, "saved");
  assert.equal(server.files.get(DAY), "mine\n");
});

test("a failed save still asks when the Entry also changed elsewhere", async () => {
  const { server, isOnline } = serverDown();
  const { session, clock, state } = await opened({ server, isOnline });
  server.reachable = false;
  session.edit("mine");
  await clock.advance(850);
  server.reachable = true;
  server.writeElsewhere(DAY, "theirs");
  await session.refreshRemote();
  await clock.advance(300_000);
  assert.equal(state().conflict?.content, "theirs\n");
  assert.equal(server.files.get(DAY), "theirs\n");
});

test("a save that landed without an answer is recognized the next time the server is read", async () => {
  const { server, isOnline } = serverDown();
  const { session, clock, state } = await opened({ server, isOnline });
  const respond = server.fetch.bind(server);
  server.fetch = async (url, init) => { const response = await respond(url, init); if (init?.method === "PUT") throw new TypeError("reply lost"); return response; };
  session.edit("landed");
  await clock.advance(850);
  server.fetch = respond;
  await session.refreshRemote();
  assert.equal(state().saveState, "saved");
  assert.equal(state().pending, false);
  assert.equal(server.puts().length, 1);
});

test("hiding the page tries a failed save again", async () => {
  const { server, isOnline } = serverDown();
  const { session, clock } = await opened({ server, isOnline });
  server.reachable = false;
  session.edit("mine");
  await clock.advance(850);
  server.reachable = true;
  session.pageHidden();
  await settle();
  assert.equal(server.files.get(DAY), "mine\n");
});

test("a Day left with a failed save is sent while another Day is open", async () => {
  const { server, isOnline } = serverDown();
  const { session, clock, state } = await opened({ server, isOnline });
  server.reachable = false;
  session.edit("left behind");
  await session.open(OTHER_DAY);
  server.reachable = true;
  await clock.advance(RETRY_DELAYS_MS[0]);
  assert.equal(server.files.get(DAY), "left behind\n");
  assert.equal(state().entry.content, "");
  assert.equal(server.files.has(OTHER_DAY), false);
});

test("an Entry opened from the offline copy takes a change made elsewhere without asking", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "old");
  server.offlineCopy = true;
  const { session, state } = await opened({ server });
  assert.equal(state().saveState, "saved");
  server.offlineCopy = false;
  server.writeElsewhere(DAY, "newer, from the phone");
  await session.refreshRemote();
  assert.equal(state().conflict, null);
  assert.equal(state().entry.content, "newer, from the phone\n");
});

test("writing still Pending from an earlier visit is sent when its Day is opened", async () => {
  const storage = memoryStorage();
  const { server, isOnline } = serverDown();
  const first = await opened({ storage, server, isOnline });
  server.reachable = false;
  first.session.edit("from the earlier visit");
  await first.clock.advance(850);
  first.session.dispose();
  server.reachable = true;
  const { state } = await opened({ storage, server, isOnline });
  await settle();
  assert.equal(server.files.get(DAY), "from the earlier visit\n");
  assert.equal(state().saveState, "saved");
});

test("a started session looks for changes on a timer, but not while the page is hidden", async () => {
  const server = fakeServer();
  server.writeElsewhere(DAY, "one");
  let visible = false;
  let told = 0;
  const { session, clock, state } = await opened({ server, isVisible: () => visible, onJournalChange: () => { told += 1; } });
  session.start();
  server.writeElsewhere(DAY, "two");
  await clock.advance(REFRESH_INTERVAL_MS);
  assert.equal(state().entry.content, "one\n");
  visible = true;
  await clock.advance(REFRESH_INTERVAL_MS);
  assert.equal(state().entry.content, "two\n");
  assert.equal(told, 1);
  session.dispose();
  assert.equal(clock.pending, 0);
});

test("the change stream refreshes the open Day only, and reports every change", async () => {
  const server = fakeServer();
  let handlers;
  let stopped = 0;
  let told = 0;
  const { session, state } = await opened({ server, watchChanges: (given) => { handlers = given; return () => { stopped += 1; }; }, onJournalChange: () => { told += 1; } });
  session.start();
  await settle();
  server.requests.length = 0;
  handlers.changed(OTHER_DAY);
  await settle();
  assert.equal(server.requests.length, 0);
  server.writeElsewhere(DAY, "from the phone");
  handlers.changed(DAY);
  await settle();
  assert.equal(state().entry.content, "from the phone\n");
  assert.equal(told, 2);
  session.dispose();
  assert.equal(stopped, 1);
});

// Storage with room for a number of characters, like a browser's quota.
function smallStorage(room) {
  const storage = memoryStorage();
  const set = storage.setItem;
  storage.setItem = (key, value) => {
    const used = [...storage.map].reduce((total, [name, text]) => name === key ? total : total + name.length + text.length, 0);
    if (used + key.length + value.length > room) throw new DOMException("full", "QuotaExceededError");
    set(key, value);
  };
  return storage;
}

test("a full device drops the oldest synced Entries to keep new writing, never Pending ones", async () => {
  const storage = smallStorage(1_400);
  const server = fakeServer();
  for (const day of ["01", "02", "03"]) server.writeElsewhere(`2026-07-${day}`, "x".repeat(200));
  let tick = 0;
  const { session, clock, state } = await opened({ storage, server, date: "2026-07-01", now: () => new Date(tick++ * 1000).toISOString() });
  server.reachable = false;
  session.edit("Pending".padEnd(200, "."));
  await clock.advance(850);
  server.reachable = true;
  const respond = server.fetch.bind(server);
  server.fetch = async (url, init) => { if (init?.method === "PUT") throw new TypeError("down"); return respond(url, init); };
  await session.open("2026-07-02");
  await session.open("2026-07-03");
  session.edit("y".repeat(300));
  assert.equal(state().deviceFull, false);
  assert.ok(storage.getItem("paralog:entry:2026-07-01"));
  assert.equal(storage.getItem("paralog:entry:2026-07-02"), null);
  assert.equal(JSON.parse(storage.getItem("paralog:entry:2026-07-03")).content, "y".repeat(300));
});

test("writing that does not fit on the device is still shown, sent, and reported as not kept", async () => {
  const storage = smallStorage(100);
  const { server, isOnline } = serverDown();
  const { session, clock, state } = await opened({ storage, server, isOnline });
  server.reachable = false;
  session.edit("no room for this");
  await clock.advance(850);
  assert.equal(state().entry.content, "no room for this");
  assert.equal(state().deviceFull, true);
  assert.equal(state().saveState, "unsaved");
  assert.equal(session.confirmsUnload(), true);
  server.reachable = true;
  await clock.advance(RETRY_DELAYS_MS[0]);
  assert.equal(server.files.get(DAY), "no room for this\n");
  assert.equal(state().saveState, "saved");
  assert.equal(state().deviceFull, false);
  assert.equal(session.confirmsUnload(), false);
});
