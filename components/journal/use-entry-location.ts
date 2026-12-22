"use client";

import { useCallback, useEffect, useState } from "react";
import type { EntrySession } from "@/lib/entry-session/entry-session";
import { setLocationFrontMatter } from "@/lib/front-matter";

export type LocationState = "idle" | "locating" | "looking-up" | "added" | "error";
type LocationStatus = { state: LocationState; message: string };
const IDLE: LocationStatus = { state: "idle", message: "" };

function currentPosition() {
  return new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, {
    enableHighAccuracy: false,
    maximumAge: 10 * 60 * 1000,
    timeout: 15_000,
  }));
}

// Looks up where the Owner is and writes it into the Entry it was asked for,
// even when another Day is open by the time the answer arrives.
export function useEntryLocation(session: EntrySession, selected: string) {
  const [status, setStatus] = useState<LocationStatus>(IDLE);

  useEffect(() => { setStatus(IDLE); }, [selected]);

  useEffect(() => {
    if (status.state !== "added") return;
    const timer = window.setTimeout(() => setStatus(IDLE), 4_000);
    return () => window.clearTimeout(timer);
  }, [status]);

  const addLocation = useCallback(async (automatic = false) => {
    const { date } = session.getState();
    // Feedback belongs to the Day it is about.
    const report = (state: LocationState, message: string) => {
      if (session.getState().date === date) setStatus({ state, message });
    };
    const fail = (message: string) => report("error", `${automatic ? "Couldn’t add location automatically. " : ""}${message}`);
    if (!window.isSecureContext || !("geolocation" in navigator)) return fail("Location requires HTTPS and a browser with location access.");
    if (!navigator.onLine) return fail("Connect to the internet to look up your location.");
    report("locating", automatic ? "Adding location to this new entry…" : "Requesting your device location…");
    try {
      const position = await currentPosition();
      report("looking-up", "Finding the nearest city…");
      const query = new URLSearchParams({ latitude: String(position.coords.latitude), longitude: String(position.coords.longitude) });
      const response = await fetch(`/api/location?${query}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Location lookup failed.");
      session.amend(date, (content) => setLocationFrontMatter(content, result.label));
      report("added", result.label);
    } catch (error) {
      fail((error as GeolocationPositionError).code === 1
        ? "Location permission was denied. Allow it in your browser’s site settings and try again."
        : error instanceof Error ? error.message : "Location lookup failed.");
    }
  }, [session]);

  return { locationState: status.state, locationMessage: status.message, addLocation };
}
