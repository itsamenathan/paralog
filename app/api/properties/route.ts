import { guard } from "@/lib/request";
import { usedPropertyNames } from "@/lib/journal";

export const GET = guard("api", () => Response.json({ properties: usedPropertyNames() }));
