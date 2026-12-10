import type { PhotoLocation } from './day-activity-types';

// Links from a day photo into Immich's search page. The browser builds the
// search (a day in its own timezone, or a photo location) and Paralog's
// /api/immich/search route turns it into an Immich URL, so the browser never
// needs to know where Immich lives.

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const PLACE_PARTS = ['city', 'state', 'country'] as const;
const MAX_PLACE_LENGTH = 200;

export type ImmichSearch = Record<string, string>;

// Midnight to midnight on `date` in the browser's timezone. Immich filters by
// the instant a photo was taken, so the bounds are absolute instants.
export function daySearch(date: string): ImmichSearch {
  const match = DATE_PATTERN.exec(date);
  if (!match) throw new Error('A valid date is required.');
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  return {
    takenAfter: new Date(year, month, day).toISOString(),
    takenBefore: new Date(year, month, day + 1).toISOString(),
  };
}

export function placeSearch(location: PhotoLocation): ImmichSearch {
  const search: ImmichSearch = {};
  for (const part of PLACE_PARTS) if (location[part]) search[part] = location[part];
  return search;
}

export function immichSearchHref(search: ImmichSearch) {
  return `/api/immich/search?${new URLSearchParams(search)}`;
}

function instant(value: string | null) {
  if (!value) return null;
  const time = new Date(value);
  return Number.isNaN(time.valueOf()) ? null : time.toISOString();
}

// The Immich search page for a day or place search, or null when the
// parameters hold neither.
export function immichSearchUrl(webUrl: string, params: URLSearchParams) {
  const takenAfter = instant(params.get('takenAfter'));
  const takenBefore = instant(params.get('takenBefore'));
  let query: Record<string, string> | null = null;
  if (takenAfter && takenBefore && takenAfter < takenBefore) {
    query = { takenAfter, takenBefore };
  } else if (!params.has('takenAfter') && !params.has('takenBefore')) {
    const place: Record<string, string> = {};
    for (const part of PLACE_PARTS) {
      const value = params.get(part)?.trim();
      if (value && value.length <= MAX_PLACE_LENGTH) place[part] = value;
    }
    if (Object.keys(place).length) query = place;
  }
  if (!query) return null;
  return `${webUrl}/search?${new URLSearchParams({ query: JSON.stringify(query) })}`;
}

// Where the browser can reach Immich's web app: IMMICH_PUBLIC_URL, or else
// IMMICH_API_URL without its /api suffix.
export function immichWebUrl(env: Record<string, string | undefined> = process.env) {
  const publicUrl = env.IMMICH_PUBLIC_URL?.trim();
  const raw = publicUrl || env.IMMICH_API_URL?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  let path = url.pathname.replace(/\/+$/, '');
  if (!publicUrl) path = path.replace(/\/api$/, '');
  return `${url.origin}${path}`;
}
