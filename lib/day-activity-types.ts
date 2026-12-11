// Where a day photo was taken, as place names; never coordinates.
export type PhotoLocation = { city?: string; state?: string; country?: string };

export type DayPhoto = {
  id: string;
  width: number | null;
  height: number | null;
  capturedAt: string | null;
  location?: PhotoLocation;
};

export type DayPhotoActivity = {
  provider: string;
  source: string;
  title: string;
  kind: "photos";
  total: number;
  photos: DayPhoto[];
};

export type DaySummaryItem = {
  id: string;
  label: string;
  count: number;
  url?: string;
};

export type DaySummaryActivity = {
  provider: string;
  source: string;
  title: string;
  kind: "summary";
  total: number;
  totalLabel: string;
  itemUnit: { singular: string; plural: string };
  items: DaySummaryItem[];
};

export type DayActivity = DayPhotoActivity | DaySummaryActivity;

export type DayProviderContext = { utcOffsetMinutes: number; nextUtcOffsetMinutes: number };

// What every Provider adapter shares: whether it is configured, and its Activity for a Day.
// What only one Provider can do (Immich's On this day photos and image proxy) stays on that adapter.
export type DayProvider = {
  id: string;
  configured: () => boolean;
  activityForDate: (date: string, context: DayProviderContext) => Promise<DayActivity>;
};

export type PastDayPhotos = {
  date: string;
  total: number;
  photos: DayPhoto[];
};
