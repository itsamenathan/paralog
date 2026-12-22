import type { Memory } from "../memory.ts";
import { ownWordCount } from "../own-words.ts";

export type Entry = {
  content: string;
  exists: boolean;
  // The server copy this content was written on top of; saves send it back so
  // the server can refuse to replace writing this device has never seen.
  version?: string;
  previousYears: string[];
  memories: Memory[];
  template: string;
  // The Template this Entry is measured against for what counts as the owner's
  // own writing. Absent on copies cached before it existed.
  startingTemplate?: string;
};

// `sent` is the text of a save that left this device without an answer yet. If
// the page closed before the reply, a server copy matching it is this device's
// own save, not writing from somewhere else. `sentEarlier` holds the unanswered
// saves before that one: writing can be sent again before the server's copy of
// the earlier save has been seen.
export type Unanswered = { sent?: string; sentEarlier?: string[] };
export type CachedEntry = Entry & Unanswered & { pending: boolean; updatedAt: string };

export type SaveState = "saved" | "saving" | "unsaved" | "offline" | "signed-out";

export const EMPTY_ENTRY: Entry = {
  content: "",
  exists: false,
  previousYears: [],
  memories: [],
  template: "",
};

// A copy that came with a refused save: text in a file that is at this Day's
// place on disk but was never brought into the journal.
export const isLooseFile = (entry: Entry) => !entry.exists && entry.content !== "";

// Same answer as the server for the same content, so the calendar agrees online and off.
export const entryOwnWords = (entry: Entry, content: string) => ownWordCount(content, entry.startingTemplate ?? entry.template);
