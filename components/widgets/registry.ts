import type { ContextGroupId, ContextWidgetId, NavigationWidgetId, WidgetId } from "@/lib/widget-layout";

export type WidgetDefinition = {
  id: WidgetId;
  label: string;
  zone: "navigation" | "context";
  hideable: boolean;
  configurable: boolean;
};

export const NAVIGATION_WIDGETS: Record<NavigationWidgetId, WidgetDefinition> = {
  calendar: { id: "calendar", label: "Month", zone: "navigation", hideable: false, configurable: false },
  stats: { id: "stats", label: "Writing stats", zone: "navigation", hideable: true, configurable: false },
  search: { id: "search", label: "Search", zone: "navigation", hideable: true, configurable: false },
  tags: { id: "tags", label: "Tags", zone: "navigation", hideable: true, configurable: false },
  people: { id: "people", label: "People", zone: "navigation", hideable: true, configurable: false },
};

export const CONTEXT_WIDGETS: Record<ContextWidgetId, WidgetDefinition> = {
  immich: { id: "immich", label: "Immich", zone: "context", hideable: true, configurable: true },
  onThisDay: { id: "onThisDay", label: "Day photos", zone: "context", hideable: true, configurable: true },
  // The stored id stays "archive" so saved layouts keep working; the user-facing name is Memories.
  archive: { id: "archive", label: "Memories", zone: "context", hideable: true, configurable: false },
  github: { id: "github", label: "GitHub", zone: "context", hideable: true, configurable: false },
  random: { id: "random", label: "Random memory", zone: "context", hideable: true, configurable: false },
};

export const WIDGETS: Record<WidgetId, WidgetDefinition> = { ...NAVIGATION_WIDGETS, ...CONTEXT_WIDGETS };

export const CONTEXT_GROUP_LABELS: Record<ContextGroupId, { title: string; help: string }> = {
  day: { title: "This day", help: "What happened on the selected date. Shown first beside the editor." },
  past: { title: "Looking back", help: "Memories from earlier years and the rest of your journal." },
};
