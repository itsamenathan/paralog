import { MAX_UPLOAD_BYTES, TOO_LARGE } from "@/lib/attachment-upload";
import { guard } from "@/lib/request";
import { saveAttachment } from "@/lib/journal";
export const POST = guard("api", async (request) => {
  const file = (await request.formData()).get("file");
  if (!(file instanceof File) || file.size === 0) return Response.json({ error: "Choose a file to upload." }, { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) return Response.json({ error: TOO_LARGE }, { status: 413 });
  return Response.json(await saveAttachment(file), { status: 201 });
});
