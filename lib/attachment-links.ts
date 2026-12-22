// How an Entry links to an Attachment: writing the link, and finding the ones
// an Entry holds. Deleting an Attachment trusts that whatever is written here is
// found again, so change the two together.
import type { AttachmentSummary } from "./attachment-types.ts";
import { withoutCode } from "./entry-text.ts";

export function normalizeAttachmentPath(value: string) {
  if (!value || value.includes("\0") || value.includes("\\") || value.startsWith("/")) return null;
  if (value.split("/").some((part) => part === ".." || part === "." || !part)) return null;
  if (!value.startsWith("attachments/") || value.includes("/.cache/") || value.endsWith("/.cache")) return null;
  return value;
}

// Parentheses would end a Markdown link early, and encodeURIComponent keeps them.
export function attachmentFileUrl(attachmentPath: string) {
  return `/api/files?path=${encodeURIComponent(attachmentPath).replace(/[()]/g, (character) => character === "(" ? "%28" : "%29")}`;
}

export function attachmentMarkdown(attachment: Pick<AttachmentSummary, "displayName" | "fileUrl" | "kind">) {
  // A backtick could pair with a later one and turn the link into code.
  const label = attachment.displayName.replace(/\s+/g, " ").replace(/([\\\[\]])/g, "\\$1").replaceAll("`", "&#96;");
  return attachment.kind === "image" ? `![${label}](${attachment.fileUrl})` : `[${label}](${attachment.fileUrl})`;
}

export function attachmentPathFromUrl(rawUrl: string) {
  let value = rawUrl.trim();
  if (value.startsWith("<") && value.endsWith(">")) value = value.slice(1, -1);
  try {
    const url = new URL(value, "http://paralog.local");
    if (url.origin !== "http://paralog.local") return null;
    if (url.pathname === "/api/files") value = url.searchParams.get("path") || "";
    else if (url.pathname.startsWith("/attachments/")) value = url.pathname.slice(1);
    else if (value.startsWith("attachments/")) value = value.split(/[?#]/, 1)[0];
    else return null;
    value = decodeURIComponent(value);
  } catch {
    return null;
  }
  return normalizeAttachmentPath(value);
}

// The Attachments an Entry links to, and how often. Only the address is read:
// a label can hold escapes, brackets or an image, and a link missed because of
// its label would let a file still in use be deleted.
export function attachmentReferencesInMarkdown(markdown: string) {
  const content = withoutCode(markdown);
  const counts = new Map<string, number>();
  const add = (url: string | undefined) => {
    if (!url) return;
    const attachmentPath = attachmentPathFromUrl(url);
    if (attachmentPath) counts.set(attachmentPath, (counts.get(attachmentPath) || 0) + 1);
  };
  for (const match of content.matchAll(/\]\(\s*(?:<([^>\n]+)>|((?:[^\s()]|\([^\s()]*\))+))/g)) add(match[1] || match[2]);
  for (const match of content.matchAll(/^\s*\[(?:\\.|[^\]\\\n])+\]:\s*(?:<([^>\n]+)>|(\S+))/gm)) add(match[1] || match[2]);
  return counts;
}
