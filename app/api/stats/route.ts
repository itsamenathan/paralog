import { guard } from "@/lib/request";
import { writingStats } from "@/lib/journal";

export const GET = guard("api", { month: "month", today: "date?" }, (_request, { query: { month, today } }) => Response.json(writingStats(month, today)));
