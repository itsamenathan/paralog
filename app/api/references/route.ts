import { guard } from "@/lib/request";
import { references } from "@/lib/journal";

export const GET = guard("api", () => Response.json(references()));
