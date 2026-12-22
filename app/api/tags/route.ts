import { guard } from "@/lib/request";
import { tags } from "@/lib/journal";

export const GET = guard("api", () => Response.json({ tags: tags() }));
