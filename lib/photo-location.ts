import type { PhotoLocation } from './day-activity-types';

export const PHOTO_LOCATION_PARTS = ['city', 'state', 'country'] as const;

// "City, State", or "City, Country" when there is no state; without a city,
// whatever parts Immich knows.
export function photoLocationLabel(location: PhotoLocation | undefined) {
  if (!location) return null;
  const parts = location.city
    ? [location.city, location.state || location.country]
    : [location.state, location.country];
  const label = parts.filter(Boolean).join(', ');
  return label || null;
}
