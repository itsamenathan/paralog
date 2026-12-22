// What is in an Entry's text: Mentions, fenced code, and the outline. This is
// the one definition. Search, the Tag/Person index, attachment references, the
// Entry outline, the remark plugin and editor autocomplete all read it. The
// Live Preview parser decides its own syntax and is not part of this.
import { markdownBody, propertyBlock } from "./front-matter.ts";

export type Mention = {
  kind: "tag" | "person";
  label: string;
  from: number;
  to: number;
};

// A Mention is `#name` or `@name` after whitespace, an opening bracket or
// quote, or sentence punctuation, so `mail@example.com` is not one.
const boundary = String.raw`(^|[\s([{"'.,!?;:>])`;
const nameCharacter = String.raw`[\p{L}\p{N}_-]`;
const mentionPattern = new RegExp(`${boundary}([#@])([\\p{L}\\p{N}]${nameCharacter}*)`, "gu");
const mentionBeingTypedPattern = new RegExp(`${boundary}([#@])(${nameCharacter}*)$`, "u");

// The page listing the Entries that carry a Mention.
export function mentionHref(kind: Mention["kind"], label: string) {
  return `/${kind === "tag" ? "tags" : "people"}/${encodeURIComponent(label.normalize("NFC").toLocaleLowerCase())}`;
}

export function mentions(value: string): Mention[] {
  return [...value.matchAll(mentionPattern)].map((match) => {
    const from = (match.index ?? 0) + match[1].length;
    return {
      kind: match[2] === "#" ? "tag" : "person",
      label: match[3],
      from,
      to: from + match[3].length + 1,
    };
  });
}

// The Mention under the cursor, given the text of the line before it. The name
// may still be empty or partial.
export function mentionBeingTyped(beforeCursor: string): { kind: Mention["kind"]; query: string } | null {
  const match = beforeCursor.match(mentionBeingTypedPattern);
  return match ? { kind: match[2] === "#" ? "tag" : "person", query: match[3] } : null;
}

const fenceOpening = /^\s*(`{3,}|~{3,})(.*)$/;

// Marks each line that is a code fence or inside one. A fence closes only on a
// line of the same character that is at least as long and has nothing after
// it, so a longer fence can contain a shorter one. An unclosed fence runs to
// the end of the text.
export function fencedCodeLines(lines: string[]): boolean[] {
  let fence: { character: string; length: number } | null = null;
  return lines.map((line) => {
    if (fence) {
      const marker = line.match(/^\s*(`{3,}|~{3,})\s*$/)?.[1];
      if (marker && marker[0] === fence.character && marker.length >= fence.length) fence = null;
      return true;
    }
    const opening = line.match(fenceOpening);
    if (!opening || (opening[1][0] === "`" && opening[2].includes("`"))) return false;
    fence = { character: opening[1][0], length: opening[1].length };
    return true;
  });
}

// Fenced code is blanked line by line, so line numbers are unchanged.
export function withoutFencedCode(content: string) {
  const lines = content.split("\n");
  const fenced = fencedCodeLines(lines);
  return lines.map((line, index) => fenced[index] ? "" : line).join("\n");
}

export function withoutCode(content: string) {
  return withoutFencedCode(content).replace(/`[^`\n]*`/g, "");
}

// The part of an Entry that can carry a Mention: not its front matter, code,
// links, URLs, HTML or comments.
export function mentionableText(content: string) {
  return withoutFencedCode(markdownBody(content))
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<([A-Za-z][\w:-]*)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/!?\[(?:\\.|[^\]\\])*\]\([^)]+\)/g, " ")
    .replace(/!?\[(?:\\.|[^\]\\])*\]\[[^\]]*\]/g, " ")
    .replace(/^\s*\[[^\]\n]+\]:\s*\S+.*$/gm, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/https?:\/\/\S+/g, " ");
}

export function entryOutline(content: string) {
  const lines = content.split("\n");
  const fenced = fencedCodeLines(lines);
  // A `# comment` among the Entry properties is not a heading.
  const properties = propertyBlock(content);
  const bodyLine = properties ? properties.lines.length + 2 : 0;
  return lines.flatMap((line, index) => {
    if (index < bodyLine || fenced[index]) return [];
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    return heading ? [{ line: index + 1, level: heading[1].length, text: heading[2] }] : [];
  });
}
