import fs from "node:fs";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { entries } from "@/lib/db/schema";
import { indexEntryContent, syncEntryContentIndex } from "./content-index";

// The only place that writes which Days have an Entry and which file holds each
// one, and the only way to read what is indexed from their text. A row and the
// index of its text are written together, so neither is forgotten.

// Records that `path` holds the Day's Entry. `startingTemplate` is given at an
// Entry's first save only; without it the recorded one is left alone.
export function recordEntry({ date, path, content, updatedAt = new Date().toISOString(), startingTemplate }: {
  date: string;
  path: string;
  content: string;
  updatedAt?: string;
  startingTemplate?: string;
}) {
  const values = { path, updatedAt, ...(startingTemplate === undefined ? {} : { startingTemplate }) };
  db().insert(entries).values({ date, ...values }).onConflictDoUpdate({ target: entries.date, set: values }).run();
  indexEntryContent(date, path, content);
}

// Makes the rows match the files found by a scan of the data directory. A Day
// whose file still exists keeps it, whatever else carries its date.
export function reconcileEntries(found: ReadonlyMap<string, { path: string; updatedAt: string }>) {
  let added = 0;
  let removed = 0;
  db().transaction((transaction) => {
    const indexed = new Map(transaction.select().from(entries).all().map((row) => [row.date, row]));
    for (const [date, file] of found) {
      const current = indexed.get(date);
      if (current && fs.existsSync(current.path)) continue;
      transaction.insert(entries).values({ date, ...file }).onConflictDoUpdate({ target: entries.date, set: file }).run();
      if (!current) added += 1;
    }
    const stale = [...indexed.values()].filter((row) => !found.has(row.date) && !fs.existsSync(row.path)).map((row) => row.date);
    for (let index = 0; index < stale.length; index += 500) {
      transaction.delete(entries).where(inArray(entries.date, stale.slice(index, index + 500))).run();
    }
    removed = stale.length;
  });
  return { added, removed };
}

// The database, once the Mentions, Entry properties and attachment links in it
// agree with the Entries' files, which can be edited outside Paralog. Read those
// tables through this and never through `db()`.
export function indexedContent() {
  syncEntryContentIndex();
  return db();
}

export { syncEntryContentIndex as rebuildEntryContent };
