import { guard } from "@/lib/request";
import { attachmentFileResponse } from "@/lib/journal/attachment-response";
export const runtime = "nodejs";
const respond = guard("file", (request) => attachmentFileResponse(request, request.nextUrl.searchParams.get("path") || ""));

export const GET = respond;
export const HEAD = respond;
