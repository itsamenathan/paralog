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
import { BulletWidget, ImageWidget, PropertyIconWidget, TaskCheckboxWidget } from "./widgets.ts";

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
    } else if (node.kind === "task" && inactive(node)) {
      addReplacement(node, Decoration.replace({
        widget: new TaskCheckboxWidget(Boolean(node.attributes?.checked), Number(node.attributes?.checkboxPosition ?? node.from)),
      }));
      continue;
    } else if (node.kind === "list-marker" && inactive(node) && !node.attributes?.ordered) {
      addReplacement(node, Decoration.replace({ widget: new BulletWidget() }));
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
    decorations.push(Decoration.line({ class: [...classes].join(" ") }).range(lineFrom));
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
