import type { Memory } from "../../components/widgets/types.ts";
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
// own save, not writing from somewhere else.
export type CachedEntry = Entry & { pending: boolean; updatedAt: string; sent?: string };

export type SaveState = "saved" | "saving" | "unsaved" | "offline" | "signed-out";

export const EMPTY_ENTRY: Entry = {
  content: "",
  exists: false,
  previousYears: [],
  memories: [],
  template: "",
};

// Same answer as the server for the same content, so the calendar agrees online and off.
export const entryOwnWords = (entry: Entry, content: string) => ownWordCount(content, entry.startingTemplate ?? entry.template);
