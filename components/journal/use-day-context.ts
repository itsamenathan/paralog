"use client";

import { useEffect, useState } from "react";
import type { DayActivity, DayPhoto } from "@/lib/day-activity-types";
import { fromIso } from "@/components/widgets/date-utils";

// The Activity of the Providers asked for, which are those with a visible Widget.
export function useDayContext(selected: string, providers: readonly string[]) {
  // The list is rebuilt on every render; only a different set fetches again.
  const requested = providers.join(",");
  const [activities, setActivities] = useState<DayActivity[]>([]);
  const [photos, setPhotos] = useState<DayPhoto[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    setActivities([]);
    setPhotos([]);
    if (!requested || !navigator.onLine) return () => controller.abort();
    const selectedDate = fromIso(selected);
    const nextDate = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate() + 1);
    const params = new URLSearchParams({
      date: selected,
      utcOffset: String(selectedDate.getTimezoneOffset()),
      nextUtcOffset: String(nextDate.getTimezoneOffset()),
    });
    for (const provider of requested.split(",")) params.append("provider", provider);
    fetch(`/api/activity?${params}`, { cache: "no-store", signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((result) => {
        if (controller.signal.aborted || !Array.isArray(result?.activities)) return;
        setActivities(result.activities);
        const photoActivity = result.activities.find((activity: DayActivity) => activity.kind === "photos");
        if (!photoActivity || photoActivity.kind !== "photos") return;
        setPhotos(photoActivity.photos);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [requested, selected]);

  return { activities, photos };
}
