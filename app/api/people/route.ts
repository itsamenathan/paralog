import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { people } from "@/lib/journal";

export const runtime = "nodejs";

export const GET = guard("api", () => NextResponse.json({ people: people() }));
