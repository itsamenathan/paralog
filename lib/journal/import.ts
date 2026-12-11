import fs from "node:fs";
import path from "node:path";
import { dataDir, dbPath, db } from "@/lib/db";
import { entries } from "@/lib/db/schema";
import { planImport, type ImportSkip } from "@/lib/entry-import";
import { indexEntryContent } from "./content-index";
import { hasIndexedEntry, prepareJournalIndex, scanDataDirectory } from "./discovery";
import { saveEntry } from "./entries";
import { resolveEntryPath } from "./path-format";
import { DEFAULT_SAVE_FORMAT, settings } from "./settings";

export type ImportedEntry = { relativePath: string; date: string; target: string; inPlace: boolean };
export type ImportReport = {
  dryRun: boolean;
  source: string;
  saveFormat: string;
  imported: ImportedEntry[];
  skipped: ImportSkip[];
  ignoredFiles: number;
};

type SourceFiles = { files: string[]; skipped: ImportSkip[]; ignoredFiles: number };

// Reads the source folder without following symbolic links. Hidden folders are
// reported once rather than file by file; files that are not Markdown are only
// counted, since an Import brings in Entries and nothing else.
function sourceFiles(source: string): SourceFiles {
  const files: string[] = [];
  const skipped: ImportSkip[] = [];
  let ignoredFiles = 0;
  const attachmentsFolder = path.join(path.resolve(dataDir()), "attachments");
  const walk = (directory: string, prefix: string) => {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const relativePath = `${prefix}${item.name}`;
      const file = path.join(directory, item.name);
      if (item.isDirectory()) {
        if (item.name.startsWith(".")) skipped.push({ relativePath: `${relativePath}/`, reason: "hidden" });
        else if (path.resolve(file) === attachmentsFolder) skipped.push({ relativePath: `${relativePath}/`, reason: "attachments-folder" });
        else walk(file, `${relativePath}/`);
      } else if (item.isFile() && item.name.endsWith(".md")) files.push(relativePath);
      else if (item.isFile() && !item.name.startsWith(".")) ignoredFiles += 1;
    }
  };
  walk(source, "");
  return { files, skipped, ignoredFiles };
}

function sameFile(a: string, b: string) {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    return false;
  }
}

// Brings dated Markdown files from a folder into the journal. Each file is
// copied to the Save format location for its Day and indexed like any saved
// Entry; the originals are never modified or deleted. A Day that already has an
// Entry is never touched. A dry run reports the same plan without writing.
export function importEntries(source: string, { dryRun = false }: { dryRun?: boolean } = {}): ImportReport {
  const resolved = path.resolve(source);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) throw new Error(`The Import source ${resolved} is not a folder.`);

  // A dry run must not create or change anything, so with no journal.db yet it
  // reads the Days that already have Entries from the files on disk.
  const readOnly = dryRun && !fs.existsSync(dbPath());
  if (!dryRun) prepareJournalIndex({ skip: resolved });
  const scanned = readOnly ? scanDataDirectory({ skip: resolved }) : null;
  const dayHasEntry = (date: string) => scanned ? scanned.has(date) : hasIndexedEntry(date);
  const saveFormat = readOnly ? DEFAULT_SAVE_FORMAT : settings().saveFormat;

  const found = sourceFiles(resolved);
  const plan = planImport(found.files, dayHasEntry);
  const skipped = [...found.skipped, ...plan.skipped];
  const imported: ImportedEntry[] = [];
  for (const item of plan.imports) {
    const from = path.join(resolved, item.relativePath);
    const target = resolveEntryPath(dataDir(), item.date, saveFormat);
    const record = { relativePath: item.relativePath, date: item.date, target: path.relative(dataDir(), target), inPlace: false };
    if (fs.existsSync(target)) {
      // The file is already where this Day's Entry belongs, so it only needs indexing.
      if (!sameFile(from, target)) {
        skipped.push({ relativePath: item.relativePath, reason: "save-format-file-exists", date: item.date });
        continue;
      }
      if (!dryRun) {
        db().insert(entries).values({ date: item.date, path: target, updatedAt: fs.statSync(target).mtime.toISOString() }).onConflictDoNothing().run();
        indexEntryContent(item.date, target, fs.readFileSync(target, "utf8"));
      }
      imported.push({ ...record, inPlace: true });
      continue;
    }
    if (!dryRun) saveEntry(item.date, fs.readFileSync(from, "utf8"));
    imported.push(record);
  }
  skipped.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return { dryRun, source: resolved, saveFormat, imported, skipped, ignoredFiles: found.ignoredFiles };
}
