import type { PhotoLocation } from './day-activity-types';
import { PHOTO_LOCATION_PARTS } from './photo-location.ts';

// Links from a day photo into Immich's search page. The browser builds the
// search (a day in its own timezone, or a photo location) and Paralog's
// /api/immich/search route turns it into an Immich URL, so the browser never
// needs to know where Immich lives.

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_LOCATION_PART_LENGTH = 200;

export type DaySearch = { takenAfter: string; takenBefore: string };
export type ImmichSearch = DaySearch | PhotoLocation;

// Midnight to midnight on `date` in the browser's timezone. Immich filters by
// the instant a photo was taken, so the bounds are absolute instants.
export function daySearch(date: string): DaySearch {
  const match = DATE_PATTERN.exec(date);
  if (!match) throw new Error('A valid date is required.');
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  return {
    takenAfter: new Date(year, month, day).toISOString(),
    takenBefore: new Date(year, month, day + 1).toISOString(),
  };
}

export function photoLocationSearch(location: PhotoLocation): PhotoLocation {
  const search: PhotoLocation = {};
  for (const part of PHOTO_LOCATION_PARTS) if (location[part]) search[part] = location[part];
  return search;
}

export function immichSearchHref(search: ImmichSearch) {
  return `/api/immich/search?${new URLSearchParams(search as Record<string, string>)}`;
}

function instant(value: string | null) {
  if (!value) return null;
  const time = new Date(value);
  return Number.isNaN(time.valueOf()) ? null : time.toISOString();
}

// The Immich search page for a day or photo location search, or null when
// the parameters hold neither.
export function immichSearchUrl(webUrl: string, params: URLSearchParams) {
  const takenAfter = instant(params.get('takenAfter'));
  const takenBefore = instant(params.get('takenBefore'));
  let query: ImmichSearch | null = null;
  if (takenAfter && takenBefore && takenAfter < takenBefore) {
    query = { takenAfter, takenBefore };
  } else if (!params.has('takenAfter') && !params.has('takenBefore')) {
    const location: PhotoLocation = {};
    for (const part of PHOTO_LOCATION_PARTS) {
      const value = params.get(part)?.trim();
      if (value && value.length <= MAX_LOCATION_PART_LENGTH) location[part] = value;
    }
    if (Object.keys(location).length) query = location;
  }
  if (!query) return null;
  return `${webUrl}/search?${new URLSearchParams({ query: JSON.stringify(query) })}`;
}
