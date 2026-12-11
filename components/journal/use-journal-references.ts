"use client";

import { useCallback, useState } from "react";
import type { ReferenceSummary } from "@/components/widgets/types";

// `enabled` is false while neither the Tags nor the People Widget is shown: nothing is fetched then.
export function useJournalReferences(enabled: boolean) {
  const [tags, setTags] = useState<ReferenceSummary[]>([]);
  const [people, setPeople] = useState<ReferenceSummary[]>([]);

  const refreshReferences = useCallback(async () => {
    if (!enabled) return;
    try {
      const response = await fetch("/api/references", { cache: "no-store" });
      if (!response.ok) return;
      const result = await response.json();
      setTags(result.tags);
      setPeople(result.people);
    } catch {
      // Keep the last references available when offline.
    }
  }, [enabled]);

  return { tags, people, refreshReferences };
}
