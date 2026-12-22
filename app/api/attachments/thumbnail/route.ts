import fs from "node:fs";
import { guard } from "@/lib/request";
import { attachmentThumbnail } from "@/lib/journal/attachments";

export const GET = guard("file", async (request) => {
  const thumbnail = await attachmentThumbnail(new URL(request.url).searchParams.get("path") || "");
  if (!thumbnail) return new Response("Not found", { status: 404 });
  if (request.headers.get("if-none-match") === thumbnail.etag) return new Response(null, { status: 304, headers: { ETag: thumbnail.etag } });
  return new Response(fs.readFileSync(thumbnail.path), { headers: {
    "Cache-Control": "private, max-age=0, must-revalidate", "Content-Type": "image/webp", ETag: thumbnail.etag, "X-Content-Type-Options": "nosniff",
  } });
});
