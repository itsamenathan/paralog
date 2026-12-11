import type { DayActivity, DayPhoto } from "@/lib/day-activity-types";
import type { WidgetLayout } from "@/lib/widget-layout";
import type { WidgetSettings } from "@/lib/widget-settings";
import type { PropertyIcons } from "@/lib/property-icons";
import type { ReferenceSummary } from "@/components/widgets/types";

export type NotificationRule = "always" | "empty";
export type EntryCursorPlacement = "after-properties" | "end";

export type NotificationSchedule = {
  id: string;
  enabled: boolean;
  time: string;
  weekdays: number[];
  rule: NotificationRule;
  title: string;
  body: string;
};

export type JournalSettings = {
  saveFormat: string;
  template: string;
  widgetLayout: WidgetLayout;
  widgetSettings: WidgetSettings;
  propertyIcons: PropertyIcons;
  showTagCloud: boolean;
  vimMode: boolean;
  entryCursorPlacement: EntryCursorPlacement;
  autoSave: boolean;
  autoLocation: boolean;
  providerOrder: WidgetLayout["context"];
  notificationTimezone: string;
  notificationSchedules: NotificationSchedule[];
};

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
