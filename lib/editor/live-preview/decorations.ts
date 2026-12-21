import type { Extension, Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { propertyIconName } from "../../property-icons.ts";
import { propertyIconConfig } from "./property-icons.ts";
import { collectLivePreviewNodes, frontMatterEndLine, type LivePreviewNode, type PreviewRange } from "./syntax.ts";
import { ImageWidget, ListGutterWidget, PropertyIconWidget, type ListGutterMarker } from "./widgets.ts";

type DecorationResult = { decorations: DecorationSet; atomic: DecorationSet };

export function addNonOverlappingPreviewRange(
  ranges: PreviewRange[],
  candidate: PreviewRange,
) {
  if (
    candidate.to <= candidate.from
    || ranges.some((range) => candidate.from < range.to && candidate.to > range.from)
  ) return false;
  ranges.push(candidate);
  return true;
}

function validNavigationHref(href: string) {
  return /^(https?:\/\/|mailto:|\/|#)/i.test(href);
}

function navigationAttributes(href: string) {
  return {
    href,
    ...(/^https?:\/\//i.test(href) ? { target: "_blank", rel: "noreferrer" } : {}),
  };
}

// Formatting that belongs to a whole line: its markers show while the cursor is
// anywhere on that line. Everything else is inline and shows its markers only
// while the selection touches it, as Obsidian does, so typing in a long
// paragraph does not turn every bold word and link in it back into Markdown.
const lineKinds = new Set<LivePreviewNode["kind"]>(["heading", "quote", "list-marker", "task", "code-block", "metadata"]);

function fullRange(node: LivePreviewNode): PreviewRange {
  if (node.attributes?.fullFrom !== undefined) return { from: Number(node.attributes.fullFrom), to: Number(node.attributes.fullTo) };
  const markers = node.markerRanges ?? [];
  return {
    from: Math.min(node.from, ...markers.map((marker) => marker.from)),
    to: Math.max(node.to, ...markers.map((marker) => marker.to)),
  };
}

// Each column of indentation before a list marker, and the room each kind of
// marker takes. Fixed widths let a list line hang its wrapped rows under its
// text, whether the marker is drawn or shown as Markdown.
const LIST_INDENT_EM = 0.75;
const BULLET_EM = 1.4;
const TASK_EM = 1.4;

function indentColumns(whitespace: string) {
  let columns = 0;
  for (const character of whitespace) columns += character === "\t" ? 4 - (columns % 4) : 1;
  return columns;
}

// The span a list line's gutter covers (its leading indentation and marker), how
// wide it is, and what it shows.
function listGutter(view: EditorView, node: LivePreviewNode) {
  const line = view.state.doc.lineAt(node.lineFrom);
  const markerFrom = node.from;
  const markerTo = node.to;
  const leading = view.state.sliceDoc(line.from, markerFrom);
  // Inside a quote the text before the marker is the quote's own syntax.
  const from = /^\s*$/.test(leading) ? line.from : markerFrom;
  const indent = from === line.from ? indentColumns(leading) * LIST_INDENT_EM : 0;
  let marker: ListGutterMarker;
  let markerWidth: number;
  if (node.kind === "task") {
    marker = { kind: "task", checked: Boolean(node.attributes?.checked), checkboxPosition: Number(node.attributes?.checkboxPosition ?? markerFrom) };
    markerWidth = TASK_EM;
  } else if (node.attributes?.ordered) {
    const label = view.state.sliceDoc(markerFrom, markerTo).trim();
    marker = { kind: "ordered", label };
    markerWidth = Math.max(BULLET_EM, label.length * 0.55 + 0.4);
  } else {
    marker = { kind: "bullet" };
    markerWidth = BULLET_EM;
  }
  const em = (value: number) => `${Number(value.toFixed(2))}em`;
  return { from, to: markerTo, marker, indent: em(indent), width: em(indent + markerWidth) };
}

export function buildLivePreviewDecorations(view: EditorView): DecorationResult {
  const decorations: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const selection = view.state.selection.main;
  const activeLine = view.state.doc.lineAt(selection.head).number;
  const metadataEnd = frontMatterEndLine(view.state);
  const metadataEditing = Boolean(metadataEnd && activeLine <= metadataEnd && (view.hasFocus || !selection.empty));
  const iconConfig = view.state.facet(propertyIconConfig);
  const nodes = collectLivePreviewNodes(view.state, view.visibleRanges as readonly PreviewRange[], activeLine);
  const lineClasses = new Map<number, Set<string>>();
  const lineStyles = new Map<number, string>();
  const hidden: PreviewRange[] = [];

  const addLineClass = (lineFrom: number, ...classNames: string[]) => {
    const classes = lineClasses.get(lineFrom) ?? new Set<string>();
    for (const className of classNames) if (className) classes.add(className);
    lineClasses.set(lineFrom, classes);
  };
  const addMark = (from: number, to: number, className: string) => {
    if (to > from) decorations.push(Decoration.mark({ class: className }).range(from, to));
  };
  const addHidden = (range: PreviewRange) => {
    if (!addNonOverlappingPreviewRange(hidden, range)) return;
    const replacement = Decoration.replace({}).range(range.from, range.to);
    decorations.push(replacement);
    atomic.push(replacement);
  };
  const addReplacement = (node: LivePreviewNode, replacement: Decoration) => {
    const from = Number(node.attributes?.fullFrom ?? node.from);
    const to = Number(node.attributes?.fullTo ?? node.to);
    if (!addNonOverlappingPreviewRange(hidden, { from, to })) return;
    const range = replacement.range(from, to);
    decorations.push(range);
    atomic.push(range);
  };
  const selections = view.state.selection.ranges;
  const inactive = (node: LivePreviewNode) => {
    if (lineKinds.has(node.kind)) return view.state.doc.lineAt(node.lineFrom).number !== activeLine;
    const { from, to } = fullRange(node);
    return !selections.some((range) => range.from <= to && range.to >= from);
  };

  for (const node of nodes) {
    if (node.kind === "metadata") {
      const role = String(node.attributes?.role ?? "line");
      const property = String(node.attributes?.property ?? "");
      addLineClass(
        node.lineFrom,
        "cm-live-metadata",
        metadataEditing ? "cm-live-metadata-editing" : "cm-live-metadata-preview",
        role === "start" ? "cm-live-metadata-start" : role === "end" ? "cm-live-metadata-end" : "",
        !metadataEditing && role === "field" ? "cm-live-metadata-field" : "",
        !metadataEditing && role === "field" && property ? `cm-live-metadata-property-${property}` : "",
      );
      if (role === "start" || role === "end") {
        addMark(node.from, node.to, `cm-live-metadata-delimiter cm-live-metadata-delimiter-${metadataEditing ? "editing" : "preview"}`);
      } else if (role === "field") {
        if (!metadataEditing && property) {
          decorations.push(Decoration.widget({
            widget: new PropertyIconWidget(property, propertyIconName(iconConfig.icons, property), iconConfig.openPicker),
            side: -1,
          }).range(node.lineFrom));
        }
        const keyFrom = Number(node.attributes?.keyFrom ?? node.from);
        const separatorFrom = Number(node.attributes?.separatorFrom ?? keyFrom);
        const separatorTo = Number(node.attributes?.separatorTo ?? separatorFrom);
        addMark(keyFrom, separatorFrom, "cm-live-metadata-key");
        addMark(separatorFrom, separatorTo, "cm-live-metadata-separator");
        addMark(separatorTo, node.to, "cm-live-metadata-value");
      }
      continue;
    }
    if (node.kind === "heading") {
      addLineClass(node.lineFrom, "cm-live-heading", `cm-live-h${Number(node.attributes?.level ?? 1)}`);
    } else if (node.kind === "quote") {
      addLineClass(node.lineFrom, "cm-live-quote");
    } else if (node.kind === "code-block") {
      addLineClass(node.lineFrom, "cm-live-codeblock");
    } else if (node.kind === "strong") {
      addMark(node.from, node.to, "cm-live-bold");
    } else if (node.kind === "emphasis") {
      addMark(node.from, node.to, "cm-live-italic");
    } else if (node.kind === "strike") {
      addMark(node.from, node.to, "cm-live-strike");
    } else if (node.kind === "inline-code") {
      addMark(node.from, node.to, "cm-live-code");
    } else if (node.kind === "task" || node.kind === "list-marker") {
      // Only the outermost marker on a line sets its hanging indent.
      if (lineStyles.has(node.lineFrom)) continue;
      const gutter = listGutter(view, node);
      addLineClass(node.lineFrom, "cm-live-list");
      lineStyles.set(node.lineFrom, `--list-hang: ${gutter.width}`);
      if (inactive(node)) {
        if (addNonOverlappingPreviewRange(hidden, gutter)) {
          const replacement = Decoration.replace({ widget: new ListGutterWidget(gutter.marker, gutter.indent, gutter.width) }).range(gutter.from, gutter.to);
          decorations.push(replacement);
          atomic.push(replacement);
        }
      } else {
        // The Markdown takes at least the gutter's room, so the text does not move.
        decorations.push(Decoration.mark({ class: "cm-live-list-gutter cm-live-list-gutter-source", attributes: { style: `min-width: ${gutter.width}` } }).range(gutter.from, gutter.to));
      }
      continue;
    } else if (node.kind === "image") {
      const src = String(node.attributes?.href ?? "");
      const alt = String(node.attributes?.label ?? "");
      if (inactive(node)) {
        addReplacement(node, Decoration.replace({ widget: new ImageWidget(src, alt) }));
        continue;
      }
      // While its Markdown is being edited the picture stays, under the source,
      // so the lines after it do not jump.
      decorations.push(Decoration.widget({ widget: new ImageWidget(src, alt, true), side: 1 }).range(fullRange(node).to));
    } else if (node.kind === "link") {
      const href = String(node.attributes?.href ?? "");
      if (inactive(node) && validNavigationHref(href)) {
        decorations.push(Decoration.mark({
          tagName: "a",
          class: "cm-live-link cm-live-navigation",
          attributes: navigationAttributes(href),
        }).range(node.from, node.to));
      } else addMark(node.from, node.to, "cm-live-link");
    } else if (node.kind === "raw-url" && inactive(node)) {
      const href = String(node.attributes?.href ?? "");
      decorations.push(Decoration.mark({
        tagName: "a",
        class: "cm-live-link cm-live-navigation",
        attributes: { href, target: "_blank", rel: "noreferrer" },
      }).range(node.from, node.to));
    } else if ((node.kind === "tag" || node.kind === "person") && inactive(node)) {
      const label = String(node.attributes?.label ?? "");
      const collection = node.kind === "tag" ? "tags" : "people";
      decorations.push(Decoration.mark({
        tagName: "a",
        class: `cm-live-reference cm-live-${node.kind} cm-live-navigation`,
        attributes: { href: `/${collection}/${encodeURIComponent(label.normalize("NFC").toLocaleLowerCase())}` },
      }).range(node.from, node.to));
    }

    if (inactive(node)) for (const marker of node.markerRanges ?? []) addHidden(marker);
  }

  for (const [lineFrom, classes] of lineClasses) {
    const style = lineStyles.get(lineFrom);
    decorations.push(Decoration.line({ class: [...classes].join(" "), ...(style ? { attributes: { style } } : {}) }).range(lineFrom));
  }
  return {
    decorations: Decoration.set(decorations, true),
    atomic: Decoration.set(atomic, true),
  };
}

export const livePreviewDecorations: Extension = (() => {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      atomic: DecorationSet;

      constructor(view: EditorView) {
        ({ decorations: this.decorations, atomic: this.atomic } = buildLivePreviewDecorations(view));
        view.requestMeasure();
      }

      update(update: ViewUpdate) {
        // Inline formatting reveals its markers when the selection touches it, so
        // any selection change can change what is shown.
        // A compartment reconfigure sets none of the update flags, so the
        // property icon config has to be compared directly.
        const iconConfigChanged = update.state.facet(propertyIconConfig) !== update.startState.facet(propertyIconConfig);
        if (update.docChanged || update.viewportChanged || update.focusChanged || update.selectionSet || iconConfigChanged) {
          ({ decorations: this.decorations, atomic: this.atomic } = buildLivePreviewDecorations(update.view));
          update.view.requestMeasure();
        }
      }
    },
    { decorations: (value) => value.decorations },
  );

  return [
    plugin,
    EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none),
  ];
})();
