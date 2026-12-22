import { useMemo } from "react";
import { displayDate, displayMonth, fromIso, shiftMonth } from "@/lib/iso-date";

export function WordCalendarWidget({
  month,
  selected,
  dayWords,
  onMonthChange,
  onSelect,
}: {
  month: string;
  selected: string;
  dayWords: Record<string, number>;
  onMonthChange: (month: string) => void;
  onSelect: (date: string) => void;
}) {
  const cells = useMemo(() => {
    const first = fromIso(`${month}-01`);
    const blanks = first.getDay();
    const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    return Array.from({ length: blanks + count }, (_, index) => index < blanks ? null : index - blanks + 1);
  }, [month]);
  const { levels, maximum } = useMemo(() => {
    const prefix = `${month}-`;
    const values = [...new Set(Object.entries(dayWords)
      .filter(([date, words]) => date.startsWith(prefix) && words > 0)
      .map(([, words]) => words))]
      .sort((left, right) => left - right);
    const scale = new Map<number, number>();
    values.forEach((words, index) => {
      scale.set(words, values.length === 1 ? 4 : 1 + Math.floor((index * 3) / (values.length - 1)));
    });
    return { levels: scale, maximum: values.at(-1) || 0 };
  }, [dayWords, month]);

  const label = displayMonth(month);
  return <section className="word-heatmap widget widget-calendar" aria-label={`${label} journal word count heatmap`}>
    <div className="month-nav">
      <button type="button" aria-label="Previous month" onClick={() => onMonthChange(shiftMonth(month, -1))}><span aria-hidden="true">←</span></button>
      <strong>{label}</strong>
      <button type="button" aria-label="Next month" onClick={() => onMonthChange(shiftMonth(month, 1))}><span aria-hidden="true">→</span></button>
    </div>
    <div className="heatmap-weekdays" aria-hidden="true">
      {["S", "M", "T", "W", "T", "F", "S"].map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}
    </div>
    <div className="heatmap-grid">
      {cells.map((dayOfMonth, index) => {
        if (!dayOfMonth) return <span className="heatmap-cell outside" key={`empty-${index}`} />;
        const value = `${month}-${String(dayOfMonth).padStart(2, "0")}`;
        const words = dayWords[value] ?? 0;
        const level = words > 0 ? levels.get(words) || 1 : 0;
        return <button
          type="button"
          className={`heatmap-cell level-${level} ${value === selected ? "selected" : ""}`}
          key={value}
          aria-label={`${displayDate(value)}: ${words} ${words === 1 ? "word" : "words"}, intensity ${level} of 4 for this month`}
          aria-current={value === selected ? "date" : undefined}
          title={`${displayDate(value)} · ${words} ${words === 1 ? "word" : "words"}`}
          onClick={() => onSelect(value)}
        >{dayOfMonth}</button>;
      })}
    </div>
    <div className="heatmap-legend" title="Color intensity is ranked against the other entries in this month">
      <span>Relative this month</span><span>0</span>{[0, 1, 2, 3, 4].map((level) => <i className={`level-${level}`} key={level} />)}<span>{maximum} words</span>
    </div>
  </section>;
}
