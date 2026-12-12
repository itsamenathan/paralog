// Entries are stored with a trailing newline. Comparing two copies of an Entry
// through this tells a real difference from the newline a save adds.
export const storedMarkdown = (content: string) => content.endsWith("\n") ? content : `${content}\n`;
