import { and, desc, eq } from "drizzle-orm";
import fs from "node:fs";
import { db } from "@/lib/db";
import { revisions } from "@/lib/db/schema";
import { ownWordCount } from "@/lib/own-words";
import { startingTemplateFor } from "./entries";
import { currentEntryPath } from "./paths";
import { revisionChanges } from "./revision-diff";

export function revisionsForDate(date: string) {
  const stored = db().select({ id: revisions.id, content: revisions.content, createdAt: revisions.createdAt }).from(revisions).where(eq(revisions.date, date)).orderBy(desc(revisions.id)).limit(50).all();
  const currentPath = currentEntryPath(date);
  // A Revision is counted against the Template its Entry started from, like the Entry itself.
  const template = startingTemplateFor(date);
  let nextContent = fs.existsSync(currentPath) ? fs.readFileSync(currentPath, "utf8") : "";
  return stored.map((revision) => {
    const diff = revisionChanges(revision.content, nextContent);
    nextContent = revision.content;
    return { id: revision.id, createdAt: revision.createdAt, words: ownWordCount(revision.content, template), diff };
  });
}

export function revisionForDate(date: string, id: number) {
  return db().select({ id: revisions.id, content: revisions.content, createdAt: revisions.createdAt }).from(revisions).where(and(eq(revisions.date, date), eq(revisions.id, id))).get();
}
