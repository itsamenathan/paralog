import { markdownBody } from "./front-matter.ts";

// The one definition of how much an Entry holds of the owner's own writing: the
// body after the Entry properties, minus any line that also appears in the
// Template the Entry started from. A Day is a Written day only when this is
// above zero. Lines are compared trimmed and blank lines are ignored, so the
// owner's own words survive wherever they sit among the Template's lines.
export function templateLineSet(template: string | null | undefined) {
  const lines = markdownBody(template ?? "").split(/\r?\n/).map((line) => line.trim());
  return new Set(lines.filter(Boolean));
}

export function ownWordCount(markdown: string, template: string | null | undefined = "") {
  const templateLines = templateLineSet(template);
  let words = 0;
  for (const line of markdownBody(markdown).split(/\r?\n/)) {
    const text = line.trim();
    if (!text || templateLines.has(text)) continue;
    words += text.split(/\s+/).length;
  }
  return words;
}
