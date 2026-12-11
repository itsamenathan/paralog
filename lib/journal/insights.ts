import { desc } from "drizzle-orm";
import fs from "node:fs";
import { db } from "@/lib/db";
import { entries } from "@/lib/db/schema";
import { calculateWritingStats, searchJournalDocuments, selectRandomMemory, type JournalDocument } from "./insight-calculations";
import { discoverEntries } from "./discovery";
import { settings } from "./settings";
import type { RandomMemoryScope } from "../journal-insight-types";

function journalDocuments(): JournalDocument[] {
  discoverEntries();
  const currentTemplate = settings().template;
  return db().select({ date: entries.date, path: entries.path, startingTemplate: entries.startingTemplate }).from(entries).orderBy(desc(entries.date)).all().flatMap((row) =>
    fs.existsSync(row.path) ? [{ date: row.date, content: fs.readFileSync(row.path, "utf8"), template: row.startingTemplate ?? currentTemplate }] : [],
  );
}

export function writingStats(month: string, today?: string) {
  return calculateWritingStats(journalDocuments(), month, today);
}

export function searchEntries(query: string, limit = 8) {
  return searchJournalDocuments(journalDocuments(), query, limit);
}

export function randomMemory(date: string, scope: RandomMemoryScope) {
  return selectRandomMemory(journalDocuments(), date, scope);
}
