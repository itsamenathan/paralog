import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { references } from "@/lib/journal";

export const runtime = "nodejs";

export const GET = guard("api", () => NextResponse.json(references()));
