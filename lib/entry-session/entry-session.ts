import { OFFLINE_RESPONSE_HEADER } from "../offline-contract.ts";
import { storedMarkdown } from "../stored-markdown.ts";
import { createDeviceCache, type DeviceCache, type KeyValueStorage } from "./device-cache.ts";
import { EMPTY_ENTRY, entryOwnWords, isLooseFile, type CachedEntry, type Entry, type SaveState, type Unanswered } from "./types.ts";

// How long typing must pause before autosave sends the Entry.
export const AUTOSAVE_DELAY_MS = 850;

// How long to wait before a save that failed is sent again; the last one repeats.
export const RETRY_DELAYS_MS = [10_000, 20_000, 40_000, 60_000];

// How often the open Entry is compared with the server's copy, for when the
// change stream is down.
export const REFRESH_INTERVAL_MS = 30_000;

// Browsers refuse keepalive bodies over 64 KiB; the device copy covers those.
const KEEPALIVE_LIMIT_BYTES = 60_000;

export type EntrySessionState = {
  // The Day that is open.
  date: string;
  entry: Entry;
  // What to call the facts below in one word. Derived from them, never set.
  saveState: SaveState;
  // This Entry holds writing the server has not confirmed.
  pending: boolean;
  // Pending writing this device could not keep, because its storage is full. It
  // is lost if the page closes before a save succeeds.
  deviceFull: boolean;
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

// The server's live change stream. Returns how to stop listening.
export type WatchChanges = (handlers: {
  // The stream opened, possibly after a gap in which changes went unheard.
  connected: () => void;
  changed: (date: string) => void;
}) => () => void;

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
  // Whether the Owner can see the page; a hidden one is not refreshed.
  isVisible?: () => boolean;
  watchChanges?: WatchChanges;
  // Told when any Entry may have changed, on this device or another, so lists
  // drawn from all of them can refresh.
  onJournalChange?: () => void;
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
// protocol, the rule for applying changes made elsewhere and when to look for
// them, connectivity, and every trigger that sends writing (autosave pause,
// manual save, page hide, leaving a Day, reconnecting, trying a failed save
// again). The screen reads `getState()` and calls intents.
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
    deviceFull: false,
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
  // Saves that failed without an answer from the server, by Day, waiting to be
  // sent again. A refused save is not here: it needs a sign-in or a choice.
  const failed = new Set<string>();
  let retryTimer: unknown = null;
  let retries = 0;
  let disposed = false;
  let refreshTimer: unknown = null;
  let stopWatching: (() => void) | null = null;
  // Counts saves sent for the open Entry, so a refresh can tell that one began
  // while it was waiting for its answer.
  let savesSent = 0;
  let autosaveTimer: unknown = null;
  let loadCount = 0;
  let loadController: AbortController | null = null;
  let opened = false;
  // The Owner has typed in the open Day since it was opened.
  let typed = false;

  const beingSent = (date: string, content: string) => savesInFlight.has(date) && latestSave.get(date) === content;

  function describe({ date, entry, pending, deviceFull, signedOut }: EntrySessionState): SaveState {
    if (!pending) return "saved";
    if (isOnline() && beingSent(date, entry.content)) return "saving";
    if (deviceFull) return "unsaved";
    if (signedOut) return "signed-out";
    // Only writing the device holds can be called saved there. With autosave off
    // that is what the Owner last asked to save, not what was typed since.
    if (isOnline() && !failed.has(date)) return "unsaved";
    const kept = cache.read(date);
    return kept?.pending && kept.content === entry.content ? "offline" : "unsaved";
  }

  function patch(change: Partial<EntrySessionState>) {
    const next = { ...state, ...change };
    next.deviceFull = next.pending && cache.inMemoryOnly(next.date);
    next.saveState = describe(next);
    state = next;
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
      if (autosaveOn() && state.pending && !state.conflict && !beingSent(state.date, state.entry.content)) void persist(state.date, state.entry.content, state.entry);
    }, autosaveDelay);
  }

  function showConflict(remote: Entry) {
    disarmAutosave();
    patch({ conflict: remote });
  }

  function disarmRetry() {
    if (retryTimer !== null) clock.clearTimeout(retryTimer);
    retryTimer = null;
  }

  function saveFailed(date: string) {
    failed.add(date);
    if (retryTimer !== null || disposed) return;
    retryTimer = clock.setTimeout(() => { retryTimer = null; void retryFailed(); }, RETRY_DELAYS_MS[Math.min(retries, RETRY_DELAYS_MS.length - 1)]);
    retries += 1;
  }

  // Sends failed saves again. Offline there is no point; reconnecting sends them.
  async function retryFailed() {
    disarmRetry();
    if (!isOnline()) return;
    for (const date of [...failed]) {
      const cached = cache.read(date);
      if (!cached?.pending || (date === state.date && state.conflict)) failed.delete(date);
      else if (!savesInFlight.has(date)) await persist(date, cached.content, cached);
    }
  }

  // Applies the server's copy of the open Day when it is safe to.
  function applyRemote(date: string, remote: Entry) {
    if (date !== state.date) return;
    const cached = cache.read(date);
    // A remote copy that already matches the open entry only carries fresh
    // details, and proves the writing arrived. Entries are stored with a trailing
    // newline the editor buffer lacks while the cursor sits at the end of the last
    // line, so re-reading an entry the user just saved looks like a change here
    // without differing on screen, and handing that text back to the editor would
    // move the cursor.
    if (storedMarkdown(remote.content) === storedMarkdown(state.entry.content)) {
      const entry = { ...remote, content: state.entry.content };
      failed.delete(date);
      disarmAutosave();
      cache.write(date, entry, false);
      patch({ entry, pending: false, conflict: null });
      return;
    }
    if (!state.pending) {
      cache.write(date, remote, false);
      patch({ entry: remote });
      return;
    }
    // The server still holds the copy this writing was made on top of, or an
    // earlier save from here whose answer was lost. Neither is a change made
    // elsewhere, so the writing only has to be sent.
    const base = cached?.version ?? state.entry.version ?? "";
    // A file that is not an Entry is only ever seen in a refused save, so reading
    // the Day again says nothing about whether that choice was made.
    if (remote.version === base) { if (state.conflict && !isLooseFile(state.conflict)) patch({ conflict: null }); return; }
    if (isOwnSave(cached, remote)) {
      if (cached) cache.write(date, { ...cached, version: remote.version }, cached.pending);
      patch({ entry: { ...state.entry, version: remote.version }, conflict: null });
      return;
    }
    showConflict(remote);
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
      const signedBackIn = state.signedOut;
      patch({ signedOut: false });
      const remote: Entry = await response.json();
      if (savesSent === sentBefore && !savesInFlight.has(date)) applyRemote(date, remote);
      // The server answers again, so what could not be sent can go now.
      if (signedBackIn) void syncPending();
      else if (failed.size) void retryFailed();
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
    if (date === state.date) savesSent += 1;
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
          keepalive: new TextEncoder().encode(body).length < KEEPALIVE_LIMIT_BYTES,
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
        failed.delete(date);
        patch({ signedOut: true });
        return false;
      }
      if (response.status === 409) {
        // Someone else wrote this day since this copy was opened. The local writing
        // stays pending until the user chooses; a day that is not open asks when
        // it is opened next.
        failed.delete(date);
        if (date === state.date && remote) showConflict(remote);
        return false;
      }
      if (!response.ok) throw new Error("Save failed");
      failed.delete(date);
      retries = 0;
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
        if (state.entry.content === content) patch({ pending: false });
        else armAutosave();
      }
      return true;
    } catch {
      saveFailed(date);
      return false;
    }
  }

  function persist(date: string, content: string, current: Entry) {
    cache.writePending(date, current, content);
    latestSave.set(date, content);
    options.onDayWords?.(date, entryOwnWords(current, content));
    const queued = savesInFlight.get(date) ?? Promise.resolve(true);
    const save: Promise<boolean> = queued.then(async () => {
      const sent = await send(date, content);
      if (savesInFlight.get(date) === save) savesInFlight.delete(date);
      // The label says "saving" for as long as the save is in the queue.
      patch({});
      return sent;
    });
    savesInFlight.set(date, save);
    patch(date === state.date && state.entry.content === content ? { pending: true } : {});
    return save;
  }

  async function load(date: string, id: number, signal: AbortSignal) {
    try {
      const response = await request(`/api/entries?date=${date}`, { signal });
      if (id !== loadCount) return;
      if (response.status === 401) patch({ signedOut: true });
      if (!response.ok) return;
      // An offline copy still opens the day, but nothing about it describes what
      // the server holds, so later comparisons must not be measured against it.
      const offline = response.headers.has(OFFLINE_RESPONSE_HEADER);
      if (!offline) patch({ signedOut: false });
      const remote: Entry = await response.json();
      if (id !== loadCount) return;
      const pending = cache.read(date);
      // Writing can begin before the day finishes loading, and those keystrokes
      // are the newest copy of the entry: the fetch answers a question asked
      // before they existed.
      const typing = typed ? state.entry.content : null;
      // A save that succeeded leaves the newest text cached locally with nothing
      // pending, and it never refreshes what the service worker stored. An offline
      // copy therefore describes a visit no later than the local one, so the local
      // entry is kept whether or not it still has writing waiting to be sent.
      const localContent = typing ?? (pending && (pending.pending || offline) ? pending.content : null);
      const localExists = typing === null ? pending?.exists : state.entry.exists;
      // Local writing keeps the version it was written on top of, not the one just
      // fetched, or a newer server copy would pass for the one it replaces.
      // A save sent just before the page closed may have landed unanswered, in
      // which case the server's copy is this device's own and the base moves to it.
      const ownSave = !offline && isOwnSave(pending, remote);
      // A save already on its way still needs that proof when its answer comes.
      const unanswered = ownSave && !savesInFlight.has(date) ? ANSWERED : { sent: pending?.sent, sentEarlier: pending?.sentEarlier };
      const localVersion = ownSave ? remote.version : typing === null ? pending?.version : state.entry.version;
      // Local writing the server already holds has arrived, however that was missed.
      const arrived = !offline && localContent !== null && storedMarkdown(localContent) === storedMarkdown(remote.content);
      const unsaved = !arrived && (typing !== null || Boolean(pending?.pending));
      const next = localContent === null
        ? remote
        : { ...remote, content: localContent, version: arrived ? remote.version : localVersion, ...unanswered, exists: Boolean(localContent.trim()) || localExists || remote.exists };
      cache.write(date, next, unsaved);
      patch({ entry: next, pending: unsaved });
      if (!unsaved) return;
      if (offline) { saveFailed(date); return; }
      // Writing waiting here was based on an older copy than the server now holds,
      // so sending it would replace writing made elsewhere: ask first.
      if ((localVersion ?? "") !== remote.version) showConflict(remote);
      // Pending from an earlier visit; writing typed just now has its own pause.
      else if (typing === null && !savesInFlight.has(date)) void persist(date, next.content, next);
    } catch {
      // The device's copy, or an empty page, stays open.
      if (id === loadCount && cache.read(date)?.pending) saveFailed(date);
    } finally {
      if (id === loadCount) patch({ loading: false });
    }
  }

  // Sends every Pending Entry. Only reconnecting, starting up, signing out or an
  // explicit call do this; nothing about which month the calendar shows does.
  async function syncPending() {
    for (const date of cache.pendingDates()) {
      const cached = cache.read(date);
      // Only the Owner can settle a Conflict; sending would just be refused again.
      if (!cached?.pending || (date === state.date && state.conflict)) continue;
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
    typed = true;
    patch({ entry, pending: true });
    armAutosave();
  }

  // Looks for changes made elsewhere, when someone is there to see them.
  function lookAgain() {
    if (options.isVisible && !options.isVisible()) return;
    void refreshRemote();
    options.onJournalChange?.();
  }

  function scheduleRefresh() {
    if (refreshTimer !== null) clock.clearTimeout(refreshTimer);
    refreshTimer = clock.setTimeout(() => { lookAgain(); scheduleRefresh(); }, REFRESH_INTERVAL_MS);
  }

  function watch() {
    stopWatching?.();
    stopWatching = isOnline() && options.watchChanges ? options.watchChanges({
      connected: () => { void refreshRemote(); },
      changed: (date) => {
        options.onJournalChange?.();
        if (date === state.date) void refreshRemote();
      },
    }) : null;
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    // What this device keeps; the calendar reads Pending writing from it.
    cache,

    // Learns the connection, sends what a previous visit left Pending, and
    // starts listening for changes made elsewhere.
    start() {
      disposed = false;
      patch({ online: isOnline() });
      if (isOnline()) void syncPending();
      watch();
      scheduleRefresh();
    },
    // Stops timers and listening when the screen goes away.
    dispose() {
      disposed = true;
      disarmAutosave();
      disarmRetry();
      if (refreshTimer !== null) clock.clearTimeout(refreshTimer);
      refreshTimer = null;
      stopWatching?.();
      stopWatching = null;
    },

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
      typed = false;
      const cached = cache.read(date);
      patch({
        date,
        entry: cached ?? EMPTY_ENTRY,
        pending: Boolean(cached?.pending),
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
      failed.delete(state.date);
      disarmAutosave();
      cache.write(state.date, remote, false);
      patch({ entry: remote, pending: false, conflict: null });
      // The Day has no Entry yet, only a file with this text. Saving it unchanged
      // makes it one.
      if (isLooseFile(remote)) void persist(state.date, remote.content, remote);
    },

    refreshRemote,
    syncPending,
    // The Owner came back to the page.
    pageShown: lookAgain,

    // The browser reported it went online or offline.
    connectionChanged() {
      patch({ online: isOnline() });
      if (isOnline()) void syncPending();
      watch();
    },

    // The page is being hidden; mobile browsers can end it without warning.
    pageHidden() {
      const { date, entry, pending, conflict } = state;
      if (!pending || !autosaveOn() || conflict || beingSent(date, entry.content)) return;
      void persist(date, entry.content, entry);
    },
    // Whether closing the page should ask first: writing this device does not
    // hold, because only a manual save sends it or because storage is full.
    confirmsUnload() {
      if (!state.pending) return false;
      const kept = cache.read(state.date);
      return state.deviceFull || !kept?.pending || kept.content !== state.entry.content;
    },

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
