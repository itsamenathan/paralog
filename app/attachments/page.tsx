import { DATE_PATTERN } from "@/lib/iso-date";
import Login from "@/components/login";
import { AttachmentLibrary } from "@/components/attachments/attachment-library";
import { isAuthenticated, loginOptions } from "@/lib/auth";

export default async function AttachmentsPage({ searchParams }: { searchParams: Promise<{ entry?: string }> }) {
  if (!await isAuthenticated()) return <Login {...loginOptions()} />;
  const entry = (await searchParams).entry || "";
  return <AttachmentLibrary initialEntry={DATE_PATTERN.test(entry) ? entry : ""} />;
}
