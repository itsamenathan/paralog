import { NextResponse } from "next/server";
import { entriesForMonth } from "@/lib/journal";
import { guard } from "@/lib/request";

export const runtime = "nodejs";

export const GET = guard("api", { month: "month" }, (_request, { query: { month } }) => {
  const entries = entriesForMonth(month);
  return NextResponse.json({ dates: entries.map((entry) => entry.date), entries });
});
