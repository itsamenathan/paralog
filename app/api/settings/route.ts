import { guard } from "@/lib/request";
import { allSettings, saveSettings } from "@/lib/settings";
export const GET = guard("api", () => Response.json(allSettings()));
export const PUT = guard("api", async (request) => {
  try {
    return Response.json(saveSettings(await request.json()));
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Invalid settings" }, { status: 400 }); }
});
