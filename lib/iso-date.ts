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

const pad = (value: number) => String(value).padStart(2, "0");

// The Day a moment falls on in this device's timezone.
export const iso = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

// The start of a Day in this device's timezone.
export const fromIso = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
};

// Months are written YYYY-MM.
export const monthOf = (date: string) => date.slice(0, 7);
export const shiftMonth = (month: string, months: number) => {
  const first = fromIso(`${month}-01`);
  return monthOf(iso(new Date(first.getFullYear(), first.getMonth() + months, 1)));
};

export const displayDate = (value: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(fromIso(value));

export const displayMonth = (month: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(fromIso(`${month}-01`));
