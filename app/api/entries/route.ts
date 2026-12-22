import { getEntry, saveEntry } from "@/lib/journal";
import { guard } from "@/lib/request";

export const GET = guard("api", { date: "date" }, (_request, { query: { date } }) => Response.json(getEntry(date)));

export const PUT = guard("api", { date: "date" }, async (request, { query: { date } }) => {
  const body = await request.json().catch(() => null);
  if (typeof body?.content !== "string") return Response.json({ error: "Content must be text." }, { status: 400 });
  if (body.baseVersion !== undefined && typeof body.baseVersion !== "string") return Response.json({ error: "Base version must be text." }, { status: 400 });
  const result = saveEntry(date, body.content, body.baseVersion);
  // The current copy travels with the refusal so the writer can choose between
  // them. It has `exists: false` when the file is not an Entry (see saveEntry).
  if (!result.saved) return Response.json({ error: "This entry changed since it was opened.", conflict: true, entry: { ...getEntry(date), ...result.current } }, { status: 409 });
  return Response.json(result);
});
