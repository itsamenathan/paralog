"use client";

import { useEffect, useState } from "react";
import type { DayActivity, DayPhoto } from "@/lib/day-activity-types";
import { fromIso } from "@/components/widgets/date-utils";

// Only visible Activity Widgets request their Providers.
export function useDayContext(selected: string, { immich, github }: { immich: boolean; github: boolean }) {
  const [activities, setActivities] = useState<DayActivity[]>([]);
  const [photos, setPhotos] = useState<DayPhoto[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    setActivities([]);
    setPhotos([]);
    if ((!immich && !github) || !navigator.onLine) return () => controller.abort();
    const selectedDate = fromIso(selected);
    const nextDate = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate() + 1);
    const params = new URLSearchParams({
      date: selected,
      utcOffset: String(selectedDate.getTimezoneOffset()),
      nextUtcOffset: String(nextDate.getTimezoneOffset()),
    });
    if (immich) params.append("provider", "immich");
    if (github) params.append("provider", "github");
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
  }, [immich, github, selected]);

  return { activities, photos };
}
