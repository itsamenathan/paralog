import { guard } from "@/lib/request";
import { people } from "@/lib/journal";

export const GET = guard("api", () => Response.json({ people: people() }));
