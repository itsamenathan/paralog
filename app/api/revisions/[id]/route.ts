import { NextResponse } from "next/server";
import { guard, type GuardInput } from "@/lib/request";
import { revisionForDate } from "@/lib/journal";

export const runtime = "nodejs";

export const GET = guard("api", { date: "date" }, async (_request, { query: { date }, route }: GuardInput<{ date: "date" }, RouteContext<"/api/revisions/[id]">>) => {
  const { id: rawId } = await route.params;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: "A valid revision is required." }, { status: 400 });
  const revision = revisionForDate(date, id);
  return revision ? NextResponse.json(revision) : NextResponse.json({ error: "Revision not found." }, { status: 404 });
});
