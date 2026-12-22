import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { saveAttachment } from "@/lib/journal";
export const runtime = "nodejs";
export const POST = guard("api", async (request) => {
  const file = (await request.formData()).get("file");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });
  if (file.size > 25 * 1024 * 1024) return NextResponse.json({ error: "Files must be 25 MB or smaller." }, { status: 413 });
  return NextResponse.json(await saveAttachment(file), { status: 201 });
});
