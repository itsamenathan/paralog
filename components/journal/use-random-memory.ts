import { useCallback, useEffect, useState } from "react";
import type { RandomMemory, RandomMemoryScope } from "@/lib/journal-insight-types";

const SCOPE_KEY = "paralog:random-memory-scope";
const scopes: RandomMemoryScope[] = ["all", "month", "season"];

function storedScope(): RandomMemoryScope {
  const stored = localStorage.getItem(SCOPE_KEY);
  return scopes.find((scope) => scope === stored) ?? "all";
}

// `enabled` is false while the Random memory Widget is hidden: nothing is fetched then.
export function useRandomMemory(selected: string, enabled: boolean) {
  const [scope, setScopeState] = useState<RandomMemoryScope>(storedScope);
  const [memory, setMemory] = useState<RandomMemory | null>(null);
  const [loading, setLoading] = useState(true);
  const [shuffle, setShuffle] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let active = true;
    const query = new URLSearchParams({ date: selected, scope });
    if (shuffle) query.set("shuffle", String(shuffle));
    setMemory(null);
    setLoading(true);
    fetch(`/api/random-memory?${query}`, { cache: "no-store", signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((value) => { if (active) setMemory(value?.memory || null); })
      .catch(() => undefined)
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [enabled, scope, selected, shuffle]);

  const setScope = useCallback((next: RandomMemoryScope) => {
    localStorage.setItem(SCOPE_KEY, next);
    setScopeState(next);
    setShuffle(0);
  }, []);

  const refresh = useCallback(() => setShuffle(Date.now()), []);
  return { memory, scope, loading, setScope, refresh };
}
