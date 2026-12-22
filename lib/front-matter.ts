// Where the Entry properties at the top of an Entry start and end. This is the
// one definition: word counts, search, Live Preview, property icons, the cursor
// and Add location all ask here, so none can take properties for prose.

// `---` alone on a line; editors and exports leave spaces after it, and a file
// can begin with a byte order mark.
const opening = /^\uFEFF?---[^\S\n]*$/;
const closing = /^---[^\S\n]*$/;

// The number of the line that closes the block, or 0 when there is none. Reads
// lines one at a time, from 1, so an editor document need not be flattened.
export function propertiesEndLine(lineCount: number, line: (number: number) => string) {
  if (lineCount < 2 || !opening.test(line(1))) return 0;
  for (let number = 2; number <= lineCount; number += 1) if (closing.test(line(number))) return number;
  return 0;
}

// The lines between the markers, and the offset where the prose begins.
export function propertyBlock(markdown: string) {
  if (!markdown.startsWith("---") && !markdown.startsWith("\uFEFF---")) return null;
  const lines = markdown.split("\n");
  const end = propertiesEndLine(lines.length, (number) => lines[number - 1]);
  if (!end) return null;
  const block = lines.slice(0, end).join("\n");
  return { lines: lines.slice(1, end - 1).map((line) => line.replace(/\r$/, "")), bodyFrom: Math.min(markdown.length, block.length + 1) };
}

function yamlLocationValue(location: string) {
  // Most reverse-geocoded labels are safe, readable YAML plain scalars. Quote
  // the exceptional values that YAML could otherwise interpret as syntax or a
  // non-string value.
  const requiresQuotes = !location
    || location.trim() !== location
    || /[\r\n\t]/.test(location)
    || /(^|\s)#/.test(location)
    || /:\s/.test(location)
    || /^[!&*{}\[\],#|>@`%]|^[-?:]\s/.test(location)
    || /^(?:null|~|true|false|yes|no|on|off)$/i.test(location);
  return requiresQuotes ? JSON.stringify(location) : location;
}

export function markdownBody(markdown: string) {
  return markdown.slice(propertyBlock(markdown)?.bodyFrom ?? 0);
}

export function setLocationFrontMatter(markdown: string, location: string) {
  const value = `location: ${yamlLocationValue(location)}`;
  const block = propertyBlock(markdown);
  if (!block) {
    if (opening.test(markdown.split("\n", 1)[0])) throw new Error("The entry has an unclosed YAML front matter block.");
    return `---\n${value}\n---\n\n${markdown}`;
  }

  const { lines } = block;
  const index = lines.findIndex((line) => /^location\s*:/.test(line));
  if (index === -1) lines.push(value);
  else {
    let end = index + 1;
    while (end < lines.length && (lines[end].trim() === "" || /^\s/.test(lines[end]))) end += 1;
    lines.splice(index, end - index, value);
  }
  const updated = lines.join("\n");
  return `---\n${updated}\n---\n${markdown.slice(block.bodyFrom)}`;
}
