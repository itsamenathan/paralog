import { OFFLINE_RESPONSE_HEADER } from "../offline-contract.ts";
import { storedMarkdown } from "../stored-markdown.ts";
import { createDeviceCache, type DeviceCache, type KeyValueStorage } from "./device-cache.ts";
import { EMPTY_ENTRY, entryOwnWords, type CachedEntry, type Entry, type SaveState, type Unanswered } from "./types.ts";

// How long typing must pause before autosave sends the Entry.
export const AUTOSAVE_DELAY_MS = 850;

// Browsers refuse keepalive bodies over 64 KiB; the device copy covers those.
const KEEPALIVE_LIMIT = 60_000;

export type EntrySessionState = {
  // The Day that is open.
  date: string;
  entry: Entry;
  saveState: SaveState;
  // Writing the Owner made since this Entry was opened or last saved.
  pending: boolean;
  // The server's copy when it changed somewhere else while this device holds
  // unsaved writing. Nothing is overwritten until the Owner chooses.
  conflict: Entry | null;
  loading: boolean;
  online: boolean;
  // The session ended while the journal was open; writing stays on the device.
  signedOut: boolean;
  // Counts completed sends of Pending Entries, so the calendar can refresh.
  syncRevision: number;
};

export type Clock = {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

export type EntrySessionOptions = {
  // The Day to start on.
  date: string;
  storage: KeyValueStorage;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  isOnline: () => boolean;
  clock?: Clock;
  now?: () => string;
  autosaveDelay?: number;
  clearOfflineCopies?: () => Promise<void>;
  // Told when a Day's own-word count changes because of a save, so the calendar can show it.
  onDayWords?: (date: string, words: number) => void;
};

export type SignOutOptions = {
  // Asked when Entries are still Pending; false keeps the Owner signed in.
  confirmPending: (count: number) => boolean | Promise<boolean>;
  // Ends the server session.
  logout: () => Promise<void>;
};

export type EntrySession = ReturnType<typeof createEntrySession>;

const defaultClock: Clock = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const ANSWERED: Unanswered = { sent: undefined, sentEarlier: undefined };

function sending(cached: CachedEntry, content: string): Unanswered {
  const earlier = [cached.sent, ...(cached.sentEarlier ?? [])].filter((text): text is string => text !== undefined && text !== content);
  return { sent: content, sentEarlier: earlier.length ? earlier.slice(0, 3) : undefined };
}

function isOwnSave(cached: CachedEntry | null, remote: Entry) {
  return [cached?.sent, ...(cached?.sentEarlier ?? [])].some((text) => text !== undefined && storedMarkdown(text) === storedMarkdown(remote.content));
}

// The one place that decides whether the open Entry is safely in the journal:
// the device cache, the per-Day save queue, the base-version / Conflict
// protocol, the rule for applying changes made elsewhere, connectivity, and
// every trigger that sends writing (autosave pause, manual save, page hide,
// leaving a Day, reconnecting). The screen reads `getState()` and calls intents.
export function createEntrySession(options: EntrySessionOptions) {
  const { fetch: request, isOnline, storage } = options;
  const clock = options.clock ?? defaultClock;
  const autosaveDelay = options.autosaveDelay ?? AUTOSAVE_DELAY_MS;
  const cache: DeviceCache = createDeviceCache({ storage, now: options.now, clearOfflineCopies: options.clearOfflineCopies });

  let state: EntrySessionState = {
    date: options.date,
    entry: EMPTY_ENTRY,
    saveState: "saved",
    pending: false,
    conflict: null,
    loading: true,
    online: true,
    signedOut: false,
    syncRevision: 0,
  };
  const listeners = new Set<() => void>();
  // `undefined` until the settings have loaded.
  let autoSaveSetting: boolean | undefined;
  // The newest text asked to be saved for each Day. A queued save whose text has
  // been superseded, or replaced by choosing the server's copy, is skipped.
  const latestSave = new Map<string, string>();
  const savesInFlight = new Map<string, Promise<boolean>>();
  // What the server held when the open Entry was last compared with it.
  let serverContent: string | null = null;
  // Counts saves sent for the open Entry, so a refresh can tell that one began
  // while it was waiting for its answer.
  let savesSent = 0;
  let autosaveTimer: unknown = null;
  let loadCount = 0;
  let loadController: AbortController | null = null;
  let opened = false;

  function patch(change: Partial<EntrySessionState>) {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  }

  // Until the settings load, autosave is on, as it is on the server.
  const autosaveOn = () => autoSaveSetting !== false;

  function disarmAutosave() {
    if (autosaveTimer !== null) clock.clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }

  function armAutosave() {
    disarmAutosave();
    if (!autosaveOn() || !state.pending || state.conflict) return;
    autosaveTimer = clock.setTimeout(() => {
      autosaveTimer = null;
      if (autosaveOn() && state.pending && !state.conflict) void persist(state.date, state.entry.content, state.entry);
    }, autosaveDelay);
  }

  function showConflict(remote: Entry) {
    disarmAutosave();
    patch({ conflict: remote });
  }

  // Applies the server's copy of the open Day when it is safe to.
  function applyRemote(date: string, remote: Entry) {
    if (date !== state.date || (serverContent !== null && storedMarkdown(remote.content) === storedMarkdown(serverContent))) return;
    serverContent = remote.content;
    // A remote copy that already matches the open entry only carries fresh
    // metadata. Entries are stored with a trailing newline the editor buffer lacks
    // while the cursor sits at the end of the last line, so re-reading an entry the
    // user just saved looks like a change here without differing on screen, and
    // handing that text back to the editor would move the cursor.
    if (storedMarkdown(remote.content) === storedMarkdown(state.entry.content)) {
      // The text matches, but the next save must build on the server's copy of it.
      const cached = cache.read(date);
      if (cached) cache.write(date, { ...cached, version: remote.version }, cached.pending);
      patch({ entry: { ...remote, content: state.entry.content } });
      return;
    }
    if (state.pending || ["saving", "unsaved", "offline", "signed-out"].includes(state.saveState)) {
      showConflict(remote);
      return;
    }
    cache.write(date, remote, false);
    patch({ entry: remote, saveState: "saved" });
  }

  async function refreshRemote() {
    if (!isOnline()) return;
    const date = state.date;
    // A save of this Entry in flight, or one sent before the answer arrives, may
    // land on either side of this read. Its answer can then be this device's own
    // earlier writing, which would read as a change made elsewhere (a false
    // Conflict) or, on a clean Entry, take newer writing back. The save itself
    // reports a real change made elsewhere, and its change event refreshes again.
    if (savesInFlight.has(date)) return;
    const sentBefore = savesSent;
    try {
      const response = await request(`/api/entries?date=${date}`, { cache: "no-store" });
      // A failed request is answered from the offline cache, which describes an
      // earlier visit. Synchronizing the open entry from it would replace newer
      // writing with an older copy of itself.
      if (response.status === 401) patch({ signedOut: true });
      if (!response.ok || response.headers.has(OFFLINE_RESPONSE_HEADER)) return;
      patch({ signedOut: false });
      const remote: Entry = await response.json();
      if (savesSent !== sentBefore || savesInFlight.has(date)) return;
      applyRemote(date, remote);
    } catch {
      // Regular offline handling owns the connection state.
    }
  }

  async function send(date: string, content: string) {
    if (!isOnline()) return false;
    // Saves for a day run one at a time, so a later save can be queued behind this
    // one; choosing the server's copy also replaces it. Either way this content is
    // no longer what should be written.
    if (latestSave.get(date) !== content) return false;
    // Background syncs save other days too; only the open entry describes what the
    // server holds for the entry this comparison protects.
    if (date === state.date) {
      serverContent = content;
      savesSent += 1;
    }
    try {
      let response: Response;
      let remote: Entry | undefined;
      for (let attempt = 0; ; attempt += 1) {
        // The base is read only now, after earlier saves for the day have answered,
        // so a save never reports the copy its own predecessor just replaced.
        const queued = cache.read(date);
        if (queued) cache.write(date, { ...queued, ...sending(queued, content) }, queued.pending);
        const body = JSON.stringify({ content, baseVersion: queued?.version ?? "" });
        response = await request(`/api/entries?date=${date}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body,
          // Lets a save started as the page closes finish after it is gone.
          keepalive: body.length < KEEPALIVE_LIMIT,
        });
        if (response.status !== 409) break;
        remote = (await response.json()).entry as Entry | undefined;
        // A save that landed after its page closed reads as a change made
        // elsewhere. Matching what this device sent proves it was not, so the
        // save is retried on top of it.
        const cached = cache.read(date);
        if (attempt > 0 || !remote || !isOwnSave(cached, remote)) break;
        if (cached) cache.write(date, { ...cached, version: remote.version }, cached.pending);
      }
      if (response.status === 401) {
        patch({ signedOut: true, ...(date === state.date ? { saveState: "signed-out" as const } : {}) });
        return false;
      }
      if (response.status === 409) {
        // Someone else wrote this day since this copy was opened. The local writing
        // stays pending until the user chooses; a day that is not open asks when
        // it is opened next.
        if (date === state.date && remote) {
          serverContent = remote.content;
          patch({ saveState: "unsaved" });
          showConflict(remote);
        }
        return false;
      }
      if (!response.ok) throw new Error("Save failed");
      patch({ signedOut: false });
      const { version } = await response.json() as { version?: string };
      // Writing that arrived while the request was in flight is still pending,
      // but it now builds on the copy this save produced.
      const latest = cache.read(date);
      if (latest && latest.content !== content) cache.write(date, { ...latest, version, ...ANSWERED }, latest.pending);
      else cache.write(date, { ...(latest ?? EMPTY_ENTRY), content, exists: true, version, ...ANSWERED }, false);
      if (date === state.date) {
        patch({ entry: { ...state.entry, exists: true, version }, conflict: null });
        // Keystrokes made while the request was in flight are still unsaved, and
        // clearing the flag for them would drop them from the next autosave.
        if (state.entry.content === content) patch({ saveState: "saved", pending: false });
        else armAutosave();
      }
      return true;
    } catch {
      if (date === state.date) patch({ saveState: "offline" });
      return false;
    }
  }

  function persist(date: string, content: string, current: Entry) {
    cache.writePending(date, current, content);
    latestSave.set(date, content);
    // A save started on one day can outlive it, and a response that arrives after
    // navigating away describes a day nobody is looking at.
    if (date === state.date) patch({ saveState: isOnline() ? "saving" : "offline" });
    options.onDayWords?.(date, entryOwnWords(current, content));
    const queued = savesInFlight.get(date) ?? Promise.resolve(true);
    const save = queued.then(() => send(date, content));
    savesInFlight.set(date, save);
    void save.finally(() => { if (savesInFlight.get(date) === save) savesInFlight.delete(date); });
    return save;
  }

  async function load(date: string, id: number, signal: AbortSignal) {
    const cached = cache.read(date);
    try {
      const response = await request(`/api/entries?date=${date}`, { signal });
      if (id !== loadCount) return;
      if (response.status === 401) {
        patch({ signedOut: true });
        if (cached?.pending) patch({ saveState: "signed-out" });
      }
      if (!response.ok) return;
      // An offline copy still opens the day, but nothing about it describes what
      // the server holds, so later comparisons must not be measured against it.
      const offline = response.headers.has(OFFLINE_RESPONSE_HEADER);
      if (!offline) patch({ signedOut: false });
      const remote: Entry = await response.json();
      if (id !== loadCount) return;
      if (!offline) serverContent = remote.content;
      const pending = cache.read(date);
      // Writing can begin before the day finishes loading, and those keystrokes
      // are the newest copy of the entry: the fetch answers a question asked
      // before they existed.
      const typed = state.pending ? state.entry.content : null;
      // A save that succeeded leaves the newest text cached locally with nothing
      // pending, and it never refreshes what the service worker stored. An offline
      // copy therefore describes a visit no later than the local one, so the local
      // entry is kept whether or not it still has writing waiting to be sent.
      const localContent = typed ?? (pending && (pending.pending || offline) ? pending.content : null);
      const localExists = typed === null ? pending?.exists : state.entry.exists;
      // Local writing keeps the version it was written on top of, not the one just
      // fetched, or a newer server copy would pass for the one it replaces.
      // A save sent just before the page closed may have landed unanswered, in
      // which case the server's copy is this device's own and the base moves to it.
      const ownSave = !offline && isOwnSave(pending, remote);
      // A save already on its way still needs that proof when its answer comes.
      const unanswered = ownSave && !savesInFlight.has(date) ? ANSWERED : { sent: pending?.sent, sentEarlier: pending?.sentEarlier };
      const localVersion = ownSave ? remote.version : typed === null ? pending?.version : state.entry.version;
      const unsaved = typed !== null || Boolean(pending?.pending);
      const next = localContent === null
        ? remote
        : { ...remote, content: localContent, version: localVersion, ...unanswered, exists: Boolean(localContent.trim()) || localExists || remote.exists };
      cache.write(date, next, unsaved);
      patch({ entry: next, saveState: offline ? "offline" : unsaved ? "unsaved" : "saved" });
      // Writing waiting here was based on an older copy than the server now holds,
      // so sending it would replace writing made elsewhere: ask first.
      if (!offline && unsaved && localContent !== null && (localVersion ?? "") !== remote.version
        && storedMarkdown(localContent) !== storedMarkdown(remote.content)) showConflict(remote);
    } catch {
      if (id === loadCount && !cached) patch({ saveState: "offline" });
    } finally {
      if (id === loadCount) patch({ loading: false });
    }
  }

  // Sends every Pending Entry. Only reconnecting, starting up, signing out or an
  // explicit call do this; nothing about which month the calendar shows does.
  async function syncPending() {
    for (const date of cache.pendingDates()) {
      const cached = cache.read(date);
      if (!cached?.pending) continue;
      await persist(date, cached.content, cached);
    }
    patch({ syncRevision: state.syncRevision + 1 });
  }

  // Sends the open Entry's unsaved writing before leaving it. With a Conflict
  // open it is kept on the device instead, since sending would only be refused.
  function flush() {
    if (!state.pending) return undefined;
    if (state.conflict) {
      cache.writePending(state.date, state.entry, state.entry.content);
      return undefined;
    }
    return persist(state.date, state.entry.content, state.entry);
  }

  // The new Markdown for the open Entry.
  function edit(content: string) {
    const entry = { ...state.entry, content };
    // With autosave off, writing is only sent when the Owner saves, so it is not
    // queued for the next sync either; leaving the page asks first instead.
    if (autosaveOn()) cache.writePending(state.date, entry, content);
    patch({ entry, pending: true, saveState: "unsaved" });
    armAutosave();
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    // What this device keeps; the calendar reads Pending writing from it.
    cache,

    // Learns the connection and sends what a previous visit left Pending.
    start() {
      patch({ online: isOnline() });
      if (isOnline()) void syncPending();
    },
    // Stops timers when the screen goes away.
    dispose: disarmAutosave,

    // The autosave setting once known; until then autosave is on, as on the server.
    setAutoSave(value: boolean | undefined) {
      autoSaveSetting = value;
      armAutosave();
    },

    // The Owner typed in the open Entry. Anything that had to wait first, such as
    // an upload, uses `amend`, since another Day may be open by then.
    edit,

    // Changes the Entry of a named Day, whether or not it is still open. A Day
    // that has been left is saved straight away, like writing sent on leaving it.
    // Returns false, changing nothing, when this device holds no copy to change.
    amend(date: string, change: (content: string) => string) {
      if (date === state.date) {
        edit(change(state.entry.content));
        return true;
      }
      const cached = cache.read(date);
      if (!cached) return false;
      void persist(date, change(cached.content), cached);
      return true;
    },

    // The Save action: sends the open Entry now.
    async save() {
      if (state.loading || state.saveState === "saving") return false;
      return persist(state.date, state.entry.content, state.entry);
    },

    flush,

    // Opens a Day. Resolves once its Entry has loaded.
    async open(date: string) {
      if (opened && date === state.date) { void flush(); return; }
      opened = true;
      // Leaving a Day by any route, calendar, Back/Forward or a link, sends what is unsaved.
      void flush();
      disarmAutosave();
      loadController?.abort();
      loadController = new AbortController();
      const id = ++loadCount;
      serverContent = null;
      const cached = cache.read(date);
      patch({
        date,
        entry: cached ?? EMPTY_ENTRY,
        saveState: cached ? (cached.pending ? (isOnline() ? "unsaved" : "offline") : "saved") : "saved",
        pending: false,
        conflict: null,
        loading: true,
      });
      await load(date, id, loadController.signal);
    },

    // Conflict: keep the Owner's writing and replace the server's copy.
    keepMine() {
      if (!state.conflict) return;
      // Keeping this copy is an explicit choice to replace the one just shown, so the
      // save is made on top of that version.
      const entry = { ...state.entry, version: state.conflict.version };
      cache.write(state.date, entry, true);
      patch({ entry, conflict: null });
      void persist(state.date, entry.content, entry);
    },
    // Conflict: drop the Owner's unsaved writing and show the server's copy.
    takeTheirs() {
      const remote = state.conflict;
      if (!remote) return;
      latestSave.delete(state.date);
      disarmAutosave();
      cache.write(state.date, remote, false);
      serverContent = remote.content;
      patch({ entry: remote, pending: false, saveState: "saved", conflict: null });
    },

    refreshRemote,
    syncPending,

    // The browser reported it went online or offline.
    connectionChanged() {
      if (isOnline()) {
        patch({ online: true });
        void syncPending();
      } else {
        patch({ online: false, saveState: state.saveState === "saved" ? state.saveState : "offline" });
      }
    },

    // The page is being hidden; mobile browsers can end it without warning.
    pageHidden() {
      const { date, entry, pending, conflict } = state;
      if (!pending || !autosaveOn() || conflict || latestSave.get(date) === entry.content) return;
      void persist(date, entry.content, entry);
    },
    // Whether closing the page should ask first: writing that only a manual save sends.
    confirmsUnload: () => state.pending && !autosaveOn(),

    // Sends what is waiting, then ends the session and clears readable text from
    // this device. Resolves false when the Owner chose to stay signed in.
    async signOut({ confirmPending, logout }: SignOutOptions) {
      if (state.pending) await persist(state.date, state.entry.content, state.entry);
      if (isOnline()) await syncPending();
      const pendingCount = cache.pendingDates().length;
      if (pendingCount && !await confirmPending(pendingCount)) return false;
      await logout();
      await cache.clearPrivate();
      return true;
    },
  };
}
