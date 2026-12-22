import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { changedSettings } from "@/lib/changed-settings";
import { OFFLINE_RESPONSE_HEADER } from "@/lib/offline-contract";
import type { Settings } from "@/lib/settings-types";

const RETRY_MS = 15_000;
const OFFLINE = "You’re offline. Settings can be saved once you reconnect.";

// The settings in force, and the draft the settings dialog edits. The draft
// changes nothing until it is saved, and only what it changed is sent, so it
// cannot put back settings changed elsewhere in the meantime.
export function useSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Partial<Settings>>({});
  // Changes made on the spot while offline, sent on reconnecting.
  const waiting = useRef<Partial<Settings>>({});

  // Resolves with what went wrong, or null once saved.
  const save = useCallback(async (changes: Partial<Settings>): Promise<string | null> => {
    if (!navigator.onLine) return OFFLINE;
    try {
      const response = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      const result = await response.json();
      if (!response.ok) return result.error || "Could not save settings.";
      setSettings(result);
      return null;
    } catch {
      return "Could not save settings.";
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let retry = 0;
    // Until an answer from the server itself: the first may fail, or be the
    // offline copy of an earlier visit.
    let current = false;
    const load = async () => {
      window.clearTimeout(retry);
      try {
        const response = await fetch("/api/settings");
        if (stopped || current) return;
        if (response.ok) {
          current = !response.headers.has(OFFLINE_RESPONSE_HEADER);
          const loaded = await response.json() as Settings;
          if (!stopped) setSettings({ ...loaded, ...waiting.current });
        }
      } catch { /* Tried again below. */ }
      if (!stopped && !current) retry = window.setTimeout(load, RETRY_MS);
    };
    void load();
    window.addEventListener("online", load);
    return () => { stopped = true; window.clearTimeout(retry); window.removeEventListener("online", load); };
  }, []);

  useEffect(() => {
    const sendWaiting = async () => {
      const changes = waiting.current;
      waiting.current = {};
      if (Object.keys(changes).length && await save(changes)) waiting.current = { ...changes, ...waiting.current };
    };
    window.addEventListener("online", sendWaiting);
    return () => window.removeEventListener("online", sendWaiting);
  }, [save]);

  // Reminders follow the timezone of the last device that opened the journal.
  const storedTimezone = settings?.notificationTimezone;
  useEffect(() => {
    if (storedTimezone === undefined) return;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (timezone && timezone !== storedTimezone) void save({ notificationTimezone: timezone });
  }, [save, storedTimezone]);

  // Changes one setting on the spot, showing it before the server answers.
  const change = useCallback(async (changes: Partial<Settings>) => {
    if (!settings) return;
    setSettings({ ...settings, ...changes });
    if (!navigator.onLine) waiting.current = { ...waiting.current, ...changes };
    else if (await save(changes)) setSettings(settings);
  }, [save, settings]);

  const drafted = useMemo(() => settings && { ...settings, ...draft }, [draft, settings]);
  const editDraft = useCallback((next: Settings) => { if (settings) setDraft(changedSettings(settings, next)); }, [settings]);
  const saveDraft = useCallback(async () => {
    const problem = Object.keys(draft).length ? await save(draft) : null;
    if (!problem) setDraft({});
    return problem;
  }, [draft, save]);

  return { settings, change, drafted, hasDraft: Object.keys(draft).length > 0, editDraft, saveDraft };
}
