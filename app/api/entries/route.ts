import { NextResponse } from "next/server";
import { getEntry, saveEntry } from "@/lib/journal";
import { guard } from "@/lib/request";
import { publishEntryChange } from "@/lib/entry-events";

export const runtime = "nodejs";

export const GET = guard("api", { date: "date" }, (_request, { query: { date } }) => NextResponse.json(getEntry(date)));

export const PUT = guard("api", { date: "date" }, async (request, { query: { date } }) => {
  const body = await request.json();
  if (typeof body.content !== "string") return NextResponse.json({ error: "Content must be text." }, { status: 400 });
  if (body.baseVersion !== undefined && typeof body.baseVersion !== "string") return NextResponse.json({ error: "Base version must be text." }, { status: 400 });
  const result = saveEntry(date, body.content, body.baseVersion);
  // The current copy travels with the refusal so the writer can choose between them.
  if (!result.saved) return NextResponse.json({ error: "This entry changed since it was opened.", conflict: true, entry: getEntry(date) }, { status: 409 });
  publishEntryChange(date);
  return NextResponse.json(result);
});
