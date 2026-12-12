import { DATE_PATTERN } from "../iso-date.ts";
import { indexedJournalReferences } from "../entry-journal-references.ts";
import { mentionableText } from "../entry-text.ts";
import { markdownBody } from "../front-matter.ts";
import { memoryExcerpt, plainText } from "../memory-excerpt.ts";
import { ownWordCount } from "../own-words.ts";
import type { JournalSearchResult, RandomMemory, RandomMemoryScope, SearchMatchKind, WritingStats } from "../journal-insight-types";

// `template` is the Template the Entry started from; see ownWordCount.
export type JournalDocument = { date: string; content: string; template?: string };

const documentWords = (document: JournalDocument) => ownWordCount(document.content, document.template);

function previousMonth(month: string) {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, value - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function longestDateStreak(dates: string[]) {
  const days = [...new Set(dates)].map((date) => Date.parse(`${date}T00:00:00Z`)).sort((a, b) => a - b);
  let longest = 0;
  let current = 0;
  let previous = Number.NaN;
  for (const day of days) {
    current = day - previous === 86_400_000 ? current + 1 : 1;
    longest = Math.max(longest, current);
    previous = day;
  }
  return longest;
}

function previousDate(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

function currentDateStreak(dates: string[], today: string) {
  const active = new Set(dates);
  let date = active.has(today) ? today : previousDate(today);
  let streak = 0;
  while (active.has(date)) {
    streak += 1;
    date = previousDate(date);
  }
  return streak;
}

export function calculateWritingStats(documents: JournalDocument[], month: string, today = new Date().toISOString().slice(0, 10)): WritingStats {
  const active = documents.map((document) => ({ ...document, words: documentWords(document) })).filter((document) => document.words > 0);
  const current = active.filter((document) => document.date.startsWith(`${month}-`));
  const previous = active.filter((document) => document.date.startsWith(`${previousMonth(month)}-`));
  const totalWords = current.reduce((total, document) => total + document.words, 0);
  const previousMonthWords = previous.reduce((total, document) => total + document.words, 0);
  const wordChange = totalWords - previousMonthWords;
  return {
    month,
    totalWords,
    activeDays: current.length,
    currentStreak: currentDateStreak(active.map((document) => document.date), today),
    longestStreak: longestDateStreak(active.map((document) => document.date)),
    previousMonthWords,
    wordChange,
    percentChange: previousMonthWords ? Math.round((wordChange / previousMonthWords) * 100) : null,
  };
}

function season(month: number) {
  if (month === 12 || month <= 2) return "winter";
  if (month <= 5) return "spring";
  if (month <= 8) return "summer";
  return "autumn";
}

export function selectRandomMemory(
  documents: JournalDocument[],
  selected: string,
  scope: RandomMemoryScope,
  random: () => number = Math.random,
): RandomMemory | null {
  const selectedMonth = Number(selected.slice(5, 7));
  const candidates = documents.flatMap((document) => {
    if (!DATE_PATTERN.test(document.date) || document.date === selected) return [];
    const documentMonth = Number(document.date.slice(5, 7));
    if (scope === "month" && documentMonth !== selectedMonth) return [];
    if (scope === "season" && season(documentMonth) !== season(selectedMonth)) return [];
    const words = documentWords(document);
    return words > 0 ? [{ date: document.date, excerpt: memoryExcerpt(document.content), words }] : [];
  });
  if (candidates.length === 0) return null;
  const index = Math.min(candidates.length - 1, Math.max(0, Math.floor(random() * candidates.length)));
  return candidates[index];
}

function matchingExcerpt(text: string, query: string) {
  if (!text) return "Empty entry";
  const index = text.toLocaleLowerCase().indexOf(query);
  const start = index < 0 ? 0 : Math.max(0, index - 48);
  const end = Math.min(text.length, start + 150);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

export function searchJournalDocuments(documents: JournalDocument[], rawQuery: string, limit = 8): JournalSearchResult[] {
  const query = rawQuery.trim().normalize("NFC").toLocaleLowerCase();
  if (!query) return [];
  const referenceQuery = query.replace(/^[#@]/, "");
  const mentionQuery = /^[#@]/.test(query);
  const candidates = documents.flatMap((document) => {
    const text = plainText(document.content);
    // A Mention query reads the same text the Tag/Person index reads, so the two agree.
    const normalizedBody = (mentionQuery ? mentionableText(document.content) : markdownBody(document.content)).normalize("NFC").toLocaleLowerCase();
    const matches: SearchMatchKind[] = [];
    let score = 0;
    if (document.date.includes(query)) { matches.push("date"); score += document.date === query ? 100 : 45; }
    const references = indexedJournalReferences(document.content);
    const kind = query.startsWith("#") ? "tag" : "person";
    const names = references.filter((mention) => mention.kind === kind);
    if (mentionQuery) {
      // Text alone (such as an email address) cannot qualify as a Mention.
      if (!names.some((mention) => mention.normalizedName.startsWith(referenceQuery))) return [];
      matches.push(kind);
      score += 70;
    } else {
      for (const kind of ["tag", "person"] as const) {
        if (references.some((mention) => mention.kind === kind && mention.normalizedName.includes(query))) {
          matches.push(kind);
          score += 35;
        }
      }
    }
    if (normalizedBody.includes(query) || (!mentionQuery && text.toLocaleLowerCase().includes(query))) { matches.push("text"); score += 20; }
    if (matches.length === 0) return [];
    return [{
      result: { date: document.date, excerpt: matchingExcerpt(text, referenceQuery || query), words: documentWords(document), matches: [...new Set(matches)] },
      score,
      exact: mentionQuery && names.some((mention) => mention.normalizedName === referenceQuery),
    }];
  });
  // Decide across the whole Journal before ranking or limiting results.
  const exact = candidates.filter((candidate) => candidate.exact);
  return (exact.length ? exact : candidates).sort((left, right) => right.score - left.score || right.result.date.localeCompare(left.result.date)).slice(0, limit).map(({ result }) => result);
}
