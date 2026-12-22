import { guard } from "@/lib/request";
import { AttachmentDeleteError, deleteAttachment, listAttachments, type AttachmentQuery } from "@/lib/journal/attachments";

const KINDS = new Set(["all", "image", "document"]);
const STATUSES = new Set(["all", "linked", "unlinked", "missing"]);
const SORTS = new Set(["added-desc", "added-asc", "name-asc", "size-desc"]);

export const GET = guard("api", { entry: "date?", from: "date?", to: "date?" }, (request, { query: { entry, from, to } }) => {
  const params = new URL(request.url).searchParams;
  const q = params.get("q")?.trim() || "";
  const kind = params.get("kind") || "all";
  const status = params.get("status") || "all";
  const sort = params.get("sort") || "added-desc";
  if (q.length > 120) return Response.json({ error: "Search queries can be up to 120 characters." }, { status: 400 });
  if (!KINDS.has(kind) || !STATUSES.has(status) || !SORTS.has(sort)) return Response.json({ error: "Invalid attachment filter." }, { status: 400 });
  const rawLimit = Number(params.get("limit") || 48);
  const query: AttachmentQuery = {
    q, kind: kind as AttachmentQuery["kind"], status: status as AttachmentQuery["status"], sort: sort as AttachmentQuery["sort"],
    entry, from, to, cursor: params.get("cursor") || undefined, limit: Number.isFinite(rawLimit) ? rawLimit : 48,
  };
  return Response.json(listAttachments(query));
});

export const DELETE = guard("api", async (request) => {
  let body: { path?: unknown; acknowledgeRevisionReferences?: unknown };
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid JSON body." }, { status: 400 }); }
  if (typeof body.path !== "string" || (body.acknowledgeRevisionReferences !== undefined && typeof body.acknowledgeRevisionReferences !== "boolean")) {
    return Response.json({ error: "A valid attachment path is required." }, { status: 400 });
  }
  try {
    return Response.json(deleteAttachment(body.path, body.acknowledgeRevisionReferences === true));
  } catch (error) {
    if (!(error instanceof AttachmentDeleteError)) throw error;
    if (error.code === "invalid") return Response.json({ error: "Invalid attachment path.", code: error.code }, { status: 400 });
    if (error.code === "not_found") return Response.json({ error: "Attachment not found.", code: error.code }, { status: 404 });
    if (error.code === "referenced") return Response.json({ error: "Remove this attachment from its journal entries before deleting it.", code: error.code, ...error.details }, { status: 409 });
    return Response.json({ error: "Older revisions still reference this attachment.", code: error.code, ...error.details }, { status: 409 });
  }
});
