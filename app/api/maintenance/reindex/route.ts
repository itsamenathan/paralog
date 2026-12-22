import { guard } from "@/lib/request";
import { discoverAttachments } from "@/lib/journal/attachments";
import { rebuildEntryContent } from "@/lib/journal/entry-index";
import { reindexEntries } from "@/lib/journal/discovery";

export const POST = guard("api", () => {
  const startedAt = performance.now();
  // An explicit reindex is one of the few times the data directory is scanned for dated files.
  const entryIndex = reindexEntries();
  const attachmentResult = discoverAttachments();
  const entryResult = rebuildEntryContent({ force: true });
  return Response.json({
    entriesAdded: entryIndex.added,
    entriesIndexed: entryResult.indexed,
    attachmentsDiscovered: attachmentResult.files,
    staleEntriesRemoved: entryIndex.removed,
    staleContentIndexesRemoved: entryResult.removed,
    staleAttachmentsRemoved: attachmentResult.removed,
    durationMs: Math.round(performance.now() - startedAt),
  });
});
