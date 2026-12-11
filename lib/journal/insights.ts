import { calculateWritingStats, searchJournalDocuments, selectRandomMemory } from "./insight-calculations";
import { journalDocuments } from "./entries";
import type { RandomMemoryScope } from "../journal-insight-types";

export function writingStats(month: string, today?: string) {
  return calculateWritingStats(journalDocuments(), month, today);
}

export function searchEntries(query: string, limit = 8) {
  return searchJournalDocuments(journalDocuments(), query, limit);
}

export function randomMemory(date: string, scope: RandomMemoryScope) {
  return selectRandomMemory(journalDocuments(), date, scope);
}
