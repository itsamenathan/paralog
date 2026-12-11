export const MIN_IMMICH_PHOTO_LIMIT = 1;
export const MAX_IMMICH_PHOTO_LIMIT = 24;

export type ImmichWidgetSettings = {
  randomize: boolean;
  photoLimit: number;
};

export type WidgetSettings = {
  immich: ImmichWidgetSettings;
  onThisDay: ImmichWidgetSettings;
};

export const DEFAULT_WIDGET_SETTINGS: WidgetSettings = {
  immich: {
    randomize: true,
    photoLimit: 6,
  },
  onThisDay: {
    randomize: true,
    photoLimit: 6,
  },
};

// The photo settings of the Widget with this id; a photo Widget without settings of its own uses the Day photo defaults.
export function photoWidgetSettings(settings: WidgetSettings | undefined, widgetId: string): ImmichWidgetSettings {
  const source = settings ?? DEFAULT_WIDGET_SETTINGS;
  return widgetId in source ? source[widgetId as keyof WidgetSettings] : DEFAULT_WIDGET_SETTINGS.immich;
}

export function resolveWidgetSettingsUpdate(current: WidgetSettings, supplied: unknown) {
  return supplied === undefined ? current : normalizeWidgetSettings(supplied);
}

function normalizePhotoSettings(value: unknown, defaults: ImmichWidgetSettings): ImmichWidgetSettings {
  const candidate = value && typeof value === "object"
    ? value as Partial<Record<keyof ImmichWidgetSettings, unknown>>
    : null;
  const suppliedPhotoLimit = candidate?.photoLimit;
  const photoLimit = typeof suppliedPhotoLimit === "number" && Number.isInteger(suppliedPhotoLimit)
    ? Math.min(MAX_IMMICH_PHOTO_LIMIT, Math.max(MIN_IMMICH_PHOTO_LIMIT, suppliedPhotoLimit))
    : defaults.photoLimit;
  return {
    randomize: typeof candidate?.randomize === "boolean" ? candidate.randomize : defaults.randomize,
    photoLimit,
  };
}

export function normalizeWidgetSettings(value: unknown): WidgetSettings {
  const candidate = value && typeof value === "object"
    ? value as { immich?: unknown; onThisDay?: unknown }
    : null;
  return {
    immich: normalizePhotoSettings(candidate?.immich, DEFAULT_WIDGET_SETTINGS.immich),
    onThisDay: normalizePhotoSettings(candidate?.onThisDay, DEFAULT_WIDGET_SETTINGS.onThisDay),
  };
}
