export const NAVIGATION_WIDGET_IDS = ["calendar", "stats", "search", "tags", "people"] as const;
export const CONTEXT_WIDGET_IDS = ["immich", "onThisDay", "archive", "github", "random"] as const;
export const WIDGET_IDS = [...NAVIGATION_WIDGET_IDS, ...CONTEXT_WIDGET_IDS] as const;
const LEGACY_PROVIDER_IDS: readonly ContextWidgetId[] = ["immich", "archive", "github"];

export type NavigationWidgetId = typeof NAVIGATION_WIDGET_IDS[number];
export type ContextWidgetId = typeof CONTEXT_WIDGET_IDS[number];
export type WidgetId = typeof WIDGET_IDS[number];

// Widgets that show a Provider's Activity for the Day. The Widget has the id of
// its Provider, so listing it here is what fetches, groups and renders it.
export const PROVIDER_WIDGET_IDS = ["immich", "github"] as const satisfies readonly ContextWidgetId[];
export type ProviderWidgetId = typeof PROVIDER_WIDGET_IDS[number];

export type WidgetLayout = {
  navigation: NavigationWidgetId[];
  context: ContextWidgetId[];
  hidden: WidgetId[];
};

export const DEFAULT_WIDGET_LAYOUT: WidgetLayout = {
  navigation: [...NAVIGATION_WIDGET_IDS],
  context: [...CONTEXT_WIDGET_IDS],
  hidden: [],
};

function orderedIds<T extends WidgetId>(value: unknown, allowed: readonly T[]) {
  const allowedSet = new Set<WidgetId>(allowed);
  const found: T[] = [];
  if (Array.isArray(value)) {
    for (const id of value) {
      if (typeof id === "string" && allowedSet.has(id as WidgetId) && !found.includes(id as T)) found.push(id as T);
    }
  }
  for (const id of allowed) if (!found.includes(id)) found.push(id);
  return found;
}

function hiddenIds(value: unknown) {
  if (!Array.isArray(value)) return [];
  const allowed = new Set<WidgetId>(WIDGET_IDS.filter((id) => id !== "calendar"));
  return value.reduce<WidgetId[]>((found, id) => {
    if (typeof id === "string" && allowed.has(id as WidgetId) && !found.includes(id as WidgetId)) found.push(id as WidgetId);
    return found;
  }, []);
}

export function normalizeWidgetLayout(
  value: unknown,
  legacy: { providerOrder?: unknown; showTagCloud?: unknown } = {},
): WidgetLayout {
  const candidate = value && typeof value === "object" ? value as Partial<Record<keyof WidgetLayout, unknown>> : null;
  if (!candidate) {
    const hidden: WidgetId[] = legacy.showTagCloud === false ? ["tags", "people"] : [];
    return {
      navigation: [...NAVIGATION_WIDGET_IDS],
      context: orderedIds(legacy.providerOrder, CONTEXT_WIDGET_IDS),
      hidden,
    };
  }
  return {
    navigation: ["calendar", ...orderedIds(candidate.navigation, NAVIGATION_WIDGET_IDS).filter((id) => id !== "calendar")],
    context: orderedIds(candidate.context, CONTEXT_WIDGET_IDS),
    hidden: hiddenIds(candidate.hidden),
  };
}

export function applyLegacyWidgetSettings(
  layout: WidgetLayout,
  values: { providerOrder?: unknown; showTagCloud?: unknown },
) {
  const hidden = new Set(layout.hidden);
  if (typeof values.showTagCloud === "boolean") {
    for (const id of ["tags", "people"] as const) {
      if (values.showTagCloud) hidden.delete(id);
      else hidden.add(id);
    }
  }
  const legacyOrder = values.providerOrder === undefined ? null : orderedIds(values.providerOrder, LEGACY_PROVIDER_IDS);
  let legacyIndex = 0;
  const context = legacyOrder ? layout.context.map((id) =>
    LEGACY_PROVIDER_IDS.includes(id) ? legacyOrder[legacyIndex++] : id,
  ) : layout.context;
  return normalizeWidgetLayout({
    ...layout,
    context,
    hidden: [...hidden],
  });
}

export function resolveWidgetLayoutUpdate(
  current: WidgetLayout,
  values: { widgetLayout?: unknown; providerOrder?: unknown; showTagCloud?: unknown },
) {
  const supplied = values.widgetLayout ? normalizeWidgetLayout(values.widgetLayout) : null;
  const canonicalChanged = supplied && JSON.stringify(supplied) !== JSON.stringify(current);
  return canonicalChanged ? supplied : applyLegacyWidgetSettings(current, values);
}

export function legacyWidgetSettings(layout: WidgetLayout) {
  return {
    providerOrder: layout.context.filter((id) => LEGACY_PROVIDER_IDS.includes(id)),
    showTagCloud: !layout.hidden.includes("tags") || !layout.hidden.includes("people"),
  };
}

// Daily context widgets sit in two fixed groups: what happened on the selected
// day, and what came before it. The stored `context` order stays one list, so
// each group shows its members in the order they hold there.
export const CONTEXT_GROUPS = {
  day: PROVIDER_WIDGET_IDS,
  past: ["onThisDay", "archive", "random"],
} as const satisfies Record<string, readonly ContextWidgetId[]>;

export type ContextGroupId = keyof typeof CONTEXT_GROUPS;
export const CONTEXT_GROUP_IDS = Object.keys(CONTEXT_GROUPS) as ContextGroupId[];

export function contextGroupMembers(context: readonly ContextWidgetId[], group: ContextGroupId) {
  const members = new Set<ContextWidgetId>(CONTEXT_GROUPS[group]);
  return context.filter((id) => members.has(id));
}

// Put `ordered` (one group's members, in their new order) back into the slots
// that group holds in `context`, leaving the other group's widgets in place.
export function reorderContextGroup(context: readonly ContextWidgetId[], ordered: readonly ContextWidgetId[]) {
  const members = new Set(ordered);
  let next = 0;
  return context.map((id) => members.has(id) ? ordered[next++] : id);
}

// The data a Widget needs the browser to fetch. Widgets that read what the
// screen already holds (the calendar, Memories) or fetch on their own once
// rendered (search, writing stats) need none here.
type WidgetDataNeed = "randomMemory" | "onThisDayPhotos";

// Typed on every id so a new Widget has to say whether it needs data. The ones
// backed by a Provider need its Activity and are listed once, above.
const WIDGET_DATA_NEED: Record<Exclude<WidgetId, ProviderWidgetId>, WidgetDataNeed | null> = {
  calendar: null,
  stats: null,
  search: null,
  tags: null,
  people: null,
  onThisDay: "onThisDayPhotos",
  archive: null,
  random: "randomMemory",
};

export type WidgetDataNeeds = {
  references: boolean;
  randomMemory: boolean;
  onThisDayPhotos: boolean;
  // The Providers whose Activity is on screen.
  providers: ProviderWidgetId[];
};

// Which shared fetches the layout calls for. A Widget that is hidden asks for
// nothing, and so does an unknown layout (settings still loading).
export function widgetDataNeeds(layout: WidgetLayout | null): WidgetDataNeeds {
  const shown = (need: WidgetDataNeed) => layout !== null
    && (Object.keys(WIDGET_DATA_NEED) as (keyof typeof WIDGET_DATA_NEED)[]).some((id) => WIDGET_DATA_NEED[id] === need && !layout.hidden.includes(id));
  return {
    // The editor suggests Tags and People as the Owner types # or @, so they are
    // loaded whether or not the Tags and People Widgets are shown.
    references: layout !== null,
    randomMemory: shown("randomMemory"),
    onThisDayPhotos: shown("onThisDayPhotos"),
    providers: layout ? PROVIDER_WIDGET_IDS.filter((id) => !layout.hidden.includes(id)) : [],
  };
}
