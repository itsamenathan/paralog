import type { ReactNode } from "react";
import type { DayActivity, DayPhoto, PastDayPhotos } from "@/lib/day-activity-types";
import type { RandomMemoryScope, RandomMemory } from "@/lib/journal-insight-types";
import { PROVIDER_WIDGET_IDS, type ContextWidgetId, type NavigationWidgetId, type ProviderWidgetId } from "@/lib/widget-layout";
import { photoWidgetSettings, type WidgetSettings } from "@/lib/widget-settings";
import { ActivityWidget } from "@/components/widgets/activity-widget";
import { DayPhotosWidget } from "@/components/widgets/day-photos-widget";
import { MemoriesWidget } from "@/components/widgets/memories-widget";
import { OnThisDayWidget } from "@/components/widgets/on-this-day-widget";
import { RandomMemoryWidget } from "@/components/widgets/random-memory-widget";
import { ReferencesWidget } from "@/components/widgets/references-widget";
import { SearchWidget } from "@/components/widgets/search-widget";
import type { Memory, ReferenceSummary, WidgetPlacement } from "@/components/widgets/types";
import { WordCalendarWidget } from "@/components/widgets/word-calendar-widget";
import { WritingStatsWidget } from "@/components/widgets/writing-stats-widget";

// What the screen hands each Widget to render. One renderer per stored Widget id:
// the tables below are typed on the id lists, so a new id without a renderer
// fails the type check, and the Widget layout test fails it at runtime too.
export type NavigationRenderContext = {
  month: string;
  today: string;
  changes: number;
  selected: string;
  dayWords: Record<string, number>;
  tags: ReferenceSummary[];
  people: ReferenceSummary[];
  onMonthChange: (month: string) => void;
  onSelect: (date: string) => void;
};

export type ContextRenderContext = {
  selected: string;
  placement: WidgetPlacement;
  widgetSettings: WidgetSettings | undefined;
  activities: DayActivity[];
  onThisDay: { years: PastDayPhotos[]; total: number };
  memories: Memory[];
  showAllMemories: boolean;
  onToggleMemories: () => void;
  randomMemory: {
    memory: RandomMemory | null;
    scope: RandomMemoryScope;
    loading: boolean;
    setScope: (scope: RandomMemoryScope) => void;
    refresh: () => void;
  };
  onChoose: (date: string) => void;
  onOpenPhoto: (source: "day" | "onThisDay", photo: DayPhoto) => void;
};

// A Widget backed by a Provider shows that Provider's Activity, whatever kind of Activity it is.
function providerWidget(id: ProviderWidgetId, context: ContextRenderContext): ReactNode {
  const activity = context.activities.find((item) => item.provider === id);
  if (!activity) return null;
  if (activity.kind === "photos") return <DayPhotosWidget
    key={id}
    activity={activity}
    selected={context.selected}
    placement={context.placement}
    settings={photoWidgetSettings(context.widgetSettings, id)}
    onOpen={(photo) => context.onOpenPhoto("day", photo)}
  />;
  return <ActivityWidget key={id} activity={activity} placement={context.placement} />;
}

const PROVIDER_RENDERERS = Object.fromEntries(PROVIDER_WIDGET_IDS.map((id) =>
  [id, (context: ContextRenderContext) => providerWidget(id, context)])) as Record<ProviderWidgetId, (context: ContextRenderContext) => ReactNode>;

export const NAVIGATION_RENDERERS: Record<NavigationWidgetId, (context: NavigationRenderContext) => ReactNode> = {
  calendar: (c) => <WordCalendarWidget key="calendar" month={c.month} selected={c.selected} dayWords={c.dayWords} onMonthChange={c.onMonthChange} onSelect={c.onSelect} />,
  stats: (c) => <WritingStatsWidget key="stats" month={c.month} today={c.today} changes={c.changes} />,
  search: (c) => <SearchWidget key="search" onSelect={c.onSelect} />,
  tags: (c) => <ReferencesWidget key="tags" references={c.tags} kind="tag" />,
  people: (c) => <ReferencesWidget key="people" references={c.people} kind="person" />,
};

export const CONTEXT_RENDERERS: Record<ContextWidgetId, (context: ContextRenderContext) => ReactNode> = {
  ...PROVIDER_RENDERERS,
  onThisDay: (c) => <OnThisDayWidget
    key="onThisDay"
    years={c.onThisDay.years}
    total={c.onThisDay.total}
    selected={c.selected}
    placement={c.placement}
    settings={photoWidgetSettings(c.widgetSettings, "onThisDay")}
    onOpen={(photo) => c.onOpenPhoto("onThisDay", photo)}
  />,
  // The stored id stays "archive" so saved layouts keep working; the user-facing name is Memories.
  archive: (c) => <MemoriesWidget key="archive" memories={c.memories} selected={c.selected} expanded={c.showAllMemories} placement={c.placement} onToggle={c.onToggleMemories} onChoose={c.onChoose} />,
  random: (c) => <RandomMemoryWidget key="random" memory={c.randomMemory.memory} selected={c.selected} scope={c.randomMemory.scope} loading={c.randomMemory.loading} placement={c.placement} onScopeChange={c.randomMemory.setScope} onRefresh={c.randomMemory.refresh} onChoose={c.onChoose} />,
};
