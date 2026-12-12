import { journalReferences, mentionableText, type JournalReference } from "./entry-text.ts";

export type IndexedJournalReference = {
  kind: JournalReference["kind"];
  normalizedName: string;
  displayName: string;
  occurrences: number;
};

export function indexedJournalReferences(content: string): IndexedJournalReference[] {
  const searchable = mentionableText(content);
  const found = new Map<string, IndexedJournalReference>();
  for (const reference of journalReferences(searchable)) {
    const normalizedName = reference.label.normalize("NFC").toLocaleLowerCase();
    const key = `${reference.kind}:${normalizedName}`;
    const existing = found.get(key);
    if (existing) existing.occurrences += 1;
    else found.set(key, { kind: reference.kind, normalizedName, displayName: reference.label, occurrences: 1 });
  }
  return [...found.values()];
}
