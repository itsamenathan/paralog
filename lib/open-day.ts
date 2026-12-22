import type { CalendarEntry } from "./calendar-entries.ts";
import type { Clock, EntrySession } from "./entry-session/entry-session.ts";
import { iso, isRealDate, monthOf } from "./iso-date.ts";
import { OFFLINE_RESPONSE_HEADER } from "./offline-contract.ts";

export type OpenDayState = {
  // The current Day, which moves on at midnight while the journal stays open.
  today: string;
  // The month the calendar shows ("YYYY-MM").
  month: string;
  // Own-word counts by Day, as the calendar marks them.
  dayWords: Record<string, number>;
  // Counts the times Entries may have changed, for what is calculated from all of them.
  changes: number;
};

// The slice of the browser's address bar and history this uses.
export type Address = {
  // The `date` in the address, whatever it holds.
  date: () => string | null;
  push: (date: string) => void;
  replace: (date: string) => void;
};

export type OpenDayOptions = {
  session: Pick<EntrySession, "open" | "getState" | "cache">;
  address: Address;
  fetch: (url: string) => Promise<Response>;
  clock: Clock;
  now?: () => Date;
};

export type OpenDay = ReturnType<typeof createOpenDay>;

// Which Day is open and what the calendar around it shows: the address, browser
// history, Today, the month on display and its marks. The Entry itself, and
// whether it is saved, belong to the Entry session.
export function createOpenDay({ session, address, fetch: request, clock, now = () => new Date() }: OpenDayOptions) {
  const today = iso(now());
  let state: OpenDayState = { today, month: monthOf(today), dayWords: {}, changes: 0 };
  const listeners = new Set<() => void>();
  let midnight: unknown = null;
  let calendarRequests = 0;
  // Counts told since the calendar was last asked for, which its answer predates.
  let toldSince: Record<string, number> = {};

  function patch(change: Partial<OpenDayState>) {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  }

  // Timers sleep with the device, so this also runs whenever the page is shown.
  function checkToday() {
    const moment = now();
    if (iso(moment) !== state.today) patch({ today: iso(moment) });
    if (midnight !== null) clock.clearTimeout(midnight);
    const next = new Date(moment.getFullYear(), moment.getMonth(), moment.getDate() + 1);
    midnight = clock.setTimeout(checkToday, Math.max(1_000, next.getTime() - moment.getTime()));
  }

  // Only the newest question's answer counts: an earlier one can arrive later and
  // describe another month, or this month as it was.
  async function refreshCalendar() {
    const { month } = state;
    const id = ++calendarRequests;
    toldSince = {};
    try {
      const response = await request(`/api/calendar?month=${month}`);
      // An offline copy is no newer than what this device already shows.
      if (!response.ok || response.headers.has(OFFLINE_RESPONSE_HEADER)) return;
      const { entries } = await response.json() as { entries: CalendarEntry[] };
      if (id !== calendarRequests) return;
      patch({ dayWords: { ...session.cache.rememberCalendar(month, entries), ...toldSince } });
    } catch {
      // The cached calendar remains usable offline.
    }
  }

  function showMonth(month: string) {
    patch({ month, dayWords: session.cache.calendar(month) });
    void refreshCalendar();
  }

  function open(date: string) {
    void session.open(date);
    if (monthOf(date) !== state.month) showMonth(monthOf(date));
  }

  function openFromAddress() {
    const asked = address.date();
    const date = asked && isRealDate(asked) ? asked : state.today;
    if (date !== asked) address.replace(date);
    open(date);
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    // Opens the Day in the address, or Today.
    start() {
      checkToday();
      openFromAddress();
      // Opening a Day in another month has already asked for that month.
      if (calendarRequests === 0) showMonth(state.month);
    },
    dispose() {
      if (midnight !== null) clock.clearTimeout(midnight);
      midnight = null;
    },

    // Opens a Day the Owner picked, as a step browser Back returns from.
    choose(date: string) {
      if (date !== session.getState().date) address.push(date);
      open(date);
    },
    showMonth,
    // Browser Back or Forward changed the address.
    addressChanged: openFromAddress,
    pageShown: checkToday,
    // A save changed a Day's own-word count, shown before the server is asked again.
    recordWords(date: string, words: number) {
      toldSince[date] = words;
      patch({ dayWords: { ...state.dayWords, [date]: words } });
    },
    // Some Entry changed, here or on another device.
    journalChanged() {
      patch({ changes: state.changes + 1 });
      void refreshCalendar();
    },
  };
}
