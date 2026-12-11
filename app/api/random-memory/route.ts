import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { randomMemory } from "@/lib/journal";
import type { RandomMemoryScope } from "@/lib/journal-insight-types";

export const runtime = "nodejs";

export const GET = guard("api", { date: "date" }, (request, { query: { date } }) => {
  const scope = request.nextUrl.searchParams.get("scope");
  if (!scope || !(["all", "month", "season"] as string[]).includes(scope)) return NextResponse.json({ error: "A valid scope is required." }, { status: 400 });
  return NextResponse.json({ memory: randomMemory(date, scope as RandomMemoryScope) });
});
