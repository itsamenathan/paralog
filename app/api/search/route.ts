import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { searchEntries } from "@/lib/journal";

export const runtime = "nodejs";

export const GET = guard("api", (request) => {
  const query = request.nextUrl.searchParams.get("q")?.trim() || "";
  if (!query) return NextResponse.json({ results: [] });
  if (query.length > 120) return NextResponse.json({ error: "Search queries can be up to 120 characters." }, { status: 400 });
  return NextResponse.json({ results: searchEntries(query) });
});
