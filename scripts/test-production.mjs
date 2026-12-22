// Builds Paralog the way the Docker image does and drives the production server
// against a data directory shaped like a real journal. The e2e suite runs a dev
// server with tidy fixtures, which is how two regressions reached deployments:
// pages prerendered at build time, and macOS metadata files read as entries.
// It also covers Import: dated files placed in the data directory by hand are
// not Entries until the Import command brings them in.
import "./pinned-node.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { after, before, test } from "node:test";
import Database from "better-sqlite3";
import { startFakeOidcProvider } from "./fake-oidc-provider.mjs";

const root = path.resolve(import.meta.dirname, "..");
const vp = path.join(root, "node_modules", "vite-plus", "bin", "vp");
const dist = path.join(root, "dist");
const dataDir = path.join(root, ".test-data", "production");
const password = "paralog-production-test";
let server;
let serverOutput = "";
let base;
let cookie = "";
let provider;
const oidcClient = { clientId: "paralog", clientSecret: "paralog-client-secret" };
// Built beside the server; the Docker image starts it through import.mjs.
const importCommand = path.join(dist, "server", "import.js");
const externalSource = path.join(root, ".test-data", "production-import-source");

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function write(relative, content, modified) {
  const file = path.join(dataDir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (modified) fs.utimesSync(file, modified, modified);
}

// macOS writes one of these beside every file it copies; this header and these
// attribute names are what showed up in the history widgets.
const appleDouble = Buffer.concat([
  Buffer.from([0x00, 0x05, 0x16, 0x07, 0x00, 0x02, 0x00, 0x00]),
  Buffer.from("Mac OS X        \u0000\u0002ATTR\u0000com.apple.provenance\u0000com.dropbox.attrs\u0000", "latin1"),
]);

function seed() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  const older = new Date("2020-01-01T00:00:00Z");
  write("2016/10-October/2016-10-22-Saturday.md", "The real entry for October twenty-second.\n", older);
  write("2016/10-October/._2016-10-22-Saturday.md", appleDouble);
  write("2017/02-February/._2017-02-10-Friday.md", appleDouble);
  write(".DS_Store", appleDouble);
  write(".git/2016-10-23.md", "Tooling, not a journal entry.\n");
  write(".obsidian/2016-10-24.md", "Editor state, not a journal entry.\n");
  write("2018/05-May/2018-05-06-Sunday.md", "The Entry for May sixth.\n");
}

// Files that arrive after the journal exists: an older copy of a Day that already
// has an Entry, and writing placed by hand outside the Save format.
function placeFilesByHand() {
  const older = new Date("2020-01-01T00:00:00Z");
  write("imported/2018-05-06.md", "An older copy of May sixth.\n", older);
  write("notes/2019-07-04.md", "Dropped in by hand, outside the save format.\n", older);
  write("old/2019-07-04.md", "A second file for the same day.\n", older);
}

// Every file in the data directory except the index, to show a command wrote nothing.
function snapshot(directory = dataDir) {
  const files = {};
  const walk = (current) => {
    for (const item of fs.readdirSync(current, { withFileTypes: true })) {
      const file = path.join(current, item.name);
      if (item.isDirectory()) walk(file);
      else if (!item.name.startsWith("journal.db")) files[path.relative(directory, file)] = `${fs.statSync(file).size}:${fs.statSync(file).mtimeMs}`;
    }
  };
  walk(directory);
  return files;
}

function runImport(args, expectedStatus = 0, dataDirectory = dataDir) {
  const result = spawnSync(process.execPath, ["--no-warnings", importCommand, ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: "production", PARALOG_DATA_DIR: dataDirectory },
  });
  assert.equal(result.status, expectedStatus, `import ${args.join(" ")} exited ${result.status}: ${result.stderr}`);
  return result.stdout.split("\n").filter((line) => !line.startsWith("{"));
}

async function request(pathname, init = {}) {
  return fetch(`${base}${pathname}`, { ...init, redirect: "manual", headers: { ...init.headers, ...(cookie ? { Cookie: cookie } : {}) } });
}

async function json(pathname, init) {
  const response = await request(pathname, init);
  assert.equal(response.status, 200, `${pathname} answered ${response.status}`);
  return response.json();
}

async function startServer() {
  const env = { ...process.env, NODE_ENV: "production" };
  delete env.PARALOG_PASSWORD;
  delete env.PARALOG_AUTH_SECRET;
  serverOutput = "";
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [path.join(dist, "server", "main.js")], {
    cwd: root,
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...env,
      HOSTNAME: "127.0.0.1",
      PORT: String(port),
      PARALOG_DATA_DIR: dataDir,
      PARALOG_PASSWORD: password,
      PARALOG_AUTH_SECRET: "paralog-production-test-secret",
      PARALOG_PUBLIC_URL: base,
      PARALOG_OIDC_ISSUER: provider.issuer,
      PARALOG_OIDC_CLIENT_ID: oidcClient.clientId,
      PARALOG_OIDC_CLIENT_SECRET: oidcClient.clientSecret,
      PARALOG_OIDC_SUBJECT: "owner-id",
    },
  });
  server.stdout.on("data", (chunk) => {
    serverOutput += chunk;
    if (process.env.PARALOG_TEST_SERVER_LOG) process.stdout.write(chunk);
  });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      if ((await fetch(base, { signal: AbortSignal.timeout(1_000) })).ok) return;
    } catch { /* Not listening yet. */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("The production server did not start.");
}

async function stopServer() {
  if (!server || server.exitCode !== null) return;
  const exited = new Promise((resolve) => server.once("exit", resolve));
  server.kill();
  await exited;
}

before(async () => {
  // Docker builds the image before any secret exists, so the build must not
  // see the password a deployment will run with.
  const env = { ...process.env, NODE_ENV: "production" };
  delete env.PARALOG_PASSWORD;
  delete env.PARALOG_AUTH_SECRET;
  const build = spawnSync(process.execPath, [vp, "build"], { cwd: root, env, stdio: ["ignore", "inherit", "inherit"] });
  assert.equal(build.status, 0, "vp build failed");

  seed();
  provider = await startFakeOidcProvider(oidcClient);
  await startServer();
}, { timeout: 300_000 });

after(() => {
  server?.kill();
  fs.rmSync(externalSource, { recursive: true, force: true });
  provider?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// What the server put in the page for the client to render.
async function pageData(pathname, init) {
  const html = await (await request(pathname, init)).text();
  return JSON.parse(html.match(/<script id="page-data" type="application\/json">(.*?)<\/script>/s)[1]);
}

test("pages carry the state of the session that asked, and nothing but the service worker may keep them", async () => {
  assert.match(fs.readFileSync(path.join(dist, "client", "index.html"), "utf8"), /<!--page-data-->/, "the build decided what a page shows");
  assert.equal((await request("/index.html")).status, 404, "the unfilled page is reachable");
  for (const route of ["/", "/attachments", "/tags/anything", "/people/anyone"]) {
    const response = await request(route);
    assert.match(response.headers.get("cache-control"), /private.*no-store/, route);
    assert.deepEqual(await pageData(route), { page: "login", password: true, oidc: "Pocket ID" }, route);
  }
});

test("the built files are served compressed and kept, while the service worker is checked every time", async () => {
  const html = await (await request("/")).text();
  const script = html.match(/src="(\/_next\/static\/[^"]+\.js)"/)[1];
  const asset = await request(script, { headers: { "Accept-Encoding": "gzip" } });
  assert.equal(asset.headers.get("content-encoding"), "gzip");
  assert.match(asset.headers.get("cache-control"), /immutable/);
  assert.match((await request("/sw.js")).headers.get("cache-control"), /max-age=0/);
  assert.match((await request("/manifest.webmanifest")).headers.get("content-type"), /application\/manifest\+json/);
  assert.equal((await request("/_next/static/missing.js")).status, 404);
  const missing = await request("/no-such-page", { headers: { Accept: "text/html" } });
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /"page":"not-found"/);
});

test("signing in works on a build made without the password", async () => {
  assert.equal((await pageData("/")).password, true);
  assert.equal((await request("/api/entries?date=2016-10-22")).status, 401);

  const response = await request("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
  assert.equal(response.status, 200);
  cookie = response.headers.get("set-cookie").split(";")[0];
  assert.deepEqual(await pageData("/"), { page: "journal" });
  assert.deepEqual(await pageData("/attachments"), { page: "attachments" });
});

test("hidden files and folders never become entries", async () => {
  assert.deepEqual((await json("/api/calendar?month=2016-10")).dates, ["2016-10-22"]);
  assert.deepEqual((await json("/api/calendar?month=2017-02")).dates, []);
  assert.equal((await json("/api/entries?date=2016-10-22")).content, "The real entry for October twenty-second.\n");
  const memories = (await json("/api/entries?date=2026-10-22")).memories;
  assert.deepEqual(memories.map((memory) => [memory.date, memory.excerpt]), [["2016-10-22", "The real entry for October twenty-second."]]);
  assert.deepEqual((await json("/api/search?q=dropbox")).results, []);
});

test("an open change stream does not hold up a restart, and saves announce themselves on it", async () => {
  const stream = await request("/api/entries/events");
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let received = decoder.decode((await reader.read()).value);
  await putEntry("2022-01-01", "Announced.");
  while (!received.includes("2022-01-01")) received += decoder.decode((await reader.read()).value);
  const started = Date.now();
  await stopServer();
  assert.ok(Date.now() - started < 3_000, `stopping took ${Date.now() - started} ms`);
  await startServer();
});

test("an Attachment keeps its size, which the service worker needs to store it", async () => {
  const body = new FormData();
  body.append("file", new File(["plain text ".repeat(500)], "notes.txt", { type: "text/plain" }));
  const upload = await request("/api/uploads", { method: "POST", body });
  assert.equal(upload.status, 201);
  const { path: saved } = await upload.json();
  const file = await request(`/${saved}`, { headers: { "Accept-Encoding": "gzip" } });
  assert.equal(file.headers.get("content-length"), "5500");
  assert.equal((await file.text()).length, 5500);
  const part = await request(`/${saved}`, { headers: { Range: "bytes=0-4" } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), "plain");
});

const putEntry = (date, content, baseVersion) => json(`/api/entries?date=${date}`, {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ content, baseVersion }),
});

test("dated files placed in the data directory are not Entries, and the next start says how many", async () => {
  placeFilesByHand();
  const unseen = async () => {
    assert.deepEqual((await json("/api/calendar?month=2019-07")).dates, []);
    const entry = await json("/api/entries?date=2019-07-04");
    assert.equal(entry.exists, false);
    assert.equal(entry.content, "");
    assert.deepEqual((await json("/api/search?q=by+hand")).results, []);
    assert.equal((await json("/api/entries?date=2018-05-06")).content, "The Entry for May sixth.\n");
  };
  await unseen();

  await stopServer();
  await startServer();
  assert.match(serverOutput, /2 dated Markdown files are in .+ but not in the journal\. Run the Import command/);
  assert.doesNotMatch(serverOutput, /rebuilt the journal index/);
  await unseen();
});

test("Import --dry-run reports the plan and writes nothing", async () => {
  const before = snapshot();
  const output = runImport([dataDir, "--dry-run"]);
  assert.match(output.join("\n"), /Dry run: nothing was written/);
  assert.ok(output.some((line) => /^Would import {2}2019-07-04 {2}notes\/2019-07-04\.md -> 2019\/07-July\/2019-07-04-Thursday\.md$/.test(line)), output.join("\n"));
  assert.ok(output.some((line) => /^Would import 1 Entry\.$/.test(line)));
  assert.deepEqual(snapshot(), before);
  assert.deepEqual((await json("/api/calendar?month=2019-07")).dates, []);
});

test("Import copies hand-placed files into the Save format, skips and reports the rest, and leaves existing Entries alone", async () => {
  const original = path.join(dataDir, "notes/2019-07-04.md");
  const originalStat = fs.statSync(original);
  const entryFile = path.join(dataDir, "2018/05-May/2018-05-06-Sunday.md");
  const entryBefore = fs.statSync(entryFile);

  const output = runImport([dataDir]);
  const report = output.join("\n");
  assert.ok(output.some((line) => /^Imported {2}2019-07-04 {2}notes\/2019-07-04\.md -> 2019\/07-July\/2019-07-04-Thursday\.md$/.test(line)), report);
  assert.match(report, /^Imported 1 Entry\.$/m);
  const skipped = (file, reason) => assert.ok(output.some((line) => line.startsWith("Skipped") && line.includes(` ${file}: `) && line.endsWith(reason)), `${file} was not reported as skipped (${reason})\n${report}`);
  skipped(".git/", "hidden file or folder");
  skipped(".obsidian/", "hidden file or folder");
  skipped("2016/10-October/._2016-10-22-Saturday.md", "hidden file or folder");
  skipped("2017/02-February/._2017-02-10-Friday.md", "hidden file or folder");
  skipped("imported/2018-05-06.md", "that Day already has an Entry");
  skipped("2018/05-May/2018-05-06-Sunday.md", "that Day already has an Entry");
  skipped("old/2019-07-04.md", "an earlier file in this Import already claimed that Day");

  // The copy is the Entry; the original is exactly as it was.
  assert.equal(fs.readFileSync(path.join(dataDir, "2019/07-July/2019-07-04-Thursday.md"), "utf8"), "Dropped in by hand, outside the save format.\n");
  assert.equal(fs.readFileSync(original, "utf8"), "Dropped in by hand, outside the save format.\n");
  assert.equal(fs.statSync(original).mtimeMs, originalStat.mtimeMs);
  assert.equal(fs.readFileSync(path.join(dataDir, "old/2019-07-04.md"), "utf8"), "A second file for the same day.\n");
  assert.deepEqual((await json("/api/calendar?month=2019-07")).dates, ["2019-07-04"]);
  const entry = await json("/api/entries?date=2019-07-04");
  assert.equal(entry.exists, true);
  assert.equal(entry.content, "Dropped in by hand, outside the save format.\n");
  assert.deepEqual((await json("/api/search?q=by+hand")).results.map((result) => result.date), ["2019-07-04"]);

  // A Day that already had an Entry keeps its writing and its Revisions.
  assert.equal((await json("/api/entries?date=2018-05-06")).content, "The Entry for May sixth.\n");
  assert.equal(fs.statSync(entryFile).mtimeMs, entryBefore.mtimeMs);
  assert.deepEqual((await json("/api/revisions?date=2018-05-06")).revisions, []);

  // Hidden and AppleDouble files never became Entries.
  assert.deepEqual((await json("/api/calendar?month=2016-10")).dates, ["2016-10-22"]);
  assert.deepEqual((await json("/api/calendar?month=2017-02")).dates, []);
  assert.deepEqual((await json("/api/search?q=dropbox")).results, []);

  // Running it again changes nothing: every Day now has an Entry.
  const after = snapshot();
  assert.match(runImport([dataDir]).join("\n"), /^Imported 0 Entries\.$/m);
  assert.deepEqual(snapshot(), after);

  // Edits go to the Entry's copy in the Save format; the original is never touched again.
  const saved = await putEntry("2019-07-04", "Edited in the app.", entry.version);
  assert.equal(saved.saved, true);
  assert.equal(fs.readFileSync(path.join(dataDir, "2019/07-July/2019-07-04-Thursday.md"), "utf8"), "Edited in the app.\n");
  assert.equal(fs.readFileSync(original, "utf8"), "Dropped in by hand, outside the save format.\n");
});

test("Import brings in files from a folder outside the data directory and never changes the source", async () => {
  fs.rmSync(externalSource, { recursive: true, force: true });
  const files = {
    "vault/2020-03-03-Tuesday.md": "From an old vault.\n",
    "vault/2020-03-03-copy.md": "A copy of the same day.\n",
    "vault/._2020-03-04.md": appleDouble,
    "vault/.trash/2020-03-05.md": "Deleted in Obsidian.\n",
    "vault/readme.md": "Not dated.\n",
    "vault/2020-13-45.md": "Not a real date.\n",
    "vault/2018-05-06.md": "Another copy of a Day that has an Entry.\n",
  };
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(externalSource, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const before = snapshot(externalSource);
  const output = runImport([externalSource]).join("\n");
  assert.match(output, /^Imported {2}2020-03-03 {2}vault\/2020-03-03-Tuesday\.md -> 2020\/03-March\/2020-03-03-Tuesday\.md$/m);
  assert.match(output, /^Imported 1 Entry\.$/m);
  assert.match(output, /vault\/2020-03-03-copy\.md: an earlier file in this Import already claimed that Day/);
  assert.match(output, /vault\/2020-13-45\.md: the date in the file name is not a real calendar date/);
  assert.match(output, /vault\/readme\.md: no YYYY-MM-DD date in the file name/);
  assert.match(output, /vault\/\.trash\/: hidden file or folder/);
  assert.match(output, /vault\/2018-05-06\.md: that Day already has an Entry/);
  assert.deepEqual(snapshot(externalSource), before);
  assert.deepEqual((await json("/api/calendar?month=2020-03")).dates, ["2020-03-03"]);
  assert.equal((await json("/api/entries?date=2020-03-03")).content, "From an old vault.\n");
  assert.equal((await json("/api/entries?date=2018-05-06")).content, "The Entry for May sixth.\n");

  assert.match(runImport([path.join(externalSource, "missing")], 1).join("\n"), /^$/);
  runImport([], 2);
});

test("Import works on a fresh data directory whose source folder sits inside it, as in Docker", () => {
  const fresh = path.join(root, ".test-data", "production-fresh");
  fs.rmSync(fresh, { recursive: true, force: true });
  try {
    fs.mkdirSync(path.join(fresh, "import"), { recursive: true });
    fs.writeFileSync(path.join(fresh, "import", "2022-02-02.md"), "Waiting in the import folder.\n");
    const dry = runImport([path.join(fresh, "import"), "--dry-run"], 0, fresh).join("\n");
    assert.match(dry, /^Would import 1 Entry\.$/m);
    assert.equal(fs.existsSync(path.join(fresh, "journal.db")), false, "a dry run created journal.db");
    assert.match(runImport([path.join(fresh, "import")], 0, fresh).join("\n"), /^Imported 1 Entry\.$/m);
    assert.equal(fs.readFileSync(path.join(fresh, "2022/02-February/2022-02-02-Wednesday.md"), "utf8"), "Waiting in the import folder.\n");
    assert.equal(fs.readFileSync(path.join(fresh, "import", "2022-02-02.md"), "utf8"), "Waiting in the import folder.\n");
  } finally {
    fs.rmSync(fresh, { recursive: true, force: true });
  }
});

test("an Entry saved under an earlier Save format stays readable and editable, and edits made on disk reach it", async () => {
  const settings = (saveFormat) => json("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ saveFormat }) });
  await settings("YYYY-MM-DD.md");
  try {
    const earlier = await json("/api/entries?date=2016-10-22");
    assert.equal(earlier.content, "The real entry for October twenty-second.\n");
    await putEntry("2016-10-22", "Still in the old place.", earlier.version);
    assert.equal(fs.readFileSync(path.join(dataDir, "2016/10-October/2016-10-22-Saturday.md"), "utf8"), "Still in the old place.\n");
    assert.equal(fs.existsSync(path.join(dataDir, "2016-10-22.md")), false);

    // A new Day follows the new Save format.
    await putEntry("2021-01-01", "A new year.");
    assert.equal(fs.readFileSync(path.join(dataDir, "2021-01-01.md"), "utf8"), "A new year.\n");

    // Editing an Entry's file directly still shows up when the Entry is read.
    fs.writeFileSync(path.join(dataDir, "2016/10-October/2016-10-22-Saturday.md"), "Changed by another editor.\n");
    const edited = await json("/api/entries?date=2016-10-22");
    assert.equal(edited.content, "Changed by another editor.\n");
    assert.notEqual(edited.version, earlier.version);
  } finally {
    await settings("YYYY/MM-MMMM/YYYY-MM-DD-dddd.md");
  }
});

test("an Entry holding only the Template is not a Written day, however the Template changes later", async () => {
  const put = (pathname, body) => json(pathname, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const template = "## Gratitude\n\nWhat went well?\n";
  await put("/api/settings", { template });
  const words = async (month, date) => (await json(`/api/calendar?month=${month}`)).entries.find((entry) => entry.date === date)?.words;

  const before = await json("/api/stats?month=2021-08&today=2021-08-10");
  // Saved with just the Template (what "Start with your template" and /Template produce).
  await put("/api/entries?date=2021-08-09", { content: template });
  await put("/api/entries?date=2021-08-10", { content: template });
  assert.equal(await words("2021-08", "2021-08-09"), 0);
  const stats = await json("/api/stats?month=2021-08&today=2021-08-10");
  assert.deepEqual(stats, before, "Template-only Entries change no active days, Streaks or word totals");
  assert.deepEqual([stats.activeDays, stats.currentStreak, stats.totalWords], [0, 0, 0]);
  assert.deepEqual((await json("/api/entries?date=2026-08-09")).memories, []);
  assert.equal((await json("/api/search?q=gratitude")).results.some((result) => result.date === "2021-08-09"), true);

  // Changing the Template does not change an Entry that already exists.
  await put("/api/settings", { template: "## Mood\n\nHow was today?\n" });
  assert.equal(await words("2021-08", "2021-08-09"), 0);
  assert.equal((await json("/api/entries?date=2021-08-09")).startingTemplate, template);
  // ...and a new Entry is measured against the Template in force when it is saved.
  assert.equal((await json("/api/entries?date=2021-08-11")).startingTemplate, "## Mood\n\nHow was today?\n");

  // Adding the owner's own writing marks the Day and counts only those words.
  const opened = await json("/api/entries?date=2021-08-09");
  await put("/api/entries?date=2021-08-09", { content: `${template}A quiet morning.\n`, baseVersion: opened.version });
  assert.equal(await words("2021-08", "2021-08-09"), 3);
  assert.equal((await json("/api/entries?date=2026-08-09")).memories.map((memory) => memory.date).join(), "2021-08-09");

  // An Entry the index learns about from its file (an explicit reindex) has no recorded
  // Template, so it falls back to the current one.
  write("notes/2021-09-01.md", "## Mood\n\nHow was today?\n");
  assert.equal((await json("/api/maintenance/reindex", { method: "POST" })).entriesAdded >= 1, true);
  assert.equal(await words("2021-09", "2021-09-01"), 0);
});

// Follows the Pocket ID round trip the way a browser would, and answers where it
// landed and the session cookie it was given, if any.
async function signInWithPocketId(returnTo = "/?date=2016-10-22") {
  const start = await fetch(`${base}/api/auth/oidc/login?returnTo=${encodeURIComponent(returnTo)}`, { redirect: "manual" });
  assert.equal(start.status, 303);
  const pending = start.headers.getSetCookie().find((value) => value.startsWith("paralog_oidc="))?.split(";")[0];
  assert.ok(pending, "no sign-in state cookie");
  const authorize = await fetch(start.headers.get("location"), { redirect: "manual" });
  const callback = new URL(authorize.headers.get("location"));
  assert.equal(callback.origin + callback.pathname, `${base}/api/auth/oidc/callback`);
  const done = await fetch(callback, { redirect: "manual", headers: { Cookie: pending } });
  assert.equal(done.status, 303);
  const session = done.headers.getSetCookie().find((value) => value.startsWith("paralog_session=") && !value.startsWith("paralog_session=;"))?.split(";")[0];
  return { location: done.headers.get("location"), session };
}

const calendarStatus = async (session) => (await fetch(`${base}/api/calendar?month=2016-10`, { headers: { Cookie: session } })).status;

function setGrantCheckDue() {
  const database = new Database(path.join(dataDir, "journal.db"));
  try {
    const row = database.prepare("SELECT value FROM settings WHERE key = 'oidcGrant'").get();
    assert.ok(row, "no refresh token stored after signing in");
    const grant = JSON.parse(row.value);
    database.prepare("UPDATE settings SET value = ? WHERE key = 'oidcGrant'").run(JSON.stringify({ ...grant, checkAt: 0 }));
    return grant.refreshToken;
  } finally {
    database.close();
  }
}

test("the owner signs in with Pocket ID and returns to the day they were on", async () => {
  assert.match(await (await fetch(base)).text(), /"oidc":"Pocket ID"/);
  const { location, session } = await signInWithPocketId();
  assert.equal(location, "/?date=2016-10-22");
  assert.ok(session, "no session cookie");
  assert.equal(await calendarStatus(session), 200);
});

test("Pocket ID sign-in refuses anyone but the owner, forged state, and forged ID tokens", async () => {
  provider.state.subject = "someone-else";
  try {
    const { location, session } = await signInWithPocketId();
    assert.equal(location, "/?oidc_error=not_owner");
    assert.equal(session, undefined);
  } finally {
    provider.state.subject = "owner-id";
  }

  provider.state.badSignature = true;
  try {
    const { location, session } = await signInWithPocketId();
    assert.equal(location, "/?oidc_error=failed");
    assert.equal(session, undefined);
  } finally {
    provider.state.badSignature = false;
  }

  const noState = await fetch(`${base}/api/auth/oidc/callback?code=x&state=y`, { redirect: "manual" });
  assert.equal(noState.headers.get("location"), "/?oidc_error=expired");

  const offSite = await signInWithPocketId("//evil.example/");
  assert.equal(offSite.location, "/");
});

// Runs last: revoking access signs out every device, including the shared password session.
test("losing access in Pocket ID signs every device out at the next daily check", async () => {
  const { session } = await signInWithPocketId();
  assert.equal(await calendarStatus(session), 200);

  const before = setGrantCheckDue();
  const refreshes = provider.state.refreshes;
  assert.equal(await calendarStatus(session), 200);
  assert.equal(provider.state.refreshes, refreshes + 1, "the grant was not checked");
  assert.notEqual(setGrantCheckDue(), before, "the rotated refresh token was not kept");

  provider.state.revoked = true;
  assert.equal(await calendarStatus(session), 401);
  assert.equal(await calendarStatus(cookie), 401, "a password session survived");
  provider.state.revoked = false;
});

// Runs after the Pocket ID tests: it deletes journal.db, which holds the sign-in state.
test("losing journal.db and restarting rebuilds the calendar from the Markdown files", async () => {
  await stopServer();
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(path.join(dataDir, `journal.db${suffix}`), { force: true });
  await startServer();
  assert.match(serverOutput, /rebuilt the journal index from \d+ Markdown files because it was empty/);
  const login = await request("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
  cookie = login.headers.get("set-cookie").split(";")[0];
  assert.deepEqual((await json("/api/calendar?month=2016-10")).dates, ["2016-10-22"]);
  assert.deepEqual((await json("/api/calendar?month=2017-02")).dates, []);
  assert.deepEqual((await json("/api/calendar?month=2019-07")).dates, ["2019-07-04"]);
  assert.equal((await json("/api/entries?date=2019-07-04")).content, "Edited in the app.\n");
  assert.equal((await json("/api/entries?date=2020-03-03")).content, "From an old vault.\n");
  assert.deepEqual((await json("/api/search?q=dropbox")).results, []);
});
