// Fills the data directory with a fictional journal for the worktree test
// harness (scripts/harness.mjs). It runs against PARALOG_DATA_DIR, which the
// harness has already emptied, and writes only through the store (`saveEntry`,
// `updateSettings`), so what it creates is indexed exactly like real writing.
//
// Everything is generated from a fixed seed relative to today, so the calendar,
// the Streak, "this day in earlier years" and the Mention pages always have
// something to show. Nothing here is real: names, places and prose are made up.
import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { closeDatabase, db } from "@/lib/db";
import { entryPath, saveEntry, updateSettings } from "@/lib/journal";

const TEMPLATE = "## Highlights\n\n## Gratitude\n\n";
const YEARS = 3;
const CURRENT_STREAK = 12;

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = rng(20260711);
const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
const chance = (probability: number) => random() < probability;

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
function daysAgo(today: Date, days: number) {
  const date = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  date.setDate(date.getDate() - days);
  return date;
}

const PEOPLE = ["Maya", "Theo", "Priya", "Sam", "Nonna"];
const MOODS = ["calm", "tired", "happy", "restless", "grateful", "focused"];
const WEATHER = ["sunny", "rainy", "overcast", "windy", "snow", "foggy"];
const PLACES = ["Home", "Harbor Cafe", "Pine Ridge", "The library", "Office", "Lakeside"];

const OPENERS = [
  "Woke up before the alarm and made coffee slowly.",
  "A slow start, but the afternoon made up for it.",
  "Rain all morning, so the walk turned into a short one.",
  "Spent most of the day on the project that keeps slipping.",
  "Cooked something new for dinner and it mostly worked.",
  "Could not settle into anything until lunch.",
  "A good, ordinary day.",
  "Cleared the inbox for the first time in weeks.",
];
const MIDDLES = [
  "Talked with @{person} about the trip and we settled on dates.",
  "@{person} came by with a box of plums from the market.",
  "Read forty pages of the library book before the light went.",
  "Went for a run along the water, #running felt easier than last week.",
  "Worked through the backlog; the #work list finally has an end in sight.",
  "Pulled weeds and repotted the herbs, a proper #garden afternoon.",
  "Made a big pot of soup, a little #cooking experiment that paid off.",
  "Phoned @{person}; we laughed about the old house for an hour.",
  "Slept badly again. I should stop looking at the screen after ten. #sleep",
  "Started a new #reading list and crossed off the first title.",
];
const CLOSERS = [
  "Early night.",
  "Tomorrow I want to start earlier.",
  "Nothing to fix; that is the point of days like this.",
  "Still thinking about it as I fall asleep.",
  "Lights out by ten.",
];

function properties() {
  if (!chance(0.5)) return "";
  const lines = [`mood: ${pick(MOODS)}`, `weather: ${pick(WEATHER)}`];
  if (chance(0.5)) lines.push(`location: ${pick(PLACES)}`);
  return `---\n${lines.join("\n")}\n---\n\n`;
}

function sentence(template: string) {
  return template.replace("{person}", pick(PEOPLE));
}

function prose(sentences: number) {
  const parts = [pick(OPENERS)];
  for (let i = 0; i < sentences; i += 1) parts.push(sentence(pick(MIDDLES)));
  parts.push(pick(CLOSERS));
  return parts.join(" ");
}

// Most entries start from the Template; a few are written on a blank page.
function body() {
  const length = Math.floor(random() * 4);
  if (chance(0.25)) return `${properties()}${prose(length)}\n`;
  return `${properties()}## Highlights\n\n${prose(length)}\n\n## Gratitude\n\n${sentence(pick(MIDDLES))}\n`;
}

// Opened and saved but never written in: it has an Entry yet is not a Written day.
const templateOnly = () => `${TEMPLATE}`;

const SHOWCASE = `---
mood: focused
weather: sunny
location: Harbor Cafe
---

# Everything Live Preview renders

A paragraph with **bold**, *italic*, ~~strikethrough~~, \`inline code\` and a [link](https://example.com).
Mentions: @Maya and #reading, and a second Mention of #running to mark the calendar.

## Lists

- A bullet
  - A nested bullet
- Another

1. First
2. Second

- [x] A finished task
- [ ] An open task

> A quote that spans
> two lines.

\`\`\`ts
const answer = 42;
\`\`\`

| Place | Visited |
| --- | --- |
| Pine Ridge | yes |
| Lakeside | not yet |

---

The end.
`;

function writeSampleImport(dir: string, today: Date) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "old-journal", "2019"), { recursive: true });
  fs.mkdirSync(path.join(dir, ".hidden"), { recursive: true });
  const file = (relative: string, text: string) => fs.writeFileSync(path.join(dir, relative), text);
  // Importable: a Day long before the seeded range, and two in 2018.
  file("old-journal/2019/2019-03-04.md", "Moved the desk under the window. #work\n");
  file("old-journal/2018-12-31 New Year's Eve.md", "Quiet night in with @Maya.\n");
  file("old-journal/2018-01-01.md", "Resolutions, written in pencil.\n");
  // Skipped, each for a different reason.
  file(`old-journal/${iso(daysAgo(today, 1))}.md`, "This Day already has an Entry, so the Import leaves it alone.\n");
  file("old-journal/notes.md", "No date in the file name.\n");
  file("old-journal/2019-02-30.md", "February 30th is not a day.\n");
  file("old-journal/._2019-03-04.md", "macOS AppleDouble clutter.\n");
  file(".hidden/2017-05-05.md", "Inside a hidden folder.\n");
}

function main() {
  // Saving flushes each Entry, and each commit, to disk so a crash cannot lose
  // writing. This data can be regenerated, and those flushes were most of the
  // seeding time.
  // Only this process is affected; the app still flushes.
  fs.fsyncSync = () => {};
  db().run(sql`PRAGMA synchronous = OFF`);
  const today = new Date();
  updateSettings({ template: TEMPLATE });

  // "This day in earlier years": the same month and day, every year back.
  const memoryDays = new Set(Array.from({ length: YEARS }, (_, i) => {
    const date = new Date(today.getFullYear() - (i + 1), today.getMonth(), today.getDate());
    return iso(date);
  }));

  let written = 0;
  const horizon = YEARS * 365;
  for (let ago = 1; ago <= horizon; ago += 1) {
    const date = iso(daysAgo(today, ago));
    // A current Streak ending yesterday, a gap, then roughly two days in three.
    const recent = ago <= CURRENT_STREAK;
    const gap = ago > CURRENT_STREAK && ago <= CURRENT_STREAK + 3;
    if (gap) continue;
    if (!recent && !memoryDays.has(date) && !chance(0.62)) continue;
    saveEntry(date, !recent && !memoryDays.has(date) && chance(0.06) ? templateOnly() : body());
    written += 1;
  }

  // Today is left blank so the home screen shows the start-writing state.
  // Three days back: every kind of Markdown the editor renders.
  saveEntry(iso(daysAgo(today, 3)), SHOWCASE);

  // Revisions: saving over an earlier save keeps the old text.
  const revised = iso(daysAgo(today, 2));
  saveEntry(revised, `## Highlights\n\nFirst draft, written in a hurry. @Theo\n\n## Gratitude\n\nA warm kitchen.\n`);
  saveEntry(revised, `## Highlights\n\nSecond draft: slower, and better. @Theo asked about the weekend. #family\n\n## Gratitude\n\nA warm kitchen and a quiet street.\n`);

  // Tomorrow: a file placed by hand where that Day's Entry would go. The Day looks
  // empty until something is typed, and then saving asks which text to keep.
  const placed = entryPath(iso(daysAgo(today, -1)));
  fs.mkdirSync(path.dirname(placed), { recursive: true });
  fs.writeFileSync(placed, "Copied in from another app, never imported.\n");

  const sample = process.env.HARNESS_SAMPLE_IMPORT_DIR;
  if (sample) writeSampleImport(sample, today);
  closeDatabase();
  process.stdout.write(`Seeded ${written} Entries.\n`);
}

main();
