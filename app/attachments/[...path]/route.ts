import { guard, type GuardInput } from "@/lib/request";
import { attachmentFileResponse } from "@/lib/journal/attachment-response";

const respond = guard("file", (request, { route }: GuardInput<{}, { params: { path: string } }>) => {
  return attachmentFileResponse(request, `attachments/${route.params.path}`);
});

export const GET = respond;
export const HEAD = respond;
