import type { DayActivity, DayPhoto } from "@/lib/day-activity-types";
import type { ReferenceSummary } from "@/components/widgets/types";

export type CalendarEntry = { date: string; words: number };
export type RevisionDiffLine = { type: "added" | "removed" | "context" | "skip"; text: string; count?: number };
export type RevisionSummary = {
  id: number;
  createdAt: string;
  words: number;
  diff: { additions: number; deletions: number; lines: RevisionDiffLine[] };
};
export type JournalReferences = { tags: ReferenceSummary[]; people: ReferenceSummary[] };
export type DayContext = { activities: DayActivity[]; photos: DayPhoto[]; photoTotal: number };
