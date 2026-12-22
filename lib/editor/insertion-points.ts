import { EditorView } from "@codemirror/view";
import type { ChangeDesc } from "@codemirror/state";

export type InsertionPoint = { position: number };

// Places in the text that something will be inserted at later, such as where a
// file was dropped. They move with the text as it is edited in the meantime.
export function insertionPoints() {
  const held = new Set<InsertionPoint>();
  const move = (changes: ChangeDesc) => {
    for (const point of held) point.position = changes.mapPos(point.position, -1);
  };
  return {
    extension: EditorView.updateListener.of((update) => { if (update.docChanged) move(update.changes); }),
    move,
    hold(position: number): InsertionPoint {
      const point = { position };
      held.add(point);
      return point;
    },
    release: (point: InsertionPoint) => { held.delete(point); },
  };
}
