import { NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { discoverAttachments } from "@/lib/journal/attachments";
import { syncEntryContentIndex } from "@/lib/journal/content-index";
import { reindexEntries } from "@/lib/journal/discovery";

export const runtime = "nodejs";

export async function POST() {
  if (!await isAuthenticated()) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const startedAt = performance.now();
  // An explicit reindex is one of the few times the data directory is scanned for dated files.
  const entryIndex = reindexEntries();
  const attachmentResult = discoverAttachments();
  const entryResult = syncEntryContentIndex({ force: true });
  return NextResponse.json({
    entriesAdded: entryIndex.added,
    entriesIndexed: entryResult.indexed,
    attachmentsDiscovered: attachmentResult.files,
    staleEntriesRemoved: entryIndex.removed,
    staleContentIndexesRemoved: entryResult.removed,
    staleAttachmentsRemoved: attachmentResult.removed,
    durationMs: Math.round(performance.now() - startedAt),
  });
}
