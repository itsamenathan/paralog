import { EditorSelection, type EditorState, type SelectionRange, type TransactionSpec } from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import type { EditorView } from "@codemirror/view";

// Inline formatting the writer can toggle: the syntax node that holds it, the
// node that marks its edges, and the marker a new span is written with.
export const inlineMarkup = {
  bold: { node: "StrongEmphasis", mark: "EmphasisMark", marker: "**" },
  italic: { node: "Emphasis", mark: "EmphasisMark", marker: "*" },
  code: { node: "InlineCode", mark: "CodeMark", marker: "`" },
} as const;

export type InlineMarkup = keyof typeof inlineMarkup;

function treeFor(state: EditorState) {
  // A just loaded Entry may not be parsed yet; a toggle must see the span it is in.
  return ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
}

// The innermost node called `name` that holds the whole range, looking from
// either side so a cursor resting just inside a closing marker still counts.
function enclosing(state: EditorState, range: SelectionRange, name: string) {
  const tree = treeFor(state);
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(range.from, side); node; node = node.parent) {
      if (node.name === name && node.from <= range.from && node.to >= range.to) return node;
    }
  }
  return null;
}

function childRanges(node: SyntaxNode, name: string) {
  const ranges: { from: number; to: number }[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === name) ranges.push({ from: child.from, to: child.to });
  }
  return ranges;
}

// Bold, italic or code on and off, the way Obsidian's shortcuts work: inside the
// formatting, the markers come off; around a selection, they go on and the text
// stays selected; at a bare cursor, an empty pair is written to type into.
export function toggleInlineMarkupSpec(state: EditorState, kind: InlineMarkup): TransactionSpec {
  const { node: nodeName, mark, marker } = inlineMarkup[kind];
  return {
    ...state.changeByRange((range) => {
      const node = enclosing(state, range, nodeName);
      const marks = node ? childRanges(node, mark) : [];
      if (node && marks.length >= 2) {
        const open = marks[0];
        const close = marks.at(-1)!;
        const changes = state.changes([{ from: open.from, to: open.to }, { from: close.from, to: close.to }]);
        return { changes, range: EditorSelection.range(changes.mapPos(range.anchor, 1), changes.mapPos(range.head, 1)) };
      }
      // An empty pair is not parsed as formatting, so it is recognised by its text.
      if (range.empty && state.sliceDoc(range.from - marker.length, range.from + marker.length) === marker + marker) {
        return {
          changes: { from: range.from - marker.length, to: range.from + marker.length },
          range: EditorSelection.cursor(range.from - marker.length),
        };
      }
      return {
        changes: [{ from: range.from, insert: marker }, { from: range.to, insert: marker }],
        range: EditorSelection.range(range.from + marker.length, range.to + marker.length),
      };
    }),
    scrollIntoView: true,
    userEvent: "input.format",
  };
}

const bareUrl = /^(?:https?:\/\/|mailto:)\S+$/i;

// Ctrl/Cmd+K: inside a link, unlink it and keep its text; around selected text,
// link it and leave the cursor where the address goes; around a selected
// address, link it and leave the cursor where the text goes.
export function toggleLinkSpec(state: EditorState): TransactionSpec {
  return {
    ...state.changeByRange((range) => {
      const link = enclosing(state, range, "Link");
      const marks = link ? childRanges(link, "LinkMark") : [];
      if (link && marks.length >= 2) {
        const label = state.sliceDoc(marks[0].to, marks[1].from);
        const changes = state.changes({ from: link.from, to: link.to, insert: label });
        const clamp = (position: number) => Math.max(link.from, Math.min(link.from + label.length, position - marks[0].to + link.from));
        return { changes, range: EditorSelection.range(clamp(range.anchor), clamp(range.head)) };
      }
      const selected = state.sliceDoc(range.from, range.to);
      if (bareUrl.test(selected)) {
        return {
          changes: { from: range.from, to: range.to, insert: `[](${selected})` },
          range: EditorSelection.cursor(range.from + 1),
        };
      }
      return {
        changes: { from: range.from, to: range.to, insert: `[${selected}]()` },
        range: range.empty ? EditorSelection.cursor(range.from + 1) : EditorSelection.cursor(range.from + selected.length + 3),
      };
    }),
    scrollIntoView: true,
    userEvent: "input.format",
  };
}

// Characters that wrap selected text instead of replacing it, so selecting a
// word and typing * twice makes it bold. Brackets and quotes already do this.
const wrappingCharacters = new Set(["*", "_", "~", "`"]);

export function wrapSelectionSpec(state: EditorState, text: string): TransactionSpec | null {
  if (!wrappingCharacters.has(text) || state.selection.ranges.some((range) => range.empty)) return null;
  return {
    ...state.changeByRange((range) => ({
      changes: [{ from: range.from, insert: text }, { from: range.to, insert: text }],
      range: EditorSelection.range(range.anchor + text.length, range.head + text.length),
    })),
    scrollIntoView: true,
    userEvent: "input.type",
  };
}

export const toggleInlineMarkup = (kind: InlineMarkup) => (view: EditorView) => {
  view.dispatch(toggleInlineMarkupSpec(view.state, kind));
  return true;
};

export const toggleLink = (view: EditorView) => {
  view.dispatch(toggleLinkSpec(view.state));
  return true;
};

export function wrapSelectionOnInput(view: EditorView, _from: number, _to: number, text: string) {
  if (view.composing) return false;
  const spec = wrapSelectionSpec(view.state, text);
  if (!spec) return false;
  view.dispatch(spec);
  return true;
}
