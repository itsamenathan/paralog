import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { revisionsForDate } from "@/lib/journal";

export const runtime = "nodejs";

export const GET = guard("api", { date: "date" }, (_request, { query: { date } }) => {
  return NextResponse.json({ revisions: revisionsForDate(date) });
});
