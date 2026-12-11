"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createEntrySession } from "@/lib/entry-session/entry-session";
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

// Wires the Entry editing session to the browser: device storage, fetch,
// connectivity and page lifecycle events. All rules live in the session.
export function useEntrySession({ today, autoSave, onDayWords }: {
  today: string;
  autoSave: boolean | undefined;
  onDayWords: (date: string, words: number) => void;
}) {
  const onDayWordsRef = useRef(onDayWords);
  onDayWordsRef.current = onDayWords;
  const [session] = useState(() => createEntrySession({
    date: today,
    // Resolved on use: the first render also runs on the server, which has no storage.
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
  }));
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);

  useEffect(() => { session.setAutoSave(autoSave); }, [session, autoSave]);

  useEffect(() => {
    session.start();
    const connectionChanged = () => session.connectionChanged();
    // Mobile browsers can end a page without warning once it is hidden.
    const pageHidden = () => session.pageHidden();
    const whenHidden = () => { if (document.visibilityState === "hidden") session.pageHidden(); };
    const confirmUnsaved = (event: BeforeUnloadEvent) => { if (session.confirmsUnload()) event.preventDefault(); };
    const saveWithKeyboard = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "s" || (!event.ctrlKey && !event.metaKey) || event.altKey) return;
      event.preventDefault();
      void session.save();
    };
    window.addEventListener("online", connectionChanged);
    window.addEventListener("offline", connectionChanged);
    window.addEventListener("pagehide", pageHidden);
    document.addEventListener("visibilitychange", whenHidden);
    window.addEventListener("beforeunload", confirmUnsaved);
    window.addEventListener("keydown", saveWithKeyboard);
    return () => {
      session.dispose();
      window.removeEventListener("online", connectionChanged);
      window.removeEventListener("offline", connectionChanged);
      window.removeEventListener("pagehide", pageHidden);
      document.removeEventListener("visibilitychange", whenHidden);
      window.removeEventListener("beforeunload", confirmUnsaved);
      window.removeEventListener("keydown", saveWithKeyboard);
    };
  }, [session]);

  return { state, session };
}
