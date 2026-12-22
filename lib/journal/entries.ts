import { and, desc, eq, like, lt, notInArray } from "drizzle-orm";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@/lib/atomic-file";
import { db } from "@/lib/db";
import { entries, revisions } from "@/lib/db/schema";
import { publishEntryChange } from "@/lib/entry-events";
import { entryExcerpt } from "@/lib/entry-excerpt";
import { ownWordCount } from "@/lib/own-words";
import { storedMarkdown } from "@/lib/stored-markdown";
import { currentEntryPath, indexedEntryPath } from "./paths";
import { settings } from "./settings";
import { recordEntry } from "./entry-index";

// An Entry as read from its recorded file, with the Template it is measured
// against: the one recorded at its first save, or the current one for an Entry
// that has none.
export type StoredEntry = { date: string; content: string; template: string };
type IndexedEntry = { date: string; path: string; startingTemplate: string | null };

const indexedColumns = { date: entries.date, path: entries.path, startingTemplate: entries.startingTemplate };

// The one read recipe: for entries rows (date, recorded path, starting Template),
// read each file and settle its Template. Files that are gone are skipped. Only
// the index says where an Entry lives; nothing here scans the data directory.
export function readEntries(rows: IndexedEntry[]): StoredEntry[] {
  const currentTemplate = settings().template;
  return rows.flatMap((row) => fs.existsSync(row.path)
    ? [{ date: row.date, content: fs.readFileSync(row.path, "utf8"), template: row.startingTemplate ?? currentTemplate }]
    : []);
}

// The word count that decides a Written day; see ownWordCount.
export const entryWords = (entry: StoredEntry) => ownWordCount(entry.content, entry.template);

// Every Entry in the journal, newest first, for search, statistics and Random memory.
export function journalDocuments(): StoredEntry[] {
  return readEntries(db().select(indexedColumns).from(entries).orderBy(desc(entries.date)).all());
}

// The Template a Day's Entry is measured against (see StoredEntry). A Day with
// no Entry yet will record the current Template when it is first saved.
export function startingTemplateFor(date: string) {
  return db().select({ startingTemplate: entries.startingTemplate }).from(entries).where(eq(entries.date, date)).get()?.startingTemplate ?? settings().template;
}

// Whether a Day is a Written day: its Entry has prose of its own beyond the
// Entry properties and the Template it started from. Reads only that Day's Entry.
export function isWrittenDay(date: string) {
  const [entry] = readEntries(db().select(indexedColumns).from(entries).where(eq(entries.date, date)).all());
  return entry !== undefined && entryWords(entry) > 0;
}

// Identifies what a file holds, so a save can tell whether it was written on top
// of the copy it started from. An entry without a file has the empty version.
export function entryVersion(content: string | null) {
  return content === null ? "" : crypto.createHash("sha256").update(content).digest("base64url");
}

export function getEntry(date: string) {
  // Only the index says which file holds a Day's Entry; a dated file that is not
  // in the index is not an Entry until it is imported.
  const filePath = indexedEntryPath(date);
  const exists = filePath !== null;
  const content = exists ? fs.readFileSync(filePath, "utf8") : "";
  const memories = readEntries(db().select(indexedColumns).from(entries)
    .where(and(like(entries.date, `____-${date.slice(5)}`), lt(entries.date, date)))
    .orderBy(desc(entries.date)).all()).flatMap((entry) => {
    const words = entryWords(entry);
    // An Entry holding only the Template is not a Memory.
    return words > 0 ? [{ date: entry.date, excerpt: entryExcerpt(entry.content), words }] : [];
  });
  const version = entryVersion(exists ? content : null);
  return { date, content, exists, version, previousYears: memories.map((value) => value.date), memories, template: settings().template, startingTemplate: startingTemplateFor(date) };
}

export type SaveEntryResult = { saved: true; date: string; version: string }
  // `current` is what the file holds, for the writer to choose between.
  | { saved: false; conflict: true; date: string; current: { content: string; version: string } };

// The one way an Entry is saved, for the editor, Import or anything else. A base
// version names the copy the new content was written on top of. When the
// file has changed since, saving would discard writing nobody here has seen, so
// the save is refused unless it would leave the file unchanged anyway. Saves
// without a base version come from clients that predate the check. A save that
// goes through publishes the change event, so every open copy of the Entry hears of it.
//
// A Day without an Entry can still have a file at its Save format location, put
// there by hand. It is not an Entry, so nothing shows it, but it is not this
// save's to overwrite either: the save is refused with the file's text, and only
// one made on that version replaces it, keeping the old text as a Revision.
export function saveEntry(date: string, content: string, baseVersion?: string): SaveEntryResult {
  const isNew = indexedEntryPath(date) === null;
  const filePath = currentEntryPath(date);
  const previous = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null;
  const stored = storedMarkdown(content);
  if (baseVersion !== undefined && baseVersion !== entryVersion(previous) && previous !== stored) {
    return { saved: false, conflict: true, date, current: { content: previous ?? "", version: entryVersion(previous) } };
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (previous !== null) {
    if (previous !== stored) {
      const latest = db().select({ content: revisions.content }).from(revisions).where(eq(revisions.date, date)).orderBy(desc(revisions.id)).limit(1).get();
      if (latest?.content !== previous) db().insert(revisions).values({ date, content: previous, createdAt: new Date().toISOString() }).run();
      const retained = db().select({ id: revisions.id }).from(revisions).where(eq(revisions.date, date)).orderBy(desc(revisions.id)).limit(50);
      db().delete(revisions).where(and(eq(revisions.date, date), notInArray(revisions.id, retained))).run();
    }
  }
  writeFileAtomic(filePath, stored);
  // The first save of an Entry records the Template in force at that moment, in
  // the index rather than the Markdown file. Later saves leave it alone, so
  // changing the Template setting never changes how an existing Entry counts.
  recordEntry({ date, path: filePath, content, startingTemplate: isNew ? settings().template : undefined });
  publishEntryChange(date);
  return { saved: true, date, version: entryVersion(stored) };
}

export function entriesForMonth(month: string) {
  return readEntries(db().select(indexedColumns).from(entries).where(like(entries.date, `${month}-%`)).orderBy(entries.date).all())
    .map((entry) => ({ date: entry.date, words: entryWords(entry) }));
}
