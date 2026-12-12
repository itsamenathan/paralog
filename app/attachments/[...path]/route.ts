import { guard, type GuardInput } from "@/lib/request";
import { attachmentFileResponse } from "@/lib/journal/attachment-response";

export const runtime = "nodejs";

const respond = guard("file", async (request, { route }: GuardInput<{}, { params: Promise<{ path: string[] }> }>) => {
  const segments = (await route.params).path;
  return attachmentFileResponse(request, `attachments/${segments.join("/")}`);
});

export const GET = respond;
export const HEAD = respond;
