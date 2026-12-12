import { markdownBody } from "./front-matter.ts";

// The one way Markdown becomes plain text for showing or searching: Entry
// properties dropped, images removed, links reduced to their text, and heading,
// quote, list and emphasis markers stripped.
export function plainText(content: string) {
  return markdownBody(content)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[#>*_`~-]+/gm, " ")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// An Entry excerpt: 180 characters of plain text. Tag and person pages show
// more of each Entry and pass a longer length.
export const ENTRY_EXCERPT_LENGTH = 180;

export function entryExcerpt(content: string, length = ENTRY_EXCERPT_LENGTH) {
  return plainText(content).slice(0, length);
}
