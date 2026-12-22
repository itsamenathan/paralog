// Shape only; isRealDate also checks that the Day exists.
export const DATE_IN_TEXT = /(\d{4})-(\d{2})-(\d{2})/;
export const DATE_PATTERN = new RegExp("^" + DATE_IN_TEXT.source + "$");

// Whether this is a Day of the calendar, so not 31 February.
export const isRealDate = (value: string) => shiftDate(value, 0) === value;

// The calendar date `days` away from `date` (`YYYY-MM-DD`), or null when `date`
// is not a real calendar date.
export function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  if (!DATE_PATTERN.test(date) || Number.isNaN(value.valueOf()) || value.toISOString().slice(0, 10) !== date) return null;
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
