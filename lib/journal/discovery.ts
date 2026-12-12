import fs from "node:fs";
import path from "node:path";
import { count, eq, inArray } from "drizzle-orm";
import { dataDir, db } from "@/lib/db";
import { entries } from "@/lib/db/schema";
import { entryFileDate, preferredEntryFile, type EntryFileCandidate } from "@/lib/entry-files";
import { log } from "@/lib/log";

type FoundEntryFile = EntryFileCandidate & { updatedAt: string };

// Walks the data directory for Markdown files that carry a date in their name.
// This is deliberately not part of any read path: a dated file that is not in
// the index is not an Entry until Import, an explicit reindex, or an index
// rebuild brings it in.
//
// An Import passes the folder it reads from as `skip`: files waiting to be
// imported are not part of the journal, even when that folder sits inside the
// data directory (as `/data/import` does in Docker).
export function scanDataDirectory({ skip }: { skip?: string } = {}) {
  const skipped = skip ? path.resolve(skip) : null;
  const found = new Map<string, FoundEntryFile[]>();
  const walk = (directory: string) => {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      // Hidden folders hold tooling rather than writing (.git, .obsidian, .Trash).
      if (item.name.startsWith(".") || item.name === "attachments" || item.name === "journal.db" || item.name.startsWith("journal.db-")) continue;
      const file = path.join(directory, item.name);
      if (item.isDirectory()) {
        if (path.resolve(file) !== skipped) walk(file);
      }
      else if (item.isFile()) {
        const date = entryFileDate(item.name);
        if (!date) continue;
        const stat = fs.statSync(file);
        const candidates = found.get(date) || [];
        candidates.push({ path: file, mtimeMs: stat.mtimeMs, updatedAt: stat.mtime.toISOString() });
        found.set(date, candidates);
      }
    }
  };
  const root = dataDir();
  if (fs.existsSync(root) && path.resolve(root) !== skipped) walk(root);
  return found;
}

// Rewrites the entries index from the Markdown files on disk. A Day that
// already has an Entry whose file still exists keeps that file, so a reindex
// never swaps one copy of a Day's writing for another. A Day whose file is gone
// moves to another dated file if one exists and otherwise leaves the index; its
// revisions are kept by date and return if the Entry does.
export function reindexEntries(options: { skip?: string } = {}) {
  const found = scanDataDirectory(options);
  let added = 0;
  let removed = 0;
  db().transaction((transaction) => {
    const indexed = new Map(transaction.select().from(entries).all().map((row) => [row.date, row]));
    for (const [date, candidates] of found) {
      const current = indexed.get(date);
      if (current && fs.existsSync(current.path)) continue;
      const { path: file, updatedAt } = preferredEntryFile(candidates)!;
      transaction.insert(entries).values({ date, path: file, updatedAt }).onConflictDoUpdate({
        target: entries.date,
        set: { path: file, updatedAt },
      }).run();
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

// Dated Markdown files in the data directory for Days that have no Entry.
export function unindexedDatedFiles(options: { skip?: string } = {}) {
  const indexed = new Set(db().select({ date: entries.date }).from(entries).all().map((row) => row.date));
  let files = 0;
  for (const [date, candidates] of scanDataDirectory(options)) {
    if (!indexed.has(date)) files += candidates.length;
  }
  return files;
}

// Runs once when the server starts. A journal whose index is empty (journal.db
// is new or was lost) is rebuilt from the Markdown files, which stay the source
// of truth. Otherwise nothing is picked up: files that are not in the journal
// are only counted, with a pointer to the Import command.
export function prepareJournalIndex(options: { skip?: string } = {}) {
  const empty = db().select({ total: count() }).from(entries).get()?.total === 0;
  if (empty) {
    const { added } = reindexEntries(options);
    if (added > 0) log.info(`Paralog index: rebuilt the journal index from ${added} Markdown file${added === 1 ? "" : "s"} because it was empty.`, { "paralog.entries_indexed": added });
  }
  const unindexed = unindexedDatedFiles(options);
  if (unindexed > 0) {
    log.info(
      `Paralog journal: ${unindexed} dated Markdown file${unindexed === 1 ? " is" : "s are"} in ${dataDir()} but not in the journal. Run the Import command to bring them in (see the README).`,
      { "paralog.unindexed_files": unindexed },
    );
  }
}

export function hasIndexedEntry(date: string) {
  const row = db().select({ path: entries.path }).from(entries).where(eq(entries.date, date)).get();
  return Boolean(row && fs.existsSync(row.path));
}
