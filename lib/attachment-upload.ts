import type { AttachmentSummary } from "./attachment-types.ts";

// The server's limit, checked before sending so a long video is refused at once.
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const TOO_LARGE = "Files must be 25 MB or smaller.";

const AT_ONCE = 3;

export type RefusedUpload = { name: string; reason: string };
export type UploadResult = { uploaded: AttachmentSummary[]; refused: RefusedUpload[] };

async function upload(file: File, request: typeof fetch): Promise<AttachmentSummary | RefusedUpload> {
  const refused = (reason: string) => ({ name: file.name, reason });
  if (file.size > MAX_UPLOAD_BYTES) return refused(TOO_LARGE);
  const data = new FormData();
  data.append("file", file);
  try {
    const response = await request("/api/uploads", { method: "POST", body: data });
    if (response.ok) return await response.json() as AttachmentSummary;
    if (response.status === 401) return refused("Sign in again to upload.");
    // A proxy in front of the journal can refuse a file with a page of its own.
    const { error } = await response.json().catch(() => ({})) as { error?: unknown };
    return refused(typeof error === "string" ? error : "The server refused it.");
  } catch {
    return refused("The server can’t be reached.");
  }
}

// Uploads files as Attachments. One that fails never costs the others, and both
// lists keep the order the files were given in.
export async function uploadAttachments(files: File[], { fetch: request = fetch, onSettled }: { fetch?: typeof fetch; onSettled?: (file: File) => void } = {}): Promise<UploadResult> {
  const results: (AttachmentSummary | RefusedUpload)[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, files.length) }, async () => {
    while (next < files.length) {
      const index = next++;
      results[index] = await upload(files[index], request);
      onSettled?.(files[index]);
    }
  }));
  return {
    uploaded: results.filter((result): result is AttachmentSummary => !("reason" in result)),
    refused: results.filter((result): result is RefusedUpload => "reason" in result),
  };
}

// What to tell the Owner about the files that were not uploaded; "" when all were.
export function refusedMessage(refused: RefusedUpload[]) {
  if (refused.length === 0) return "";
  const reasons = [...new Set(refused.map(({ reason }) => reason))];
  if (refused.length === 1) return `${refused[0].name} was not uploaded. ${reasons[0]}`;
  if (reasons.length === 1) return `${refused.length} files were not uploaded. ${reasons[0]}`;
  return `${refused.length} files were not uploaded. ${refused.map(({ name, reason }) => `${name}: ${reason}`).join(" ")}`;
}
