import { entryMap, mergeCalendarEntries, type CalendarEntry } from "../calendar-entries.ts";
import { entryOwnWords, type CachedEntry, type Entry, type Unanswered } from "./types.ts";

const ENTRY_CACHE = "paralog:entry:";
const CALENDAR_CACHE = "paralog:calendar:";

// The slice of Web Storage the device cache uses, so tests can hand it a Map.
export type KeyValueStorage = {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export type DeviceCacheOptions = {
  storage: KeyValueStorage;
  now?: () => string;
  // Removes whatever readable journal text the browser keeps outside this
  // storage (the service worker's offline copies). Called by `clearPrivate`.
  clearOfflineCopies?: () => Promise<void>;
};

export type DeviceCache = ReturnType<typeof createDeviceCache>;

// What this device keeps of the journal: each opened Entry, with whether its
// latest writing is still Pending, and each month's calendar. It is what the
// journal opens from when the server cannot be reached.
export function createDeviceCache({ storage, now = () => new Date().toISOString(), clearOfflineCopies }: DeviceCacheOptions) {
  const keys = () => Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key): key is string => key !== null);

  // Entries the browser had no room for. They behave like cached ones until the
  // page closes, so a full device costs offline copies, not writing.
  const unstored = new Map<string, CachedEntry>();

  // What can go when storage is full, least recently used first: Entries the
  // server has, then calendars. Pending writing exists nowhere else.
  function removable(keep: string) {
    const clean = dates().flatMap((date) => {
      const cached = `${ENTRY_CACHE}${date}` === keep ? null : read(date);
      return cached && !cached.pending ? [{ key: `${ENTRY_CACHE}${date}`, updatedAt: cached.updatedAt ?? "" }] : [];
    }).sort((left, right) => left.updatedAt.localeCompare(right.updatedAt)).map((item) => item.key);
    return [...clean, ...keys().filter((key) => key.startsWith(CALENDAR_CACHE) && key !== keep)];
  }

  // False when the value does not fit even after making room.
  function store(key: string, value: string) {
    const attempt = () => {
      try { storage.setItem(key, value); return true; } catch { return false; }
    };
    if (attempt()) return true;
    try {
      for (const old of removable(key)) {
        storage.removeItem(old);
        if (attempt()) return true;
      }
    } catch { /* Storage is not available at all. */ }
    return false;
  }

  function read(date: string): CachedEntry | null {
    const waiting = unstored.get(date);
    if (waiting) return waiting;
    try {
      const value = storage.getItem(`${ENTRY_CACHE}${date}`);
      return value ? JSON.parse(value) : null;
    } catch {
      return null;
    }
  }

  function write(date: string, entry: Entry & Unanswered, pending: boolean) {
    const cached: CachedEntry = { ...entry, pending, updatedAt: now() };
    if (store(`${ENTRY_CACHE}${date}`, JSON.stringify(cached))) unstored.delete(date);
    else unstored.set(date, cached);
  }

  // Writing is cached as it is typed, so closing the page before a save starts
  // cannot lose it. The cached version and unanswered save describe the server,
  // which the open entry can be a render behind.
  function writePending(date: string, current: Entry, content: string) {
    const cached = read(date);
    write(date, {
      ...current,
      content,
      version: cached?.version ?? current.version,
      sent: cached?.sent,
      sentEarlier: cached?.sentEarlier,
      exists: Boolean(content.trim()) || current.exists,
    }, true);
  }

  const dates = () => [...new Set([...unstored.keys(), ...keys().filter((key) => key.startsWith(ENTRY_CACHE)).map((key) => key.slice(ENTRY_CACHE.length))])];
  const pendingDates = () => dates().filter((date) => read(date)?.pending);

  // The cached Entries of a month ("YYYY-MM") that hold writing, with their own-word counts.
  function entries(month: string, onlyPending = false) {
    const found: CalendarEntry[] = [];
    for (const date of dates()) {
      const cached = read(date);
      if (date.startsWith(`${month}-`) && cached && (!onlyPending || cached.pending) && (cached.exists || cached.content.trim())) {
        found.push({ date, words: entryOwnWords(cached, cached.content) });
      }
    }
    return found;
  }

  // The calendar of a month as this device knows it, with writing that has not
  // reached the server marked on it.
  function calendar(month: string): Record<string, number> {
    const cached = storage.getItem(`${CALENDAR_CACHE}${month}`);
    if (!cached) return entryMap(entries(month));
    try {
      const parsed = JSON.parse(cached) as CalendarEntry[] | string[];
      const normalized = parsed.map((entry) => typeof entry === "string" ? { date: entry, words: 0 } : entry);
      return entryMap(mergeCalendarEntries(normalized, entries(month)));
    } catch {
      return entryMap(entries(month));
    }
  }

  // Remembers the server's calendar for a month; Pending writing still counts
  // as written on the days it covers.
  function rememberCalendar(month: string, fromServer: CalendarEntry[]): Record<string, number> {
    const merged = mergeCalendarEntries(entries(month), fromServer, entries(month, true));
    store(`${CALENDAR_CACHE}${month}`, JSON.stringify(merged));
    return entryMap(merged);
  }

  // Whether the device's storage had no room for this Entry.
  const inMemoryOnly = (date: string) => unstored.has(date);

  // Signing out leaves no journal text readable on this device, apart from
  // writing that has not synced yet, which would otherwise be lost.
  async function clearPrivate() {
    for (const date of dates()) {
      if (read(date)?.pending) continue;
      unstored.delete(date);
      storage.removeItem(`${ENTRY_CACHE}${date}`);
    }
    for (const key of keys()) {
      if (key.startsWith(CALENDAR_CACHE)) storage.removeItem(key);
    }
    await clearOfflineCopies?.();
  }

  return { read, write, writePending, dates, pendingDates, entries, calendar, rememberCalendar, inMemoryOnly, clearPrivate };
}
