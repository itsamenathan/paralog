import { useEffect, useState } from "react";
import type { WritingStats } from "@/lib/journal-insight-types";
import { displayMonth } from "@/lib/iso-date";

const number = new Intl.NumberFormat("en-US");

function comparison(stats: WritingStats) {
  if (stats.previousMonthWords === 0) return stats.totalWords > 0 ? "New this month" : "No change from last month";
  if (stats.wordChange === 0) return "Same as last month";
  const direction = stats.wordChange > 0 ? "↑" : "↓";
  return `${direction} ${Math.abs(stats.percentChange || 0)}% vs last month`;
}

export function WritingStatsWidget({ month, today, changes }: { month: string; today: string; changes: number }) {
  const [stats, setStats] = useState<WritingStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setStats(null);
    setLoading(true);
  }, [month, today]);

  // Also after a change to any Entry, keeping the old numbers up until the new ones arrive.
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    fetch(`/api/stats?${new URLSearchParams({ month, today })}`, { cache: "no-store", signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((value) => { if (active && value) setStats(value); })
      .catch(() => undefined)
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [month, today, changes]);

  if (!loading && (!stats || (stats.activeDays === 0 && stats.longestStreak === 0))) return null;
  const label = displayMonth(month);
  return <section className="writing-stats-widget widget widget-stats" aria-label={`Writing statistics for ${label}`}>
    <div className="widget-heading"><p className="eyebrow">WRITING STATS</p><span>{label}</span></div>
    {loading && !stats ? <p className="widget-loading">Calculating…</p> : stats && <>
      <div className="stats-feature"><b>{stats.currentStreak}</b><span>day current streak</span></div>
      <dl className="stats-summary">
        <div><dt>Longest streak</dt><dd>{stats.longestStreak} {stats.longestStreak === 1 ? "day" : "days"}</dd></div>
        <div><dt>Words this month</dt><dd>{number.format(stats.totalWords)}</dd></div>
        <div><dt>Days written this month</dt><dd>{stats.activeDays}</dd></div>
        <div><dt className="stats-summary-detail">Average words per entry this month</dt><dd>{number.format(stats.activeDays ? Math.round(stats.totalWords / stats.activeDays) : 0)}</dd></div>
      </dl>
      <p className={`stats-comparison ${stats.wordChange > 0 ? "positive" : stats.wordChange < 0 ? "negative" : ""}`}>{comparison(stats)}</p>
    </>}
  </section>;
}
