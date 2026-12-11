import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { writingStats } from "@/lib/journal";

export const runtime = "nodejs";

export const GET = guard("api", { month: "month", today: "date?" }, (_request, { query: { month, today } }) => NextResponse.json(writingStats(month, today)));
