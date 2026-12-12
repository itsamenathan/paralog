import Link from "next/link";
import Login from "@/components/login";
import { isAuthenticated, loginOptions } from "@/lib/auth";
import { entriesTagged } from "@/lib/journal";
import { displayDate } from "@/components/widgets/date-utils";

export default async function TagPage({ params }: { params: Promise<{ tag: string }> }) {
  if (!await isAuthenticated()) return <Login {...loginOptions()} />;
  const encodedTag = (await params).tag;
  let decodedTag = encodedTag;
  try { decodedTag = decodeURIComponent(encodedTag); } catch { /* Treat malformed escapes as a literal tag. */ }
  const tag = decodedTag.normalize("NFC").replace(/^#/, "");
  const entries = entriesTagged(tag);
  return <main className="tag-page">
    <header className="tag-page-header">
      <div><p className="eyebrow">JOURNAL TAG</p><h1>#{tag}</h1><p>{entries.length} {entries.length === 1 ? "entry" : "entries"}</p></div>
      <Link href="/">Back to journal</Link>
    </header>
    {entries.length > 0 ? <div className="tag-entry-list">
      {entries.map((entry) => <Link className="tag-entry-card" href={`/?date=${entry.date}`} key={entry.date}>
        <span className="tag-entry-date">{displayDate(entry.date)}</span>
        <strong>{entry.excerpt || "A quiet page."}</strong>
        <small>{entry.words} {entry.words === 1 ? "word" : "words"} <b>Open entry →</b></small>
      </Link>)}
    </div> : <section className="tag-empty"><h2>No matching entries</h2><p>This tag may have been renamed or removed.</p></section>}
  </main>;
}
