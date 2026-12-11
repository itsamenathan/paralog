import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { dataDir, db } from "@/lib/db";
import { entries } from "@/lib/db/schema";
import { settings } from "./settings";
import { resolveEntryPath } from "./path-format";

export function entryPath(date: string) {
  return resolveEntryPath(dataDir(), date, settings().saveFormat);
}

export function indexedEntryPath(date: string) {
  const indexed = db().select({ path: entries.path }).from(entries).where(eq(entries.date, date)).get()?.path;
  if (!indexed || !fs.existsSync(indexed)) return null;
  const root = path.resolve(dataDir());
  return path.resolve(indexed).startsWith(`${root}${path.sep}`) ? indexed : null;
}

// The file that holds a date's Entry today. Only a Day without an Entry yet is
// placed with the configured Save format, so editing a Day keeps writing to the
// file it was read from, including an Entry saved under an earlier Save format.
export function currentEntryPath(date: string) {
  return indexedEntryPath(date) || entryPath(date);
}
