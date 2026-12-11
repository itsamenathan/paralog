import { entryFileDate } from "./entry-files.ts";

export type ImportSkipReason =
  | "hidden"
  | "no-date"
  | "invalid-date"
  | "day-has-entry"
  | "same-day-in-import"
  | "save-format-file-exists"
  | "attachments-folder";

export const importSkipDescriptions: Record<ImportSkipReason, string> = {
  hidden: "hidden file or folder",
  "no-date": "no YYYY-MM-DD date in the file name",
  "invalid-date": "the date in the file name is not a real calendar date",
  "day-has-entry": "that Day already has an Entry",
  "same-day-in-import": "an earlier file in this Import already claimed that Day",
  "save-format-file-exists": "a different file already sits at the Save format location for that Day",
  "attachments-folder": "Paralog's own attachments folder",
};

export type ImportFile = { relativePath: string };
export type ImportPlanItem = { relativePath: string; date: string };
export type ImportSkip = { relativePath: string; reason: ImportSkipReason; date?: string };

export function isRealDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day));
  return value.getUTCFullYear() === year && value.getUTCMonth() === month - 1 && value.getUTCDate() === day;
}

// Decides what an Import does with each file found under the source folder:
// the first file (in path order, so every run agrees) for each Day becomes that
// Day's Entry; everything else is skipped with the reason. Files for a Day that
// already has an Entry are never imported, so existing writing is never changed.
export function planImport(files: string[], dayHasEntry: (date: string) => boolean) {
  const imports: ImportPlanItem[] = [];
  const skipped: ImportSkip[] = [];
  const claimed = new Set<string>();
  for (const relativePath of [...files].sort()) {
    const name = relativePath.slice(relativePath.lastIndexOf("/") + 1);
    const date = entryFileDate(name);
    if (!date) {
      skipped.push({ relativePath, reason: name.startsWith(".") ? "hidden" : "no-date" });
      continue;
    }
    if (!isRealDate(date)) {
      skipped.push({ relativePath, reason: "invalid-date", date });
      continue;
    }
    if (dayHasEntry(date)) {
      skipped.push({ relativePath, reason: "day-has-entry", date });
      continue;
    }
    if (claimed.has(date)) {
      skipped.push({ relativePath, reason: "same-day-in-import", date });
      continue;
    }
    claimed.add(date);
    imports.push({ relativePath, date });
  }
  return { imports, skipped };
}
