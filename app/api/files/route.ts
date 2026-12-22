import { guard } from "@/lib/request";
import { attachmentFileResponse } from "@/lib/journal/attachment-response";
const respond = guard("file", (request) => attachmentFileResponse(request, new URL(request.url).searchParams.get("path") || ""));

export const GET = respond;
export const HEAD = respond;
