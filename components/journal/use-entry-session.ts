import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createEntrySession, type WatchChanges } from "@/lib/entry-session/entry-session";
import { iso } from "@/lib/iso-date";
import { CLEAR_PRIVATE_MESSAGE, RUNTIME_CACHE_PREFIX } from "@/lib/offline-contract";

// The service worker keeps offline copies of entries and attachments. The page
// removes them itself so the reload that follows signing out cannot race the cleanup.
async function clearOfflineCopies() {
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(RUNTIME_CACHE_PREFIX)).map((key) => caches.delete(key)));
  } catch { /* No Cache Storage outside a secure context. */ }
  navigator.serviceWorker?.controller?.postMessage({ type: CLEAR_PRIVATE_MESSAGE });
}

const STREAM_RETRY_MS = 30_000;

// EventSource reconnects by itself after a dropped connection, but gives up for
// good when the server answers with an error, as a restarting one behind a proxy does.
const watchChanges: WatchChanges = ({ connected, changed }) => {
  let events: EventSource;
  let retry = 0;
  const listen = () => {
    events = new EventSource("/api/entries/events");
    events.onopen = connected;
    events.onmessage = (event) => {
      try {
        const change = JSON.parse(event.data) as { date?: string };
        if (change.date) changed(change.date);
      } catch { /* A malformed event says nothing about the journal. */ }
    };
    events.onerror = () => {
      if (events.readyState === EventSource.CLOSED) retry = window.setTimeout(listen, STREAM_RETRY_MS);
    };
  };
  listen();
  return () => { window.clearTimeout(retry); events.close(); };
};

// Wires the Entry editing session to the browser: device storage, fetch,
// connectivity and page lifecycle events. All rules live in the session.
export function useEntrySession({ autoSave, onDayWords, onJournalChange }: {
  autoSave: boolean | undefined;
  onDayWords: (date: string, words: number) => void;
  onJournalChange: () => void;
}) {
  const onDayWordsRef = useRef(onDayWords);
  onDayWordsRef.current = onDayWords;
  const onJournalChangeRef = useRef(onJournalChange);
  onJournalChangeRef.current = onJournalChange;
  const [session] = useState(() => createEntrySession({
    date: iso(new Date()),
    // Resolved on use: a browser that blocks storage throws on touching it.
    storage: {
      get length() { return localStorage.length; },
      key: (index) => localStorage.key(index),
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
      removeItem: (key) => localStorage.removeItem(key),
    },
    fetch: (url, init) => fetch(url, init),
    isOnline: () => navigator.onLine,
    clearOfflineCopies,
    onDayWords: (date, words) => onDayWordsRef.current(date, words),
    isVisible: () => document.visibilityState === "visible",
    watchChanges,
    onJournalChange: () => onJournalChangeRef.current(),
  }));
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);

  useEffect(() => { session.setAutoSave(autoSave); }, [session, autoSave]);

  useEffect(() => {
    session.start();
    const connectionChanged = () => session.connectionChanged();
    // Mobile browsers can end a page without warning once it is hidden.
    const pageHidden = () => session.pageHidden();
    const visibilityChanged = () => {
      if (document.visibilityState === "hidden") session.pageHidden();
      else session.pageShown();
    };
    const confirmUnsaved = (event: BeforeUnloadEvent) => { if (session.confirmsUnload()) event.preventDefault(); };
    const saveWithKeyboard = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "s" || (!event.ctrlKey && !event.metaKey) || event.altKey) return;
      event.preventDefault();
      void session.save();
    };
    window.addEventListener("online", connectionChanged);
    window.addEventListener("offline", connectionChanged);
    window.addEventListener("focus", session.pageShown);
    window.addEventListener("pagehide", pageHidden);
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("beforeunload", confirmUnsaved);
    window.addEventListener("keydown", saveWithKeyboard);
    return () => {
      session.dispose();
      window.removeEventListener("online", connectionChanged);
      window.removeEventListener("offline", connectionChanged);
      window.removeEventListener("focus", session.pageShown);
      window.removeEventListener("pagehide", pageHidden);
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("beforeunload", confirmUnsaved);
      window.removeEventListener("keydown", saveWithKeyboard);
    };
  }, [session]);

  return { state, session };
}
