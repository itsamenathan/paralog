import { useEffect, useState, useSyncExternalStore } from "react";
import type { EntrySession } from "@/lib/entry-session/entry-session";
import { createOpenDay } from "@/lib/open-day";

// Wires the open Day to the browser's address, history and clock.
export function useOpenDay(session: EntrySession) {
  const [day] = useState(() => createOpenDay({
    session,
    fetch: (url) => fetch(url),
    clock: {
      setTimeout: (callback, ms) => window.setTimeout(callback, ms),
      clearTimeout: (handle) => window.clearTimeout(handle as number),
    },
    address: {
      date: () => new URLSearchParams(window.location.search).get("date"),
      push: (date) => window.history.pushState({ date }, "", `?date=${date}`),
      replace: (date) => window.history.replaceState({ date }, "", `?date=${date}`),
    },
  }));
  const state = useSyncExternalStore(day.subscribe, day.getState);

  useEffect(() => {
    day.start();
    const shown = () => { if (document.visibilityState === "visible") day.pageShown(); };
    window.addEventListener("popstate", day.addressChanged);
    window.addEventListener("focus", shown);
    document.addEventListener("visibilitychange", shown);
    return () => {
      day.dispose();
      window.removeEventListener("popstate", day.addressChanged);
      window.removeEventListener("focus", shown);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [day]);

  return { day, ...state };
}
