import { displayDate } from "@/lib/iso-date";
import type { ListedEntry } from "@/lib/page-data";

// The Entries carrying one tag, or mentioning one person.
export function EntryListPage({ kind, name, entries }: { kind: "tag" | "person"; name: string; entries: ListedEntry[] }) {
  return <main className="tag-page">
    <header className="tag-page-header">
      <div><p className="eyebrow">JOURNAL {kind.toUpperCase()}</p><h1>{kind === "tag" ? "#" : "@"}{name}</h1><p>{entries.length} {entries.length === 1 ? "entry" : "entries"}</p></div>
      <a href="/">Back to journal</a>
    </header>
    {entries.length > 0 ? <div className="tag-entry-list">
      {entries.map((entry) => <a className="tag-entry-card" href={`/?date=${entry.date}`} key={entry.date}>
        <span className="tag-entry-date">{displayDate(entry.date)}</span>
        <strong>{entry.excerpt || "A quiet page."}</strong>
        <small>{entry.words} {entry.words === 1 ? "word" : "words"} <b>Open entry →</b></small>
      </a>)}
    </div> : <section className="tag-empty"><h2>No matching entries</h2><p>This {kind} may have been renamed or removed.</p></section>}
  </main>;
}

export function NotFoundPage() {
  return <main className="tag-page">
    <header className="tag-page-header">
      <div><p className="eyebrow">PRIVATE JOURNAL</p><h1>Page not found</h1></div>
      <a href="/">Back to journal</a>
    </header>
  </main>;
}

export function PageFailedPage() {
  return <main className="tag-page">
    <header className="tag-page-header">
      <div><p className="eyebrow">PRIVATE JOURNAL</p><h1>This page did not open</h1><p>Writing you had not saved is kept on this device.</p></div>
      <button className="save-button" type="button" onClick={() => location.reload()}>Reload</button>
    </header>
  </main>;
}
