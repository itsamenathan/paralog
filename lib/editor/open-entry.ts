import { history } from "@codemirror/commands";
import { Compartment, Transaction, type EditorState, type TransactionSpec } from "@codemirror/state";
import { externalDocumentChange } from "./commands.ts";

type EditorTarget = { readonly state: EditorState; dispatch(spec: TransactionSpec): void };

const historyCompartment = new Compartment();
// Journaling-friendly undo grouping.
const freshHistory = () => history({ newGroupDelay: 1000 });

// Undo history that belongs to one Entry; `openEntry` starts a new one.
export const entryHistory = () => historyCompartment.of(freshHistory());

// Shows another Day's Entry in the same editor. Undo must never reach back into
// the Day that was open before, or its text would be saved into this one.
export function openEntry(view: EditorTarget, content: string, cursor: number) {
  view.dispatch({ effects: historyCompartment.reconfigure([]) });
  view.dispatch({ changes: externalDocumentChange(view.state.doc.toString(), content), selection: { anchor: cursor } });
  view.dispatch({ effects: historyCompartment.reconfigure(freshHistory()) });
}

// The server's text for an Entry that opened from this device's copy, or empty,
// while it was loading. It is what the Entry opened with, not an edit, so it is
// not undoable. The cursor stays put when the Owner has already started.
export function finishOpeningEntry(view: EditorTarget, content: string, cursor: number | null) {
  view.dispatch({
    changes: externalDocumentChange(view.state.doc.toString(), content),
    ...(cursor === null ? {} : { selection: { anchor: cursor } }),
    annotations: Transaction.addToHistory.of(false),
  });
}
