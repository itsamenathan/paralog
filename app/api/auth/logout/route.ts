import { publicRoute } from "@/lib/request";
import { signOut } from "@/lib/auth";
export const POST = publicRoute(async () => { await signOut(); return Response.json({ ok: true }); });
