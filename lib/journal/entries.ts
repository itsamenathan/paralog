import { and, desc, eq, like, lt, notInArray } from "drizzle-orm";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@/lib/atomic-file";
import { db } from "@/lib/db";
import { entries, revisions } from "@/lib/db/schema";
import { markdownBody } from "@/lib/front-matter";
import { ownWordCount } from "@/lib/own-words";
import { currentEntryPath, indexedEntryPath } from "./paths";
import { settings } from "./settings";
import { indexEntryContent } from "./content-index";

function excerpt(content: string, length: number) {
  return markdownBody(content)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[#>*_`~-]+/gm, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, length);
}

// Identifies what a file holds, so a save can tell whether it was written on top
// of the copy it started from. An entry without a file has the empty version.
export function entryVersion(content: string | null) {
  return content === null ? "" : crypto.createHash("sha256").update(content).digest("base64url");
}

const storedMarkdown = (content: string) => content.endsWith("\n") ? content : `${content}\n`;

export function getEntry(date: string) {
  // Only the index says which file holds a Day's Entry; a dated file that is not
  // in the index is not an Entry until it is imported.
  const currentTemplate = settings().template;
  const filePath = indexedEntryPath(date);
  const exists = filePath !== null;
  const row = exists ? db().select({ startingTemplate: entries.startingTemplate }).from(entries).where(eq(entries.date, date)).get() : undefined;
  const content = exists ? fs.readFileSync(filePath, "utf8") : "";
  const previousYears = db().select({ date: entries.date, path: entries.path, startingTemplate: entries.startingTemplate }).from(entries)
    .where(and(like(entries.date, `____-${date.slice(5)}`), lt(entries.date, date)))
    .orderBy(desc(entries.date)).all();
  const memories = previousYears.flatMap((value) => {
    if (!fs.existsSync(value.path)) return [];
    const memory = fs.readFileSync(value.path, "utf8");
    const words = ownWordCount(memory, value.startingTemplate ?? currentTemplate);
    // An Entry holding only the Template is not a Memory.
    return words > 0 ? [{ date: value.date, excerpt: excerpt(memory, 180), words }] : [];
  });
  const version = entryVersion(exists ? content : null);
  // The Template this Entry is measured against: the one recorded when it was
  // first saved, or the current one for an Entry that has none (including an
  // Entry not saved yet, which will record the current Template).
  const startingTemplate = row?.startingTemplate ?? currentTemplate;
  return { date, content, exists, version, previousYears: memories.map((value) => value.date), memories, template: currentTemplate, startingTemplate };
}

export type SaveEntryResult = { saved: true; date: string; version: string } | { saved: false; conflict: true; date: string };

// A base version names the copy the new content was written on top of. When the
// file has changed since, saving would discard writing nobody here has seen, so
// the save is refused unless it would leave the file unchanged anyway. Saves
// without a base version come from clients that predate the check.
export function saveEntry(date: string, content: string, baseVersion?: string): SaveEntryResult {
  const filePath = currentEntryPath(date);
  const previous = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null;
  const stored = storedMarkdown(content);
  if (baseVersion !== undefined && baseVersion !== entryVersion(previous) && previous !== stored) {
    return { saved: false, conflict: true, date };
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
  const updatedAt = new Date().toISOString();
  // The first save of an Entry records the Template in force at that moment, in
  // the index rather than the Markdown file. Later saves leave it alone, so
  // changing the Template setting never changes how an existing Entry counts.
  const firstSave = previous === null;
  const startingTemplate = firstSave ? { startingTemplate: settings().template } : {};
  db().insert(entries).values({ date, path: filePath, updatedAt, ...startingTemplate }).onConflictDoUpdate({ target: entries.date, set: { path: filePath, updatedAt, ...startingTemplate } }).run();
  indexEntryContent(date, filePath, content);
  return { saved: true, date, version: entryVersion(stored) };
}

export function entriesForMonth(month: string) {
  const currentTemplate = settings().template;
  return db().select({ date: entries.date, path: entries.path, startingTemplate: entries.startingTemplate }).from(entries).where(like(entries.date, `${month}-%`)).orderBy(entries.date).all().flatMap((row) => {
    if (!fs.existsSync(row.path)) return [];
    return [{ date: row.date, words: ownWordCount(fs.readFileSync(row.path, "utf8"), row.startingTemplate ?? currentTemplate) }];
  });
}
