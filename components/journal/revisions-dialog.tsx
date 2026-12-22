import { useEffect, useState } from "react";
import { useOverlay } from "@/components/use-overlay";
import type { revisionsForDate } from "@/lib/journal/revisions";

async function read<Answer>(url: string): Promise<Answer> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("The server refused");
  return response.json();
}

type RevisionSummary = ReturnType<typeof revisionsForDate>[number];

// The Revisions of one Day. Give it that Day as its key, so another Day starts afresh.
export function RevisionsDialog({ date, onClose, onRestore }: {
  date: string;
  onClose: () => void;
  onRestore: (content: string) => void;
}) {
  const [revisions, setRevisions] = useState<RevisionSummary[] | null>(null);
  const [error, setError] = useState("");
  useOverlay(true, onClose, { modal: true });

  useEffect(() => {
    let closed = false;
    read<{ revisions: RevisionSummary[] }>(`/api/revisions?date=${date}`)
      .then((result) => { if (!closed) setRevisions(result.revisions); })
      .catch(() => { if (!closed) setError("Could not load the revisions. Check your connection and try again."); });
    return () => { closed = true; };
  }, [date]);

  async function restore(id: number) {
    setError("");
    try {
      onRestore((await read<{ content: string }>(`/api/revisions/${id}?date=${date}`)).content);
      onClose();
    } catch {
      setError("Could not restore that revision. Check your connection and try again.");
    }
  }

  return <div className="modal-backdrop" role="presentation" onClick={onClose}>
    <section className="revisions-panel" role="dialog" aria-modal="true" aria-labelledby="revisions-title" onClick={(event) => event.stopPropagation()}>
      <div className="settings-title"><div><p className="eyebrow">ENTRY</p><h2 id="revisions-title">Revisions</h2></div><button type="button" onClick={onClose} aria-label="Close revisions">×</button></div>
      {error && <p className="attachment-error" role="alert">{error}</p>}
      {!revisions ? !error && <p className="panel-empty">Loading revisions…</p> : revisions.length === 0 ? <p className="panel-empty">No revisions yet. Paralog creates one when saved content changes.</p> : <div className="revision-list">
        {revisions.map((revision, index) => <article key={revision.id}>
          <div className="revision-meta">
            <strong>{new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(revision.createdAt))}</strong>
            <small>{revision.words} {revision.words === 1 ? "word" : "words"}</small>
            <span className="revision-additions">+{revision.diff.additions}</span>
            <span className="revision-deletions">−{revision.diff.deletions}</span>
          </div>
          <details open={index === 0}>
            <summary>View changes</summary>
            <div className="revision-diff" aria-label="Changes made after this revision">
              {revision.diff.lines.map((line, lineIndex) => line.type === "skip"
                ? <div className="diff-skip" key={`${revision.id}-line-${lineIndex}`}>⋯ {line.count} unchanged {line.count === 1 ? "line" : "lines"}</div>
                : <div className={`diff-line diff-${line.type}`} aria-label={`${line.type === "added" ? "Added" : line.type === "removed" ? "Removed" : "Unchanged"}: ${line.text || "blank line"}`} key={`${revision.id}-line-${lineIndex}`}>
                  <span aria-hidden="true">{line.type === "added" ? "+" : line.type === "removed" ? "−" : " "}</span><code>{line.text || " "}</code>
                </div>)}
            </div>
          </details>
          <button type="button" onClick={() => { void restore(revision.id); }}>Restore this revision</button>
        </article>)}
      </div>}
    </section>
  </div>;
}
