import { isAuthenticated } from "@/lib/auth";
import { createGuard } from "@/lib/request/guard";

export { invalidInput, isDate, isMonth, unauthorized } from "@/lib/request/guard";
export type { GuardInput, RequestKind } from "@/lib/request/guard";

// Wrap every route handler in this (the sign-in routes under app/api/auth are
// the only exception):
//   export const GET = guard("api", { date: "date" }, (request, { query }) => ...);
// A request without a valid session gets the unauthorized response for its
// kind, and an invalid `date`/`month` gets one 400 per kind, before the handler runs.
export const guard = createGuard(isAuthenticated);
