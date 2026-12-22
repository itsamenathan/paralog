import { guard, type GuardInput } from "@/lib/request";
import { revisionForDate } from "@/lib/journal";

export const GET = guard("api", { date: "date" }, (_request, { query: { date }, route }: GuardInput<{ date: "date" }, { params: { id: string } }>) => {
  const { id: rawId } = route.params;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id) || id < 1) return Response.json({ error: "A valid revision is required." }, { status: 400 });
  const revision = revisionForDate(date, id);
  return revision ? Response.json(revision) : Response.json({ error: "Revision not found." }, { status: 404 });
});
