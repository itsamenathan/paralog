import { DATE_PATTERN } from "./iso-date.ts";
// Build identity, inlined by next.config.ts at build time. The Docker image receives these
// as build arguments (no .git inside the image); local builds read them from git.
const REPOSITORY_URL = "https://github.com/itsamenathan/paralog";

export type BuildInfo = { date: string; shortSha: string; commitUrl: string };

export function buildInfo(sha = process.env.NEXT_PUBLIC_BUILD_SHA, date = process.env.NEXT_PUBLIC_BUILD_DATE): BuildInfo | null {
  if (!sha || !/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  return {
    date: DATE_PATTERN.test(date ?? "") ? date! : "",
    shortSha: sha.slice(0, 7),
    commitUrl: `${REPOSITORY_URL}/commit/${sha}`,
  };
}
