import fs from "node:fs";
import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { attachmentThumbnail } from "@/lib/journal/attachments";

export const runtime = "nodejs";

export const GET = guard("file", async (request) => {
  const thumbnail = await attachmentThumbnail(request.nextUrl.searchParams.get("path") || "");
  if (!thumbnail) return new NextResponse("Not found", { status: 404 });
  if (request.headers.get("if-none-match") === thumbnail.etag) return new NextResponse(null, { status: 304, headers: { ETag: thumbnail.etag } });
  return new NextResponse(fs.readFileSync(thumbnail.path), { headers: {
    "Cache-Control": "private, max-age=0, must-revalidate", "Content-Type": "image/webp", ETag: thumbnail.etag, "X-Content-Type-Options": "nosniff",
  } });
});
