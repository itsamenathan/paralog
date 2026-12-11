import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { entries, journalReferencesTable } from "@/lib/db/schema";
import { memoryExcerpt } from "@/lib/memory-excerpt";
import type { JournalReference } from "@/lib/entry-text";
import { syncEntryContentIndex } from "./content-index";
import { entryWords, readEntries } from "./entries";

// Tag and person pages show more of each Entry than a Memory does.
const REFERENCE_EXCERPT_LENGTH = 220;

export function references() {
  syncEntryContentIndex();
  const rows = db().select().from(journalReferencesTable).orderBy(desc(journalReferencesTable.entryDate)).all();
  const clouds = {
    tag: new Map<string, { name: string; dates: string[] }>(),
    person: new Map<string, { name: string; dates: string[] }>(),
  };
  for (const row of rows) {
    const kind = row.kind as JournalReference["kind"];
    const reference = clouds[kind].get(row.normalizedName) ?? { name: row.displayName, dates: [] };
    reference.dates.push(row.entryDate);
    clouds[kind].set(row.normalizedName, reference);
  }
  const summarize = (cloud: Map<string, { name: string; dates: string[] }>) => [...cloud.values()]
    .map((reference) => ({ ...reference, count: reference.dates.length }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { tags: summarize(clouds.tag), people: summarize(clouds.person) };
}

export function tags() { return references().tags; }
export function people() { return references().people; }

function entriesWithReference(value: string, kind: JournalReference["kind"]) {
  const key = value.normalize("NFC").toLocaleLowerCase();
  if (!/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(key)) return [];
  syncEntryContentIndex();
  const rows = db().select({ date: entries.date, path: entries.path, startingTemplate: entries.startingTemplate })
    .from(journalReferencesTable)
    .innerJoin(entries, eq(journalReferencesTable.entryDate, entries.date))
    .where(and(eq(journalReferencesTable.kind, kind), eq(journalReferencesTable.normalizedName, key)))
    .orderBy(desc(entries.date)).all();
  return readEntries(rows).map((entry) => ({ date: entry.date, excerpt: memoryExcerpt(entry.content, REFERENCE_EXCERPT_LENGTH), words: entryWords(entry) }));
}

export function entriesTagged(tag: string) { return entriesWithReference(tag, "tag"); }
export function entriesMentioning(person: string) { return entriesWithReference(person, "person"); }
